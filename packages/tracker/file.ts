import * as io from '@yaks/file/io'
import { trash } from '@yaks/process/trash'
// A file spool appends immutable JSONL segments. The newline publishes one
// complete record; committed intake moves it to trash. Writers share no offsets.

import { type Clock, system } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Source } from './service.ts'

// Every write and sync is asynchronous: a host reporting into the spool keeps
// its thread while a busy disk takes seconds over an fsync.
let sync = async (dir: string) => {
  let file = await io.open(dir, { read: true })
  try {
    await file.sync()
  } finally {
    file.close()
  }
}

// A writer fills its segment in one go, so one still without its newline this
// long after its last write belongs to a writer that died.
let ABANDONED = 60 * 60_000

let abandoned = async (path: string, now: number) => {
  try {
    let { mtime } = await io.stat(path)
    return !!mtime && now - mtime.getTime() > ABANDONED
  } catch (error) {
    if (io.isNotFound(error)) return false
    throw error
  }
}

/** The spool in `dir`. `clock` says when an unfinished segment is abandoned,
 * and `open` is how a segment is opened, so a test can hold either. */
export let files = (
  dir: string,
  { clock = system, open = io.open, discard = trash }: {
    clock?: Pick<Clock, 'now'>
    open?: typeof io.open
    /** Puts away a record that is acknowledged or abandoned. */
    discard?: typeof trash
  } = {},
): {
  append: (line: string) => Promise<void>
  source: Source
} => ({
  append: async (line) => {
    await io.mkdir(dir, { recursive: true, mode: 0o700 })
    let path = `${dir}/${clock.now()}-${crypto.randomUUID()}.jsonl`
    let bytes = new TextEncoder().encode(line)
    let file = await open(path, {
      write: true,
      createNew: true,
      mode: 0o600,
    })
    try {
      try {
        let at = 0
        while (at < bytes.length) at += await file.write(bytes.subarray(at))
      } catch (error) {
        // A full disk creates the file and then refuses its bytes. The caller
        // hears the failure; the unfinished segment would tell nobody.
        await io.remove(path).catch(() => {})
        throw error
      }
      await file.sync()
    } finally {
      file.close()
    }
    await sync(dir)
  },
  source: async function* () {
    let names: string[] = []
    try {
      for await (let entry of io.readDir(dir)) {
        if (entry.isFile && entry.name.endsWith('.jsonl')) {
          names.push(entry.name)
        }
      }
    } catch (error) {
      if (io.isNotFound(error)) return
      throw error
    }
    for (let name of names.sort()) {
      let path = `${dir}/${name}`
      let text: string
      try {
        text = await io.readTextFile(path)
      } catch (error) {
        // Another intake can acknowledge a segment after this directory read.
        if (io.isNotFound(error)) continue
        throw error
      }
      // A writer may still be filling this segment. Neither a partial tail
      // nor a crash before its newline can hold later complete records back.
      // One its writer abandoned goes to trash, with whatever bytes it holds.
      if (!text.endsWith('\n')) {
        if (await abandoned(path, clock.now())) {
          await discard(path, `${dir}/.trash`)
        }
        continue
      }
      let rows: Bundle[] = text.trimEnd().split('\n').flatMap((line) =>
        JSON.parse(line)
      )
      let admitted = name.endsWith('.local.jsonl')
      yield {
        rows,
        admitted,
        admit: async () => {
          if (admitted) return
          let next = path.replace(/\.jsonl$/, '.local.jsonl')
          await io.rename(path, next)
          path = next
          admitted = true
          await sync(dir)
        },
        refuse: async () => {
          await io.rename(path, path.replace(/\.jsonl$/, '.refused'))
          await sync(dir)
        },
        ack: async () => {
          await discard(path, `${dir}/.trash`)
          await sync(dir)
        },
      }
    }
  },
})

/** Where a reconciliation stood: the tag of the last remote standing it
 * applied in full, whose tracker that was, and when it last read every bug. */
export type Standing = { url?: string; tag?: string; whole?: number }

/** Keeps a {@link Standing} past the process that reached it. */
export type Kept = {
  read: () => Promise<Standing>
  write: (standing: Standing) => Promise<void>
}

/** The standing kept beside the spool in `dir`. One that is missing or cannot
 * be parsed reads as none, so the next pass reads every bug. */
export let standingIn = (dir: string): Kept => {
  let path = `${dir}/standing.json`
  return {
    read: async () => {
      try {
        return JSON.parse(await io.readTextFile(path)) ?? {}
      } catch (error) {
        if (io.isNotFound(error) || error instanceof SyntaxError) return {}
        throw error
      }
    },
    write: async (standing) => {
      await io.mkdir(dir, { recursive: true, mode: 0o700 })
      let next = `${path}.${crypto.randomUUID()}`
      await io.writeTextFile(next, JSON.stringify(standing))
      await io.rename(next, path)
    },
  }
}
