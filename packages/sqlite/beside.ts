// The tables a host keeps beside its graph, in no vocabulary and no app's
// migration: named values, one document, and keyed bodies in order. A host
// names its table; the statements are here, so it writes none.
import {
  among,
  and,
  array,
  as,
  call,
  cell,
  col,
  type CreateTable,
  type Driver,
  eq,
  fn,
  ge,
  type Insert,
  insert,
  lit,
  lt,
  not,
  parts,
  render,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql/core'
import { named } from './layout.ts'

type Run = Pick<Driver, 'query'>

/** A Durable Object's `storage.sql`, as {@link executed} takes it. */
export type Exec = {
  exec(
    query: string,
    ...bindings: (string | number | ArrayBuffer)[]
  ): { toArray(): Record<string, unknown>[] }
}

/** Statements run straight on a Durable Object's SQL, for a Worker that holds
 * no graph and so takes none of the driver's Node APIs. */
export let executed = (sql: Exec): Run => ({
  query: (s: Stmt) => {
    let r = render(s)
    let params = r.params.map((p) =>
      p instanceof Uint8Array ? p.slice().buffer : p as string | number
    )
    return sql.exec(r.sql, ...params).toArray()
  },
})

/** Named values: a table of `k` and `v`, both text. A prefix ends in a
 * character such as `:`, and names every key starting with it. */
export type Keyed = {
  raise: () => void
  get: (key: string) => string | null
  /** The value of the key `key`'s value names, in one read. */
  through: (key: string) => string | null
  /** The keys of `keys` that are held, with their values. */
  many: (keys: readonly string[]) => [string, string][]
  /** Each key and value under `prefix`, in key order, or the first `limit`. */
  under: (prefix: string, limit?: number) => [string, string][]
  /** The values alone, under `prefix`, in the order each key was first set. */
  values: (prefix: string) => string[]
  set: (key: string, value: string) => void
  setAll: (entries: readonly (readonly [string, string])[]) => void
  del: (...keys: string[]) => void
  delUnder: (prefix: string) => void
  /** Delete each key under `prefix` that no value under `naming` names. */
  prune: (prefix: string, naming: string) => void
}

/** The {@link Keyed} values of table `name`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { keyed } from './beside.ts'
 * let kv = keyed(open(':memory:'), 'mine')
 * kv.raise()
 * kv.setAll([['a:1', 'one'], ['a:2', 'two'], ['b', 'other']])
 * equal([kv.get('b'), kv.get('c'), kv.values('a:')], ['other', null, ['one', 'two']])
 * equal(kv.under('a:', 1), [['a:1', 'one']])
 * kv.del('a:1', 'b')
 * equal(kv.many(['a:1', 'a:2', 'b']), [['a:2', 'two']])
 * ```
 */
export let keyed = (driver: Run, name: string): Keyed => {
  let held = (prefix: string) =>
    and(
      ge(col('k'), val(prefix)),
      lt(
        col('k'),
        val(
          prefix.slice(0, -1) +
            String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1),
        ),
      ),
    )
  let put: Insert = {
    t: 'insert',
    into: name,
    cols: ['k', 'v'],
    upsert: [{ on: [col('k')], set: { v: col('v', 'excluded') } }],
  }
  let pairs = (rows: Record<string, unknown>[]) =>
    rows.map((r): [string, string] => [String(r.k), String(r.v)])
  let kv = [col('k'), col('v')]
  return {
    raise: () => void driver.query(named(name)),
    get: (key) => {
      let [row] = driver.query(select({
        cols: [col('v')],
        from: table(name),
        where: eq(col('k'), val(key)),
      }))
      return row ? String(row.v) : null
    },
    through: (key) => {
      let [row] = driver.query(select({
        cols: [col('v')],
        from: table(name),
        where: eq(
          col('k'),
          sub(select({
            cols: [col('v')],
            from: table(name),
            where: eq(col('k'), val(key)),
          })),
        ),
      }))
      return row ? String(row.v) : null
    },
    many: (keys) =>
      pairs(driver.query(select({
        cols: kv,
        from: table(name),
        where: among(col('k'), array([...keys])),
      }))),
    under: (prefix, limit) =>
      pairs(driver.query(select({
        cols: kv,
        from: table(name),
        where: held(prefix),
        order: [col('k')],
        limit: limit == null ? undefined : lit(limit),
      }))),
    values: (prefix) =>
      driver.query(select({
        cols: [col('v')],
        from: table(name),
        where: held(prefix),
        order: [col('rowid')],
      })).map((r) => String(r.v)),
    set: (key, value) =>
      void driver.query({ ...put, rows: [[val(key), val(value)]] }),
    setAll: (entries) => {
      for (let batch of parts(entries)) {
        driver.query({
          ...put,
          q: select({
            cols: [cell(0), cell(1)],
            from: call('json_each', [val(batch)]),
            where: and(),
          }),
        })
      }
    },
    del: (...keys) =>
      void driver.query({
        t: 'delete',
        from: name,
        where: among(col('k'), array(keys)),
      }),
    delUnder: (prefix) =>
      void driver.query({ t: 'delete', from: name, where: held(prefix) }),
    prune: (prefix, naming) =>
      void driver.query({
        t: 'delete',
        from: name,
        where: and(
          held(prefix),
          not(among(
            col('k'),
            select({
              cols: [col('v')],
              from: table(name),
              where: held(naming),
            }),
          )),
        ),
      }),
  }
}

/** One document: the one row of a table of `id` and `body`. */
export type Single = {
  raise: () => void
  read: () => string | undefined
  write: (body: string) => void
}

