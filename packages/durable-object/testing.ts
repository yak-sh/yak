// The stand-in (not part of the published package — see deno.json): a Durable
// Object's storage surface over an in-memory SQLite that takes text
// (../sqlite/testing.ts `textual`), so the adapter can be tested without
// Cloudflare. The surface is small enough to imitate exactly — one
// `exec`, one `transactionSync` — and imitating it exactly is the point:
//
//   it takes only SqlStorageValues     a boolean, a bigint or a byte array
//                                      that reached the engine unconverted
//                                      throws here, as it would in workerd
//   it refuses transactions as SQL     `begin`/`savepoint`/`release` are
//                                      errors; `transactionSync` is the only
//                                      transaction, and it nests
//   it refuses Cloudflare's own tables  a statement naming `_cf_KV` throws
//                                      SQLITE_AUTH, the way workerd's
//                                      authorizer does — see {@link prohibited}
//   it refuses temporary objects       `create temp table`, `create temp
//                                      view` and the rest throw SQLITE_AUTH,
//                                      as workerd's authorizer does
//   a blob comes back as an ArrayBuffer
//   it holds workerd's SQLite limits   100 binds, an expression 100 deep, a
//                                      compound select of 5: see {@link LIMITS}
//   it is workerd's SQLite             the tests' library is workerd's version
//                                      (bin/sqlite.ts), so a CTE named past
//                                      100 cursors is refused as it is there
//
// so a bug this stand-in cannot see is a bug the runtime would not have shown
// either.

