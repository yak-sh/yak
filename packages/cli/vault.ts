import * as disk from '@yaks/file/io'
import * as system from '@yaks/process/system'
// Where a box keeps its graph's secrets: one private file per secret, in a
// `secrets` directory beside the database. @yaks/secrets says what a vault is
// and keeps no storage of its own; this host owns `~/.yak`, so the files are
// its business, and it hands the vault to every plugin as `host.vault`
// (./host.ts).
//
// Beside the database and never inside it, so the database, its journal, its
// backups and the text dump a backup commits hold only handles. One rule
// rather than an option, so the plugin sealing a value and the host reading it
// back for a config can never disagree about where it went. A graph in memory
// keeps its secrets in memory too, for exactly as long.
//
// The discipline is the one a credential file on a shared machine needs: the
// directory is 0700, every file 0600, a write is a temporary file renamed over
// the old one so a reader never sees half a secret, and a symlink anywhere is
// refused rather than followed — the vault is exactly the files it wrote.
//
// One file per secret, rather than one file of all of them, so two processes
// sealing two secrets never write the same file, and deleting a secret is
// moving its file into private trash. A replacement keeps the previous file
// there too. Trash is never purged automatically and is excluded from active
// reads; recovery seals its saved value again through the same vault.

import type { Eid } from '@yaks/graph'
import {
  type Local,
  peek,
  queue,
  ramVault,
  type Sealed,
  type Trashed,
} from '@yaks/secrets'

// A secret's id is derived from its name, so it is always a uuid. Anything
// else never came from this vault, and is never turned into a path.
let OURS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let lstat = (path: string): disk.FileInfo | null => {
  try {
    return disk.lstatSync(path)
  } catch (e) {
    if (e instanceof disk.errors.NotFound) return null
    throw e
  }
}

let refuse = (path: string) => {
  throw new Error(`${path} is not a vault's own file: refusing to follow it`)
}

// The directory, made private — or refused, where something other than the
// directory this vault made is standing there.
let own = (dir: string): void => {
  let at = lstat(dir)
  if (at && (at.isSymlink || !at.isDirectory)) refuse(dir)
  if (!at) disk.mkdirSync(dir, { recursive: true, mode: 0o700 })
  disk.chmodSync(dir, 0o700)
}

let readIn = (path: string): string | undefined => {
  let at = lstat(path)
  if (!at) return undefined
  if (at.isSymlink || !at.isFile) refuse(path)
  return disk.readTextFileSync(path)
}

let writeIn = (dir: string, path: string, text: string): void => {
  own(dir)
  let at = lstat(path)
  if (at && (at.isSymlink || !at.isFile)) refuse(path)
  let temp = `${path}.${crypto.randomUUID()}.tmp`
  try {
    disk.writeTextFileSync(temp, text, { createNew: true, mode: 0o600 })
    disk.chmodSync(temp, 0o600)
    disk.renameSync(temp, path)
  } catch (e) {
    try {
      disk.removeSync(temp)
    } catch { /* never written */ }
    throw e
  }
}

let unhex = (hex: string) =>
  new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)))
let hex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/** The vault in a directory: `<dir>/<eid>.json` per secret, and `<dir>/salt`,
 * the key its sentinels are hashed under, made the first time one is asked
 * for. */
