// The compiler's shelf (@yaks/esbuild/shelf): what one container fetched and
// built, kept for the next in the Compiler object's own SQLite, beside the
// container, where a read takes a millisecond rather than R2's 100-250 ms. The
// container reaches it at a name the Compiler object intercepts
// (packages/esbuild/container.ts `SHELF`), so it holds no binding and no
// secret; this door keeps it to the shelf's own keys, a registry release's
// (`npm/`) or a compiler release's builds (`builds/`). What is on it is checked
// by the compiler before it is used.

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

/** The shelf in a Durable Object's SQLite. A take refreshes an entry at most
 * once a day, and a keep sweeps out what has gone stale, and the stalest
 * beyond `room` bytes. */
export let shelf = (sql: Sql, now = Date.now, room = ROOM): Keeper => {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS shelf (key TEXT NOT NULL, part INTEGER NOT ' +
      'NULL, bytes BLOB NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, ' +
      'PRIMARY KEY (key, part))',
  )
  let sweep = () => {
    sql.exec('DELETE FROM shelf WHERE at < ?', now() - KEPT)
    let [{ held }] = sql.exec(
      'SELECT coalesce(sum(size), 0) AS held FROM shelf',
    ).toArray() as { held: number }[]
    let over = held - room
    if (over <= 0) return
    let keys = sql.exec(
      'SELECT key, sum(size) AS size, min(at) AS at FROM shelf ' +
        'GROUP BY key ORDER BY at',
    ).toArray() as { key: string; size: number }[]
    for (let { key, size } of keys) {
      if (over <= 0) break
      sql.exec('DELETE FROM shelf WHERE key = ?', key)
      over -= size
    }
  }
  return {
    take: (key) => {
      let rows = sql.exec(
        'SELECT bytes, at FROM shelf WHERE key = ? ORDER BY part',
        key,
      ).toArray() as { bytes: ArrayBuffer; at: number }[]
      if (!rows.length) return Promise.resolve(null)
      if (rows[0].at < now() - DAY) {
        sql.exec('UPDATE shelf SET at = ? WHERE key = ?', now(), key)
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
      sql.exec('DELETE FROM shelf WHERE key = ?', key)
      for (let at = 0, part = 0; at < bytes.byteLength || !part; part++) {
        let piece = bytes.slice(at, at += PART)
        sql.exec(
          'INSERT INTO shelf (key, part, bytes, size, at) VALUES (?, ?, ?, ?, ?)',
          key,
          part,
          piece,
          piece.byteLength,
          now(),
        )
      }
      sweep()
      return Promise.resolve()
    },
  }
}