/** The {@link Single} document of table `name`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { single } from './beside.ts'
 * let doc = single(open(':memory:'), 'ceiling')
 * doc.raise()
 * equal(doc.read(), undefined)
 * doc.write('1')
 * doc.write('2')
 * equal(doc.read(), '2')
 * ```
 */
export let single = (driver: Run, name: string): Single => ({
  raise: () =>
    void driver.query(
      {
        t: 'create table',
        name,
        ifNot: true,
        cols: [{ name: 'id', type: 'integer', pk: true }, {
          name: 'body',
          type: 'text',
        }],
      } satisfies CreateTable,
    ),
  read: () => {
    let [row] = driver.query(select({
      cols: [col('body')],
      from: table(name),
      where: eq(col('id'), val(1)),
    }))
    return row ? String(row.body) : undefined
  },
  write: (body) =>
    void driver.query({
      t: 'insert',
      or: 'replace',
      into: name,
      cols: ['id', 'body'],
      rows: [[val(1), val(body)]],
    }),
})

/** Keyed bodies, each at a position the caller gives it. */
export type Ordered = {
  raise: () => void
  all: () => { key: string; body: string; position: number }[]
  put: (key: string, body: string, position: number) => void
  del: (key: string) => void
  clear: () => void
}

/** The {@link Ordered} bodies of table `name`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { ordered } from './beside.ts'
 * let list = ordered(open(':memory:'), 'answers')
 * list.raise()
 * list.put('b', 'second', 2)
 * list.put('a', 'first', 1)
 * equal(list.all().map((r) => r.key), ['a', 'b'])
 * ```
 */
export let ordered = (driver: Run, name: string): Ordered => ({
  raise: () =>
    void driver.query(
      {
        t: 'create table',
        name,
        ifNot: true,
        cols: [
          { name: 'key', type: 'text', pk: true },
          { name: 'body', type: 'text' },
          { name: 'position', type: 'integer' },
        ],
      } satisfies CreateTable,
    ),
  all: () =>
    driver.query(select({
      cols: [col('key'), col('body'), col('position')],
      from: table(name),
      order: [col('position')],
    })).map((r) => ({
      key: String(r.key),
      body: String(r.body),
      position: Number(r.position),
    })),
  put: (key, body, position) =>
    void driver.query({
      t: 'insert',
      or: 'replace',
      into: name,
      cols: ['key', 'body', 'position'],
      rows: [[val(key), val(body), val(position)]],
    }),
  del: (key) =>
    void driver.query({
      t: 'delete',
      from: name,
      where: eq(col('key'), val(key)),
    }),
  clear: () => void driver.query({ t: 'delete', from: name }),
})

/** Bytes by key, kept in parts so no row passes the engine's limit, each with
 * its size and when it was last used. */
export type Parted = {
  raise: () => void
  /** A key's parts in order, with when the first was used. */
  take: (key: string) => { bytes: ArrayBuffer; at: number }[]
  /** Keep a key's parts in place of whatever it held. */
  keep: (key: string, parts: Iterable<Uint8Array>, at: number) => void
  touch: (key: string, at: number) => void
  del: (key: string) => void
  /** Delete what was last used before `at`. */
  expire: (at: number) => void
  /** The bytes held in all. */
  size: () => number
  /** Each key and its bytes, the longest unused first. */
  stalest: () => { key: string; size: number }[]
}

/** The {@link Parted} bytes of table `name`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { parted } from './beside.ts'
 * let kept = parted(open(':memory:'), 'shelf')
 * kept.raise()
 * kept.keep('a', [Uint8Array.of(1), Uint8Array.of(2)], 5)
 * equal([kept.size(), kept.take('a').length], [2, 2])
 * kept.expire(6)
 * equal(kept.size(), 0)
 * ```
 */
export let parted = (driver: Run, name: string): Parted => {
  let keyed = (key: string) => eq(col('key'), val(key))
  let summed = () => fn('sum', col('size'))
  let del = (key: string) =>
    void driver.query({ t: 'delete', from: name, where: keyed(key) })
  return {
    raise: () =>
      void driver.query(
        {
          t: 'create table',
          name,
          ifNot: true,
          cols: [
            { name: 'key', type: 'text', notNull: true },
            { name: 'part', type: 'integer', notNull: true },
            { name: 'bytes', type: 'blob', notNull: true },
            { name: 'size', type: 'integer', notNull: true },
            { name: 'at', type: 'integer', notNull: true },
          ],
          keys: [{ pk: ['key', 'part'] }],
        } satisfies CreateTable,
      ),
    take: (key) =>
      driver.query(select({
        cols: [col('bytes'), col('at')],
        from: table(name),
        where: keyed(key),
        order: [col('part')],
      })) as { bytes: ArrayBuffer; at: number }[],
    keep: (key, pieces, at) => {
      del(key)
      let part = 0
      for (let piece of pieces) {
        driver.query(insert(name, {
          key,
          part: part++,
          bytes: piece,
          size: piece.byteLength,
          at,
        }))
      }
    },
    touch: (key, at) =>
      void driver.query({
        t: 'update',
        table: name,
        set: { at: val(at) },
        where: keyed(key),
      }),
    del,
    expire: (at) =>
      void driver.query({
        t: 'delete',
        from: name,
        where: lt(col('at'), val(at)),
      }),
    size: () => {
      let [{ held }] = driver.query(select({
        cols: [as(fn('coalesce', summed(), lit(0)), 'held')],
        from: table(name),
      }))
      return Number(held)
    },
    stalest: () =>
      driver.query(select({
        cols: [
          col('key'),
          as(summed(), 'size'),
          as(fn('min', col('at')), 'at'),
        ],
        from: table(name),
        group: [col('key')],
        order: [col('at')],
      })).map((r) => ({ key: String(r.key), size: Number(r.size) })),
  }
}
