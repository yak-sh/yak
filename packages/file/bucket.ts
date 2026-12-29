// A bucket on a machine's own disk: what R2 is to a Worker. Bytes are files
// named by their SHA-256 (./blobs.ts) and a SQLite table says which key holds
// which, so a key never becomes a path, keys of any length and spelling list
// in order, a copy moves no bytes, and every object carries its digest.
//
// A stream put here goes to disk as it arrives. It offers no upload in parts:
// a caller with a stream of unknown length holds it whole first (@yaks/blob
// `bucketObjects`).
import type { Bucket } from '@yaks/blob/object'
import type { Versions } from '@yaks/blob/version'
import { streamOf } from '@yaks/blob/stream'
import { locks } from '@yaks/fp'
import {
  among,
  and,
  col,
  type Driver,
  eq,
  type Expr,
  ge,
  gt,
  lt,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import type { FileBlobs } from './blobs.ts'

/** A {@link Bucket} whose objects' etags are their SHA-256. */
export type FileBucket = Omit<Bucket, 'list'> & Versions & {
  /** Give the object at `from` a second key. */
  copy(from: string, to: string): Promise<void>
}

type Kept = { key: string; sha: string; size: number; uploaded: number }

let OBJECTS = 'objects'
let schema: Stmt[] = [
  {
    t: 'create table',
    name: OBJECTS,
    ifNot: true,
    cols: [
      { name: 'key', type: 'text', pk: true, notNull: true },
      { name: 'sha', type: 'text', notNull: true },
      { name: 'size', type: 'integer', notNull: true },
      { name: 'uploaded', type: 'integer', notNull: true },
    ],
    withoutRowid: true,
  },
  {
    t: 'create index',
    name: 'objects_sha',
    on: OBJECTS,
    ifNot: true,
    cols: [col('sha')],
  },
]

// Every key starting with `prefix` sorts from it up to here.
let past = (prefix: string) => prefix + '\u{10ffff}'

type Value = Parameters<Bucket['put']>[1]
let sentOf = (value: Value) =>
  value instanceof ReadableStream ? { stream: value } : streamOf(
    typeof value == 'string'
      ? new TextEncoder().encode(value)
      : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
  )

/** A bucket over `files`, whose keys are kept in the database `index` opens
 * the first time the bucket is used. One bucket has the whole of both: a file
 * no key names any more is removed. */
export let fileBucket = (
  files: FileBlobs,
  index: () => Driver,
  now: () => number = Date.now,
): FileBucket => {
  let opened: Driver | undefined
  let sql = () => {
    if (opened) return opened
    let db = index()
    for (let made of schema) db.query(made)
    return opened = db
  }
  let rows = (where: Expr, limit?: number) =>
    sql().query(select({
      from: table(OBJECTS),
      where,
      order: [col('key')],
      ...limit == null ? {} : { limit: val(limit) },
    })) as Kept[]
  let at = (key: string): Kept | undefined => rows(eq(col('key'), val(key)))[0]
  // Keeping a file and naming it are one step to whoever removes it.
  let lock = locks()
  let release = (sha: string) =>
    lock(sha, async () => {
      if (!rows(eq(col('sha'), val(sha)), 1).length) await files.remove?.(sha)
    })
  let name = ({ key, sha, size }: Omit<Kept, 'uploaded'>) => {
    sql().query({
      t: 'insert',
      or: 'replace',
      into: OBJECTS,
      cols: ['key', 'sha', 'size', 'uploaded'],
      rows: [[val(key), val(sha), val(size), val(now())]],
    })
  }
  let answer = ({ sha, size, uploaded }: Kept) => ({
    size,
    etag: sha,
    uploaded: new Date(uploaded),
  })
  return {
    head: (key) => {
      let row = at(key)
      return Promise.resolve(row ? answer(row) : null)
    },
    get: async (key, options) => {
      let row = at(key)
      let file = row && await files.open(row.sha)
      if (!row || !file) return null
      let from = options?.range.offset ?? 0
      let to = options ? from + options.range.length : file.size
      let body = await file.read({ from, to: Math.min(to, file.size) - 1 })
      return {
        ...answer(row),
        body,
        arrayBuffer: () => new Response(body).arrayBuffer(),
      }
    },
    put: async (key, value, options) => {
      let staged = await files.stage(sentOf(value))
      let { sha, size } = staged
      let was: Kept | undefined
      try {
        let stored = await lock(sha, async () => {
          await staged.keep()
          was = at(key)
          let match = options?.onlyIf.get('if-match')
          if (
            options?.onlyIf.get('if-none-match') == '*' && was ||
            match && match != `"${was?.sha}"`
          ) return false
          name({ key, sha, size })
          return true
        })
        if (!stored) {
          await release(sha)
          return null
        }
      } finally {
        await staged.drop()
      }
      if (was && was.sha != sha) await release(was.sha)
      return { key, size, etag: sha }
    },
    copy: async (from, to) => {
      let row = at(from)
      if (!row) throw new Error(`no object at ${from}`)
      let was: Kept | undefined
      await lock(row.sha, () => {
        if (at(from)?.sha != row.sha) throw new Error(`${from} changed`)
        was = at(to)
        name({ ...row, key: to })
        return Promise.resolve()
      })
      if (was && was.sha != row.sha) await release(was.sha)
    },
    delete: async (keys) => {
      let named = among(col('key'), [keys].flat().map(val))
      let gone = new Set(rows(named).map(({ sha }) => sha))
      sql().query({ t: 'delete', from: OBJECTS, where: named })
      for (let sha of gone) await release(sha)
    },
    list: ({ prefix, cursor, startAfter, limit = 1000 }) => {
      let after = cursor ?? startAfter
      let found = rows(
        and(
          ge(col('key'), val(prefix)),
          lt(col('key'), val(past(prefix))),
          ...after == null ? [] : [gt(col('key'), val(after))],
        ),
        limit + 1,
      )
      let page = found.slice(0, limit), truncated = found.length > limit
      return Promise.resolve({
        objects: page.map((row) => ({ key: row.key, ...answer(row) })),
        truncated,
        ...truncated ? { cursor: page.at(-1)!.key } : {},
      })
    },
  }
}