export let fileVault = (dir: string): Local => {
  let file = (eid: Eid) => `${dir}/${eid}.json`
  let held = queue()
  let version = (path: string): { sealed: Sealed; at: number } => {
    let data = JSON.parse(readIn(path)!)
    return data.sealed
      ? data
      : { sealed: data, at: lstat(path)!.mtime!.getTime() }
  }
  let trash = (): Trashed[] => {
    if (!lstat(`${dir}/trash`)) return []
    own(`${dir}/trash`)
    let out: Trashed[] = []
    for (let entry of disk.readDirSync(`${dir}/trash`)) {
      let [eid, id, ext] = entry.name.split('.')
      if (ext != 'json' || !OURS.test(eid) || !OURS.test(id)) continue
      let path = `${dir}/trash/${entry.name}`
      let { sealed, at } = version(path)
      out.push({
        id,
        eid,
        handle: sealed.handle,
        name: sealed.name,
        at,
      })
    }
    return out.sort((a, b) => b.at - a.at)
  }
  let archive = (eid: Eid, move = true) => {
    let path = file(eid)
    let text = readIn(path)
    if (text === undefined) return
    let at = Math.max(Date.now(), ...trash().map((entry) => entry.at + 1))
    let to = `${dir}/trash/${eid}.${crypto.randomUUID()}.json`
    writeIn(
      `${dir}/trash`,
      to,
      JSON.stringify({ sealed: JSON.parse(text), at }) + '\n',
    )
    if (move) disk.removeSync(path)
  }
  let archived = (id: string) => {
    let saved = trash().find((entry) => entry.id == id)
    return saved &&
      { ...saved, path: `${dir}/trash/${saved.eid}.${saved.id}.json` }
  }
  let salt: Uint8Array | undefined
  return {
    salt: () => {
      if (salt) return salt
      let said = readIn(`${dir}/salt`)?.trim()
      if (said) return salt = unhex(said)
      salt = crypto.getRandomValues(new Uint8Array(32))
      writeIn(dir, `${dir}/salt`, hex(salt) + '\n')
      return salt
    },
    resalt: (was) => {
      writeIn(dir, `${dir}/salt`, hex(was) + '\n')
      salt = was.slice()
    },
    read: (eid) => {
      if (!OURS.test(eid)) return undefined
      let text = readIn(file(eid))
      return text ? JSON.parse(text) as Sealed : undefined
    },
    seal: (eid, sealed) => {
      if (!OURS.test(eid)) throw new Error(`not a secret's id: ${eid}`)
      let text = JSON.stringify(sealed) + '\n'
      if (readIn(file(eid)) == text) return
      archive(eid, false)
      writeIn(dir, file(eid), text)
    },
    drop: (eid) => {
      if (OURS.test(eid)) archive(eid)
    },
    all: () => {
      if (!lstat(dir)) return []
      let out: [Eid, Sealed][] = []
      for (let e of disk.readDirSync(dir)) {
        let eid = e.name.replace(/\.json$/, '')
        if (e.name == eid || !OURS.test(eid)) continue
        let text = readIn(file(eid))
        if (text) out.push([eid, JSON.parse(text)])
      }
      return out
    },
    trash,
    past: (id) => {
      let saved = archived(id)
      return saved ? version(saved.path).sealed : undefined
    },
    restore: (id) => {
      let saved = archived(id)
      if (!saved) return false
      archive(saved.eid, false)
      writeIn(
        dir,
        file(saved.eid),
        JSON.stringify(version(saved.path).sealed) + '\n',
      )
      disk.removeSync(saved.path)
      return true
    },
    purge: (id) => {
      let saved = archived(id)
      if (saved) disk.removeSync(saved.path)
    },
    // The other writers in this process wait in the queue; the other
    // processes on the box wait on the lock file.
    lock: (eid, fn) =>
      held(eid, async () => {
        if (!OURS.test(eid)) throw new Error(`not a secret's id: ${eid}`)
        own(dir)
        using lock = await disk.open(`${dir}/${eid}.lock`, {
          create: true,
          write: true,
          mode: 0o600,
        })
        await lock.lock(true)
        return await fn()
      }),
  }
}

/** A secret's value by name, answered at once (@yaks/host `Host.secret`). */
export let lookup = (vault: Local) =>
(
  name: string,
  sources: Parameters<typeof peek>[2] = { env: system.env.get },
): string | undefined => peek(vault, name, sources)

/** The vault for the graph in the database at `db`: files in a `secrets`
 * directory beside it, or memory for a graph in memory. Made once per graph
 * and handed round, so the plugin sealing a value and the code reading it back
 * hold the same vault — for a graph in memory, the only way they could. */
export let vaultOf = (db: string): Local => {
  if (db == ':memory:') return ramVault()
  let at = db.lastIndexOf('/')
  return fileVault(`${at < 0 ? '.' : db.slice(0, at) || '/'}/secrets`)
}