import type { Wire } from './sockets.ts'
import {
  col,
  eq,
  insert,
  lit,
  not,
  op,
  type Param,
  render,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { type Limits, shop, type Snapshot, textual } from '../sqlite/testing.ts'
import type { Kv } from './ceiling.ts'
import { type DurableStorage, prohibited, type SqlValue } from './sql.ts'
import { storage, type Store } from './store.ts'

// Where the runtime keeps an object's key-value storage.
let KV = '_cf_KV'

export { shop }

/** A statement run on an object's storage the way its own code runs one. */
export let asked = (
  storage: DurableStorage,
  s: Stmt,
): Record<string, unknown>[] => {
  let { sql, params } = render(s)
  return storage.sql.exec(sql, ...params as SqlValue[]).toArray()
}

// The statements workerd's authorizer refuses: the runtime owns transactions,
// and attaching or vacuuming another database is not on offer.
let REFUSED =
  /^\s*(begin|commit|end|rollback|savepoint|release|attach|detach|vacuum)\b/i

// A temporary table, view, index or trigger, which workerd's authorizer
// refuses.
let TEMPORARY = /^\s*create\s+(?:temp|temporary)\b/i

// Schema cookies, database paths and the analysis sampling limit are private
// to the runtime.
let SCHEMA =
  /^\s*pragma\s+(?:["\w]+\.)?["']?(?:schema_version|analysis_limit|database_list)\b/i

// workerd's SQL authorizer, at the one place it bites an object that reads its
// own schema: a statement that names a table Cloudflare owns is refused — read,
// write or drop alike — while `sqlite_master` still lists it. There is no
// authorizer callback to hang off the engine, so the identifiers a statement
// mentions are what is checked; the runtime names the column too, which nothing
// here can know. Every statement passes through here, so text that cannot
// hold such a name, one without `cf_` in it, is not split into words at all.
let WORD = /[A-Za-z_][A-Za-z0-9_$]*/g
let refused = (query: string): string | undefined =>
  /cf_/i.test(query)
    ? query.replaceAll('"', ' ').match(WORD)?.find(prohibited)
    : undefined

/** The limits workerd sets on every object's SQLite, from its
 * src/workerd/util/sqlite.c++. A statement past one is refused in production
 * however stock SQLite would take it. */
let LIMITS: Limits = {
  length: 8 * 1024 * 1024 + 34,
  sqlLength: 100_000,
  column: 100,
  exprDepth: 100,
  compoundSelect: 5,
  vdbeOp: 25_000,
  functionArg: 127,
  attached: 0,
  likePatternLength: 50,
  variableNumber: 100,
  triggerDepth: 10,
  workerThreads: 0,
}

let ok = (value: unknown): value is SqlValue =>
  value === null || typeof value == 'string' || typeof value == 'number' ||
  value instanceof ArrayBuffer

// Bytes out as an ArrayBuffer, the way the runtime hands back a blob.
let out = (row: Record<string, unknown>) => {
  for (let key in row) {
    let value = row[key]
    if (value instanceof Uint8Array) {
      row[key] = value.buffer.slice(
        value.byteOffset,
        value.byteOffset + value.byteLength,
      )
    }
  }
  return row
}

/**
 * A stand-in for `ctx.storage` over a fresh in-memory database.
 *
 * Members beyond {@link DurableStorage}: three because the runtime has
 * them and an object may ask: `databaseSize`, how many bytes it holds, `kv`,
 * its synchronous key-value storage, and `deleteAll`, the one way to empty it
 * — dropping the tables leaves metadata behind, and an object whose storage
 * is empty ceases to exist. The object's
 * one alarm is here for the same reason: an object that schedules its own
 * return arms it, and a test that drives `alarm()` by hand reads the instant
 * back off `getAlarm` rather than waiting for a runtime to deliver it.
 * `beneath` is the runtime's own hand rather than the object's.
 * `Symbol.dispose` lets the fixture owner release native allocations without
 * waiting for JS GC.
 */
export type Checkpoint = () => StandIn

type StandIn = DurableStorage & {
  sql: { databaseSize: number }
  deleteAll(): Promise<void>
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
  list<T>(options?: { prefix?: string }): Promise<Map<string, T>>
  kv: Kv & {
    delete(key: string): void
    list(
      options: { limit: number; startAfter?: string },
    ): Iterable<[string, unknown]>
  }
  getAlarm(): Promise<number | null>
  setAlarm(at: number): Promise<void>
  deleteAlarm(): Promise<void>
  beneath(statement: Stmt): Record<string, unknown>[]
  checkpoint(): Checkpoint
  [Symbol.dispose](): void
}

export let durable = (
  from?: Snapshot,
  limits: Limits = {},
): StandIn => restored(from, { ...LIMITS, ...limits })

let restored = (
  from: Snapshot | undefined,
  limits: Limits,
  saved?: { alarm: number | null; kept: Map<string, unknown> },
): StandIn => {
  // The one alarm, as the runtime holds it: an instant or nothing, cleared by
  // the delivery that fires it.
  let alarm = saved?.alarm ?? null
  let kept = saved ? structuredClone(saved.kept) : new Map<string, unknown>()
  let db: ReturnType<typeof textual> | undefined
  let closed = false
  let depth = 0
  // Objects that only use alarms or asynchronous key-value storage need
  // no SQLite connection. Open one when a SQL operation first needs it.
  let database = () => {
    if (closed) throw new Error('storage is disposed')
    return db ??= textual(limits, from)
  }
  // The runtime takes an ArrayBuffer; the engine underneath takes bytes.
  let run = (query: string, bindings: (SqlValue | Param)[]) =>
    database().run(
      query,
      bindings.map((b) => b instanceof ArrayBuffer ? new Uint8Array(b) : b),
    )
  // What the stand-in says itself, as the runtime does below the authorizer.
  let said = (s: Stmt) => {
    let { sql, params } = render(s)
    return run(sql, params)
  }
  return {
    // A settled fixture's durable rows, values and alarm. Each call opens
    // private storage with its own lineage, ready for a fresh incarnation.
    checkpoint: () => {
      if (closed || depth) throw new Error('storage must be open and settled')
      let image = db?.snapshot() ?? from
      let saved = { alarm, kept: structuredClone(kept) }
      return () => restored(image, limits, saved)
    },
    // Native SQLite allocations are invisible to the JS heap's GC pressure.
    // A scenario that owns this storage can release it at the end of the test.
    [Symbol.dispose]: () => {
      if (!closed) db?.close()
      closed = true
      db = undefined
    },
    sql: {
      exec: (query, ...bindings) => {
        for (let b of bindings) {
          if (!ok(b)) {
            throw new TypeError(`cannot bind ${typeof b}: ${String(b)}`)
          }
        }
        if (REFUSED.test(query)) {
          throw new Error(
            `not authorized: use transactionSync, not \`${query.trim()}\``,
          )
        }
        if (SCHEMA.test(query) || TEMPORARY.test(query)) {
          throw new Error('not authorized: SQLITE_AUTH')
        }
        let no = refused(query)
        if (no) throw new Error(`access to ${no} is prohibited: SQLITE_AUTH`)
        let rows = run(query, bindings).map(out)
        return { toArray: () => rows, [Symbol.iterator]: () => rows.values() }
      },
      // What this database weighs, the way SQLite itself measures it.
      get databaseSize() {
        let [page] = said({ t: 'pragma', name: 'page_count' })
        let [size] = said({ t: 'pragma', name: 'page_size' })
        return Number(Object.values(page ?? {})[0] ?? 0) *
          Number(Object.values(size ?? {})[0] ?? 0)
      },
    },
    get: <T>(key: string) => {
      if (closed) throw new Error('storage is disposed')
      return Promise.resolve(structuredClone(kept.get(key)) as T | undefined)
    },
    put: (key: string, value: unknown) => {
      if (closed) throw new Error('storage is disposed')
      kept.set(key, structuredClone(value))
      return Promise.resolve()
    },
    delete: (key: string) => Promise.resolve(kept.delete(key)),
    list: <T>({ prefix = '' } = {}) =>
      Promise.resolve(
        new Map(
          [...kept].filter(([key]) => key.startsWith(prefix))
            .sort(([a], [b]) => a < b ? -1 : 1)
            .map(([key, value]) => [key, structuredClone(value) as T]),
        ),
      ),
    // Empty, all of it — tables, indexes and the virtual tables a full-text
    // index is made of. The runtime throws the whole object's storage away;
    // this drops everything in the schema, which over one in-memory database
    // is the same end state. A table another still references by foreign key,
    // or a shadow table its virtual table holds, cannot be dropped first, so
    // what refuses waits for the next round; a round that drops nothing is a
    // failure, thrown rather than left behind as a half-emptied object.
    deleteAll: () => {
      kept.clear()
      let kinds = ['trigger', 'view', 'index', 'table']
      let left = said(select({
        cols: [col('type'), col('name')],
        from: table('sqlite_master'),
        where: not(op('like', col('name'), lit('sqlite_%'))),
      })).sort((a, b) =>
        kinds.indexOf(String(a.type)) - kinds.indexOf(String(b.type))
      )
      while (left.length) {
        let refused: [typeof left[number], unknown][] = []
        for (let it of left) {
          try {
            said({
              t: 'drop',
              kind: it.type as 'table',
              name: String(it.name),
              ifExists: true,
            })
          } catch (e) {
            refused.push([it, e])
          }
        }
        if (refused.length == left.length) throw refused[0][1]
        left = refused.map(([it]) => it)
      }
      return Promise.resolve()
    },
    // The synchronous key-value storage of a SQLite-backed object, in the
    // table the runtime keeps it in, so a transaction that unwinds takes back
    // what it put, as the runtime's does.
    kv: {
      list: ({ limit, startAfter }) => {
        let values = new Map(kept)
        try {
          for (
            let row of said(
              select({ cols: [col('key'), col('value')], from: table(KV) }),
            )
          ) {
            values.set(String(row.key), JSON.parse(String(row.value)))
          }
        } catch (error) {
          if (!/no such table/.test(String(error))) throw error
        }
        return [...values].filter(([k]) =>
          startAfter === undefined || k > startAfter
        )
          .sort(([a], [b]) => a < b ? -1 : 1).slice(0, limit)
      },
      delete: (key) => {
        said({ t: 'delete', from: KV, where: eq(col('key'), val(key)) })
      },
      get: (key) => {
        if (kept.has(key)) return structuredClone(kept.get(key))
        try {
          let [row] = said(select({
            cols: [col('value')],
            from: table(KV),
            where: eq(col('key'), val(key)),
          }))
          return row ? JSON.parse(String(row.value)) : undefined
        } catch (e) {
          // Nothing was ever put: the runtime makes the table on the first.
          if (/no such table/.test(String(e))) return undefined
          throw e
        }
      },
      put: (key, value) => {
        said({
          t: 'create table',
          name: KV,
          ifNot: true,
          cols: [{ name: 'key', type: 'text', pk: true }, {
            name: 'value',
            type: 'text',
          }],
        })
        said({
          ...insert(KV, { key, value: JSON.stringify(value) }),
          or: 'replace',
        })
      },
    },
    getAlarm: () => Promise.resolve(alarm),
    setAlarm: (at: number) => Promise.resolve(void (alarm = at)),
    deleteAlarm: () => Promise.resolve(void (alarm = null)),
    // A statement run below the authorizer, as the runtime itself does:
    // creating `_cf_KV` and reading it back are both things workerd refuses to
    // an object and does itself. This is the only way a test can see what every
    // deployed object actually contains.
    beneath: said,
    // Nested savepoints, which is what the runtime's own transaction is: an
    // inner throw rolls back only the inner run.
    transactionSync: (body) => {
      let name = `do_tx_${depth++}`
      said({ t: 'savepoint', name })
      try {
        let value = body()
        said({ t: 'release', name })
        return value
      } catch (e) {
        said({ t: 'rollback', to: name })
        said({ t: 'release', name })
        throw e
      } finally {
        depth--
      }
    },
  }
}

/** A ready store over that stand-in, schema installed. The shop numbers: its
 * entities are things a person points at by number. */
export let store = (vocab: Vocab = shop): Store => {
  let s = storage(durable(), vocab, { number: true })
  s.install()
  return s
}

/** An error as a Durable Object's stub hands it to its caller: a new `Error`
 * with the name, message and own serializable properties it was thrown with,
 * and none of its class or stack (enhanced error serialization, on from
 * compatibility date 2026-04-21:
 * https://developers.cloudflare.com/workers/runtime-apis/rpc/error-handling/). */
export let crossed = (error: Error): Error => {
  let own = Object.getOwnPropertyNames(error).filter((k) => k != 'stack')
  return Object.assign(
    new Error(error.message),
    structuredClone(Object.fromEntries(
      own.map((k) => [k, (error as unknown as Record<string, unknown>)[k]]),
    )),
    { name: error.name },
  )
}

/** What a stand-in object answers one send with: an `Error` it throws, a body
 * it answers 200 with, or a `Response` as it is. */
export type Answer = Error | string | Response

/** A stand-in Durable Object namespace whose objects answer each send with
 * the next of `answers` (an empty 200 once they run out). It keeps every
 * request it was sent, its body read, in `sent`, and every `get`'s arguments
 * in `gets`; an object's id is its name. */
export let namespace = (answers: Answer[] = []) => {
  let sent: { body: string; headers: Headers }[] = []
  let gets: unknown[][] = []
  let stub = {
    fetch: async (req: Request) => {
      sent.push({ body: await req.text(), headers: req.headers })
      let next = answers.shift()
      if (next instanceof Error) throw next
      return next instanceof Response ? next : new Response(next ?? '')
    },
  }
  return {
    sent,
    gets,
    idFromName: (name: string): unknown => name,
    get: (...args: unknown[]) => (gets.push(args), stub),
  }
}

/**
 * What an object's state was asked of point-in-time recovery. Local workerd
 * refuses a restore, so {@link state} imitates the contract and not the
 * recovery: a bookmark that moves with every read, one for a moment inside the
 * 30-day window and a refusal outside it, and a restore remembered rather than
 * performed.
 */
export type Pitr = {
  /** The bookmark the object was last told to wake at, if it was told one. */
  restore: string
  /** How many times a restart was asked for. */
  aborts: number
  /** Every bookmark handed out, in order. */
  marks: string[]
}

/** One Durable Object's state, as an object's constructor takes it, over `storage`. */
export let state = (storage: StandIn = durable()) => {
  let live: Wire[] = []
  let tagged = new WeakMap<Wire, string[]>()
  let pending = new Set<Promise<unknown>>()
  let pitr: Pitr = { restore: '', aborts: 0, marks: [] }
  let bookmark = (name: string) => {
    pitr.marks.push(name)
    return Promise.resolve(name)
  }
  return {
    pending,
    settled: async () => {
      while (pending.size) await Promise.allSettled([...pending])
    },
    // The answer has gone once read: nothing behind it waits a beat.
    beat: 0,
    waitUntil: (work: Promise<unknown>) => {
      pending.add(work)
      work.then(() => pending.delete(work), () => pending.delete(work))
    },
    storage: Object.assign(
      storage,
      {
        getCurrentBookmark: () => bookmark(`at-${pitr.marks.length}`),
        getBookmarkForTime: (at: number | Date) => {
          let t = at instanceof Date ? at.getTime() : at
          if (Date.now() - t > 30 * 24 * 60 * 60_000) {
            return Promise.reject(
              new Error('the bookmark is outside the 30-day window'),
            )
          }
          return bookmark(`at-${new Date(t).toISOString()}`)
        },
        onNextSessionRestoreBookmark: (b: string) => {
          pitr.restore = b
          return Promise.resolve(`undo-${b}`)
        },
      },
    ),
    live,
    pitr,
    abort: () => void pitr.aborts++,
    acceptWebSocket: (ws: Wire, tags: string[] = []) => {
      live.push(ws)
      tagged.set(ws, tags)
    },
    // A socket that closed is no longer the object's, as in the runtime: let
    // go of here, it would keep the page that opened it for the platform's
    // life.
    getWebSockets: (tag?: string) => {
      for (let i = live.length; i--;) {
        if (live[i].readyState > 1) live.splice(i, 1)
      }
      return tag == null
        ? live
        : live.filter((ws) => tagged.get(ws)?.includes(tag))
    },
    // The runtime lets go of a socket's tags once it has closed, and reading
    // them after throws.
    getTags: (ws: Wire) => {
      if (ws.readyState > 1) {
        throw new Error(
          "you must call 'acceptWebSocket()' before attempting to access the tags of a WebSocket.",
        )
      }
      return tagged.get(ws) ?? []
    },
  }
}
