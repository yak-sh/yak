// The compiler's shelf (@yaks/esbuild/shelf): what one container fetched and
// built, kept for the next in the Compiler object's own SQLite, beside the
// container, where a read takes a millisecond rather than R2's 100-250 ms. The
// container reaches it at a name the Compiler object intercepts
// (packages/esbuild/container.ts `SHELF`), so it holds no binding and no
// secret; this door keeps it to the shelf's own keys, a registry release's
// (`npm/`) or a compiler release's builds (`builds/`). What is on it is checked
// by the compiler before it is used.

import {
  as,
  col,
  type CreateTable,
  eq,
  fn,
  insert,
  lit,
  lt,
  render,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql/core'

/** What keeps the shelf's bytes. */
export type Keeper = {
  take(key: string): Promise<ArrayBuffer | null>
  keep(key: string, bytes: ArrayBuffer): Promise<void>
}

let KEY =
  /^(?:npm\/(?:release|tarball)|builds\/[0-9a-f]{16}\/(?:groups|analysis))\/[0-9a-f]{64}$/

// The most one entry may hold: an RPC carries 32 MiB.
let LARGEST = 24 << 20

/** GET a key for its bytes, 404 when there are none; PUT to keep them. */
export let shelving = (keeper: Keeper) => async (req: Request) => {
  let key = new URL(req.url).pathname.slice(1)
  if (!KEY.test(key)) {
    await req.body?.cancel()
    return new Response(`no shelf keeps ${key}`, { status: 400 })
  }
  if (req.method == 'GET') {
    let kept = await keeper.take(key)
    return kept ? new Response(kept) : new Response(null, { status: 404 })
  }
  if (req.method == 'PUT') {
    let bytes = await req.arrayBuffer()
    if (bytes.byteLength > LARGEST) {
      return new Response(`${key} is too large to keep`, { status: 413 })
    }
    await keeper.keep(key, bytes)
    return new Response(null, { status: 204 })
  }
  await req.body?.cancel()
  return new Response('GET or PUT a key', { status: 405 })
}

// The object's own SQLite, as this takes it: the Worker that holds it has no
// Node APIs, so the statements are rendered here rather than through
// @yaks/durable-object's driver.
type Sql = {
  exec(
    query: string,
    ...bindings: (string | number | ArrayBuffer)[]
  ): { toArray(): Record<string, unknown>[] }
}

// A row holds at most 2 MB, so an entry is kept in parts.
let PART = 1 << 20
let DAY = 86_400_000
// An entry nobody has taken for this long is gone, and the oldest go first
// once the shelf holds more than this many bytes.
let KEPT = 30 * DAY
let ROOM = 2 * 2 ** 30

let SHELF = 'shelf'
let TABLE: CreateTable = {
  t: 'create table',
  name: SHELF,
  ifNot: true,
  cols: [
    { name: 'key', type: 'text', notNull: true },
    { name: 'part', type: 'integer', notNull: true },
    { name: 'bytes', type: 'blob', notNull: true },
    { name: 'size', type: 'integer', notNull: true },
    { name: 'at', type: 'integer', notNull: true },
  ],
  keys: [{ pk: ['key', 'part'] }],
}
let keyed = (key: string) => eq(col('key'), val(key))
let summed = () => fn('sum', col('size'))

/** The shelf in a Durable Object's SQLite. A take refreshes an entry at most
 * once a day, and a keep sweeps out what has gone stale, and the stalest
 * beyond `room` bytes. */
export let shelf = (
  sql: Sql,
  now = Date.now,
  room = ROOM,
): Keeper => {
  let query = (s: Stmt) => {
    let r = render(s)
    let params = r.params.map((p) =>
      p instanceof Uint8Array ? p.slice().buffer : p as string | number
    )
    return sql.exec(r.sql, ...params).toArray()
  }
  query(TABLE)
  let drop = (key: string) =>
    query({ t: 'delete', from: SHELF, where: keyed(key) })
  let sweep = () => {
    query({
      t: 'delete',
      from: SHELF,
      where: lt(col('at'), val(now() - KEPT)),
    })
    let [{ held }] = query(select({
      cols: [as(fn('coalesce', summed(), lit(0)), 'held')],
      from: table(SHELF),
    }))
    let over = Number(held) - room
    if (over <= 0) return
    let entries = query(select({
      cols: [col('key'), as(summed(), 'size'), as(fn('min', col('at')), 'at')],
      from: table(SHELF),
      group: [col('key')],
      order: [col('at')],
    }))
    for (let { key, size } of entries) {
      if (over <= 0) break
      drop(String(key))
      over -= Number(size)
    }
  }
  return {
    take: (key) => {
      let rows = query(select({
        cols: [col('bytes'), col('at')],
        from: table(SHELF),
        where: keyed(key),
        order: [col('part')],
      })) as { bytes: ArrayBuffer; at: number }[]
      if (!rows.length) return Promise.resolve(null)
      if (rows[0].at < now() - DAY) {
        query({
          t: 'update',
          table: SHELF,
          set: { at: val(now()) },
          where: keyed(key),
        })
      }
      let out = new Uint8Array(
        rows.reduce((n, row) => n + row.bytes.byteLength, 0),
      )
      rows.reduce((at, row) => {
        out.set(new Uint8Array(row.bytes), at)
        return at + row.bytes.byteLength
      }, 0)
      return Promise.resolve(out.buffer)
    },
    keep: (key, bytes) => {
      drop(key)
      for (let at = 0, part = 0; at < bytes.byteLength || !part; part++) {
        let piece = new Uint8Array(bytes.slice(at, at += PART))
        query(insert(SHELF, {
          key,
          part,
          bytes: piece,
          size: piece.byteLength,
          at: now(),
        }))
      }
      sweep()
      return Promise.resolve()
    },
  }
}
