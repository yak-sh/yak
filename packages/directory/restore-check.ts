// Whether a restored directory (./restore-disk.ts) can be read, from what is on
// the disk alone: every store opened with the build's words, every file read
// against its digest, every credential opened under the vault's key. It changes
// nothing and starts nothing.
import { type StoredVaultRows, vaultKey, vaultRowsOpen } from '@yaks/d1'
import { hashing } from '@yaks/blob'
import { SHA } from '@yaks/blob/pin'
import { versions } from '@yaks/blob/version'
import { backupState } from '@yaks/durable-object/backup'
import { join, readTextFile } from '@yaks/file/io'
import { adoptedFiles } from '@yaks/sandbox/recovery'
import { opened } from '@yaks/secrets/export'
import { as, catalogue, col, count, select, table, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import {
  type Bench,
  besideOf,
  bucketIn,
  BUCKETS,
  KEYS,
  RECORD,
  type Record,
  VAULT,
  WORKBENCHES,
} from './restore-disk.ts'
import type { Words } from './restore-local.ts'
import { stagedStore } from './restore-stores.ts'

export type Checked = {
  stores: number
  /** entities, across every store */
  entities: number
  files: number
  bytes: number
  workbenches: number
  credentials: number
  /** what could not be read, and why */
  failed: { name: string; reason: string }[]
}

let ADDRESS = new RegExp(`^${SHA}([0-9a-f]{64})$`)

let store = async (
  path: string,
  address: Record['stores'][number],
  words: Words,
) => {
  let sql = open(path, { readOnly: true })
  try {
    let found = sql.query({ t: 'pragma', name: 'integrity_check' })[0]
    let said = String(Object.values(found ?? {})[0])
    if (said != 'ok') throw new Error(`SQLite's integrity check says ${said}`)
    backupState(JSON.parse(await readTextFile(besideOf(path))))
    // An object nobody ever opened was copied as an empty file.
    if (!catalogue(sql).some(({ name }) => name == 'entity')) return 0
    let from = table('entity')
    let [{ n }] = sql.query(select({ cols: [as(count(), 'n')], from }))
    let [one] = sql.query(select({ cols: [col('eid')], from, limit: val(1) }))
    let graph = stagedStore(sql, () => words(address, sql)).graph()
    if (one && !(await graph.get([String(one.eid)])).length) {
      throw new Error('its graph does not answer for a row it holds')
    }
    return Number(n)
  } finally {
    sql.close()
  }
}

/** Read everything in the directory at `path`. `identity` is the recovery key
 * that opens the platform's own keys. One thing that can't be read is named in
 * `failed` and the rest is still checked. */
export let checkRestored = async (
  path: string,
  words: Words,
  identity: string,
): Promise<Checked> => {
  let json = async (file: string) =>
    JSON.parse(await readTextFile(join(path, file)))
  let record: Record = await json(RECORD)
  if (record.format !== 1) throw new Error('not a restored directory')
  let all: Checked = {
    stores: 0,
    entities: 0,
    files: 0,
    bytes: 0,
    workbenches: 0,
    credentials: 0,
    failed: [],
  }
  let trying = async (name: string, read: () => Promise<void>) => {
    try {
      await read()
    } catch (error) {
      all.failed.push({
        name,
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }
  for (let address of record.stores) {
    await trying(`${address.kind} ${address.handle}`, async () => {
      all.entities += await store(join(path, address.file), address, words)
      all.stores++
    })
  }
  for (let name of BUCKETS) {
    let { bucket, close } = bucketIn(
      path,
      name,
      (index) => open(index, { readOnly: true }),
    )
    let read = new Set<string>()
    let file = async (key: string, sha: string, size: number) => {
      let named = ADDRESS.exec(key)?.[1]
      if (named && named != sha) throw new Error('its bytes are not its name’s')
      if (!read.has(sha)) {
        let found = await bucket.get(key)
        if (!found) throw new Error('its bytes are missing')
        let { through, seen } = hashing(size)
        await found.body.pipeThrough(through).pipeTo(new WritableStream())
        if ((await seen).sha != sha) {
          throw new Error('its bytes do not match its digest')
        }
        read.add(sha)
      }
      all.files++
      all.bytes += size
    }
    await trying(`files ${name}`, async () => {
      for await (let { key, etag, size } of versions(bucket)) {
        await trying(`file ${name} ${key}`, () => file(key, etag, size))
      }
      if (name != 'blobs') return
      for (let bench of await json(WORKBENCHES) as Bench[]) {
        await trying(`workbench ${bench.name}`, async () => {
          for (let { key, size } of adoptedFiles(bench)) {
            if ((await bucket.head(key))?.size !== size) {
              throw new Error('its archive is missing or another size')
            }
          }
          all.workbenches++
        })
      }
    })
    close()
  }
  await trying('vault', async () => {
    let sealed = await readTextFile(join(path, KEYS))
    let key = (await opened(sealed, identity)).worker?.VAULT_KEY
    if (!key) throw new Error(`${KEYS} holds no vault key`)
    let rows: StoredVaultRows = await json(VAULT)
    all.credentials = await vaultRowsOpen(rows, vaultKey(key))
  })
  return all
}
