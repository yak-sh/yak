// The write log over SQLite (@yaks/sql `WriteLog`): two plain tables beside the
// graph, in no vocabulary and no app's migration, so the log works where the
// graph above cannot stand, and a receipt written inside a graph's transaction
// commits with it.
import {
  among,
  and,
  as,
  col,
  type CreateTable,
  desc,
  type Driver,
  DURABLE,
  eq,
  type Expr,
  ge,
  gt,
  isNull,
  lit,
  lt,
  not,
  op,
  or,
  RECEIPT,
  select,
  type Stmt,
  table,
  val,
  type WriteLog,
} from '@yaks/sql'

let LOG = 'yak_writes'
let KEY = 'idempotency_key'
let ANSWERS = 'yak_write_answers'
let BATCH = 16

let WRITES: CreateTable = {
  t: 'create table',
  name: LOG,
  ifNot: true,
  cols: [
    { name: 'seq', type: 'integer', pk: true, autoincrement: true },
    { name: 'at', type: 'text', notNull: true },
    { name: 'headers', type: 'text', notNull: true },
    { name: 'body', type: 'text', notNull: true },
    { name: 'state', type: 'text', notNull: true, default: lit('pending') },
    { name: 'tries', type: 'integer', notNull: true, default: lit(0) },
    { name: 'why', type: 'text' },
    { name: KEY, type: 'text' },
    { name: 'answer', type: 'text' },
    { name: 'generation', type: 'integer' },
    { name: 'audit', type: 'integer', notNull: true, default: lit(0) },
    { name: 'status', type: 'integer' },
    { name: 'search', type: 'text' },
  ],
}

let PARTS: CreateTable = {
  t: 'create table',
  name: ANSWERS,
  ifNot: true,
  cols: [
    { name: 'seq', type: 'integer', notNull: true },
    { name: 'part', type: 'integer', notNull: true },
    { name: 'body', type: 'text', notNull: true },
  ],
}

let PENDING: Expr = eq(col('state'), lit('pending'))
let FAILED: Expr = eq(col('state'), lit('failed'))
let APPLIED: Expr = eq(col('state'), lit('applied'))
let RUNNING: Expr = eq(col('state'), lit('running'))
let INTERRUPTED: Expr = eq(col('state'), lit('interrupted'))
let UNREVIEWED: Expr = eq(col('state'), lit('unreviewed'))
let AUDIT: Expr = eq(col('audit'), lit(1))
let REVIVABLE: Expr = and(FAILED, not(AUDIT))
let REVIEWABLE: Expr = or(INTERRUPTED, UNREVIEWED, and(FAILED, AUDIT))
// Case-sensitive, just like the browser's stable key prefix. Keep this in the
// partial index too, so expiry never walks indefinitely retained receipts.
let EXPIRABLE: Expr = and(
  APPLIED,
  not(AUDIT),
  or(isNull(col(KEY)), not(op('glob', col(KEY), lit(`${DURABLE}*`)))),
)

// The keys writers named sort in two runs, `outbox:receipt:…` and
// `receipt:…`; a key kept as its sender said it sorts outside both, so the
// key's index finds those alone. A row with no key compares as neither. `;` is
// the character after `:`.
let past = (prefix: string) => prefix.slice(0, -1) + ';'
let UNNAMED: Expr = or(
  lt(col(KEY), lit(DURABLE + RECEIPT)),
  and(ge(col(KEY), lit(past(DURABLE + RECEIPT))), lt(col(KEY), lit(RECEIPT))),
  ge(col(KEY), lit(past(RECEIPT))),
)

let SCHEMA = (): Stmt[] => [
  {
    t: 'create index',
    name: `${LOG}_${KEY}`,
    on: LOG,
    cols: [col(KEY)],
    unique: true,
    ifNot: true,
  },
  // Ordinary keyed receipts last ten minutes; outbox receipts last forever.
  // Neither pending work nor expiry may scan that retained history.
  {
    t: 'create index',
    name: `${LOG}_pending`,
    on: LOG,
    cols: [col('seq')],
    where: PENDING,
    ifNot: true,
  },
  {
    t: 'create index',
    name: `${LOG}_expiring`,
    on: LOG,
    cols: [col('at')],
    where: EXPIRABLE,
    ifNot: true,
  },
  {
    t: 'create index',
    name: `${ANSWERS}_seq_part`,
    on: ANSWERS,
    cols: [col('seq'), col('part')],
    unique: true,
    ifNot: true,
  },
  // Waking repairs only interrupted attempts, never successful history.
  ...['running', 'failed'].map((state): Stmt => ({
    t: 'create index',
    name: `${LOG}_${state}`,
    on: LOG,
    cols: [col('seq')],
    where: eq(col('state'), lit(state)),
    ifNot: true,
  })),
]

// Split on Unicode boundaries so every SQLite text value fits the host's row
// limit and joining the values reproduces the answer byte for byte.
let pieces = function* (text: string) {
  for (let i = 0; i < text.length;) {
    let end = Math.min(i + 300_000, text.length)
    let last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xD800 && last <= 0xDBFF) end--
    yield text.slice(i, end)
    i = end
  }
}

// What a connection knows of its log without reading it: when it last expired
// receipts, and that it holds no waiting write, from the last look until
// something makes one. Every row in the log is written here, so a look is good
// until one of those runs.
let swept = new WeakMap<object, number>()
let idle = new WeakSet<object>()

let at = (seq: number): Expr => eq(col('seq'), val(seq))

let kept = (r: Record<string, unknown>) => ({
  seq: Number(r.seq),
  headers: String(r.headers),
  body: String(r.body),
  ...r.search ? { search: String(r.search) } : {},
})

/** The write log of `db`'s connection.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { writeLog } from './writes.ts'
 * let log = writeLog(open(':memory:'))
 * log.raise()
 * let seq = log.add({ at: 'now', headers: '[]', body: 'hi', key: null }, true)
 * equal(log.next()?.body, 'hi')
 * log.done(seq)
 * equal(log.next(), null)
 * ```
 */
export let writeLog = (db: Driver): WriteLog => {
  let found = logs.get(db)
  if (found) return found
  let log = bound(db)
  logs.set(db, log)
  return log
}

let logs = new WeakMap<Driver, WriteLog>()

let bound = (db: Driver): WriteLog => {
  let of = db.connection ?? db
  let set = (fields: Record<string, Expr>, where: Expr) =>
    db.query({ t: 'update', table: LOG, set: fields, where })
  let changed = (fields: Record<string, Expr>, where: Expr) =>
    db.query({
      t: 'update',
      table: LOG,
      set: fields,
      where,
      returning: [col('seq')],
    }).length
  let unpart = (seq: number) =>
    void db.query({ t: 'delete', from: ANSWERS, where: at(seq) })
  let part = (seq: number, answer: string) => {
    for (let [i, body] of [...pieces(answer)].entries()) {
      db.query({
        t: 'insert',
        into: ANSWERS,
        cols: ['seq', 'part', 'body'],
        rows: [[val(seq), val(i), val(body)]],
      })
    }
  }
  let next = (seq = 0) => {
    if (idle.has(of)) return null
    let [row] = db.query(select({
      cols: [col('seq'), col('headers'), col('body'), col('search')],
      from: table(LOG),
      where: and(PENDING, gt(col('seq'), val(seq))),
      order: [col('seq')],
      limit: lit(1),
    }))
    if (!row && !seq) idle.add(of)
    return row ? kept(row) : null
  }
  let exists = (where: Expr) =>
    db.query(select({
      cols: [lit(1)],
      from: table(LOG),
      where,
      limit: lit(1),
    })).length > 0
  return {
    connection: of,
    raise: () => {
      db.query(WRITES)
      db.query(PARTS)
      // An object keeps its log across code versions: add what it predates.
      let has = db.query({ t: 'pragma', name: 'table_info', arg: LOG })
        .map((r) => String(r.name))
      for (let add of WRITES.cols) {
        if (!has.includes(add.name)) {
          db.query({ t: 'alter table', table: LOG, add })
        }
      }
      for (let stmt of SCHEMA()) db.query(stmt)
      // The old index included durable receipts: retired after its replacement.
      db.query({
        t: 'drop',
        kind: 'index',
        name: `${LOG}_expiry`,
        ifExists: true,
      })
    },
    add: (row, placed) => {
      if (!row.applied) idle.delete(of)
      let answer = row.applied
      let [made] = db.query({
        t: 'insert',
        into: LOG,
        cols: [
          'at',
          'headers',
          'body',
          KEY,
          'generation',
          'search',
          ...answer ? ['state', 'answer', 'status'] : [],
        ],
        rows: [[
          val(row.at),
          val(row.headers),
          val(row.body),
          val(row.key),
          lit(1),
          val(row.search || null),
          ...answer ? [lit('applied'), val(answer.answer), lit(200)] : [],
        ]],
        returning: placed ? [col('seq')] : undefined,
      })
      return Number(made?.seq)
    },
    expire: (now, window) => {
      if (now - (swept.get(of) ?? -Infinity) < window / 10) return
      let gone = new Date(now - window).toISOString()
      let rows = db.query({
        t: 'delete',
        from: LOG,
        where: among(
          col('seq'),
          select({
            cols: [col('seq')],
            from: table(LOG),
            where: and(EXPIRABLE, lt(col('at'), val(gone))),
            order: [col('at')],
            limit: lit(BATCH),
          }),
        ),
        // SQLite materializes RETURNING before yielding its first row. The
        // inline receipt can occupy nearly a whole SQLite row.
        returning: [col('seq'), as(isNull(col('answer')), 'chunked')],
      })
      for (let row of rows) if (row.chunked) unpart(Number(row.seq))
      if (rows.length < BATCH) swept.set(of, now)
    },
    // A reset rolls the graph transaction back, but not this earlier marker. A
    // committed write changes or removes its log row in the graph transaction.
    started: (seq) =>
      void set(
        { state: lit('running'), tries: op('+', col('tries'), lit(1)) },
        and(at(seq), PENDING),
      ),
    unstarted: (seq) => {
      idle.delete(of)
      set(
        { state: lit('pending'), tries: op('-', col('tries'), lit(1)) },
        seq == null ? RUNNING : and(at(seq), RUNNING),
      )
    },
    // A running marker survives a reset. Older code could leave a pending write
    // after starting it, so every row it left is unreviewed until someone reads
    // the body and deliberately retries. New writes carry a generation and keep
    // ordinary automatic replay while they have not started.
    interrupted: () => ({
      running: changed({
        state: lit('interrupted'),
        why: lit(
          'the Store reset while applying this write; inspect before retrying',
        ),
      }, RUNNING),
      unreviewed: changed({
        state: lit('unreviewed'),
        why: lit(
          'this write predates attempt tracking; inspect before retrying',
        ),
      }, and(PENDING, isNull(col('generation')))),
    }),
    list: (seq, recent) =>
      db.query(select({
        cols: [
          col('seq'),
          col('at'),
          col('state'),
          col('tries'),
          col('why'),
          col('status'),
          col('audit'),
          col('headers'),
          ...(seq == null ? [] : [col('body'), col(KEY), col('answer')]),
        ],
        from: table(LOG),
        where: seq != null ? at(seq) : recent ? undefined : not(APPLIED),
        order: [recent ? desc(col('seq')) : col('seq')],
        limit: lit(seq == null ? 100 : 1),
      })) as ReturnType<WriteLog['list']>,
    retry: (seq) => {
      idle.delete(of)
      return changed({
        state: lit('pending'),
        generation: lit(1),
        audit: lit(1),
        why: lit(null),
        answer: lit(null),
        status: lit(null),
      }, and(at(seq), REVIEWABLE)) > 0
    },
    kept: (seq) => {
      let [row] = db.query(select({
        cols: [col('seq'), col('headers'), col('body'), col('search')],
        from: table(LOG),
        where: and(at(seq), REVIEWABLE),
        limit: lit(1),
      }))
      return row && kept(row)
    },
    found: (key, headers) => {
      let [row] = db.query(select({
        cols: [
          col('seq'),
          col('state'),
          col('why'),
          col('answer'),
          col('audit'),
          ...(headers ? [col('headers')] : []),
        ],
        from: table(LOG),
        where: eq(col(KEY), val(key)),
      }))
      return row && {
        seq: Number(row.seq),
        state: String(row.state),
        why: row.why == null ? null : String(row.why),
        answer: row.answer == null ? null : String(row.answer),
        audit: row.audit == 1,
        ...headers ? { headers: String(row.headers) } : {},
      }
    },
    unnamed: () =>
      db.query(select({
        cols: [col('seq'), col(KEY), col('headers')],
        from: table(LOG),
        where: UNNAMED,
      })).map((r) => ({
        seq: Number(r.seq),
        key: String(r[KEY]),
        headers: String(r.headers),
      })),
    rename: (seq, key, headers) =>
      void set({ [KEY]: val(key), headers: val(headers) }, at(seq)),
    part,
    unpart,
    outcome: (seq) => {
      let rows = db.query(select({
        cols: [col('body')],
        from: table(ANSWERS),
        where: at(seq),
        order: [col('part')],
      }))
      if (!rows.length) throw new Error(`audited write ${seq} has no outcome`)
      return rows.map((r) => String(r.body)).join('')
    },
    entry: (seq) => {
      let [row] = db.query(select({
        cols: [col(KEY), col('audit')],
        from: table(LOG),
        where: at(seq),
      }))
      return row && {
        key: row[KEY] == null ? null : String(row[KEY]),
        audit: row.audit == 1,
      }
    },
    applied: (seq, row) =>
      void set({
        state: lit('applied'),
        ...row.at == null ? {} : { at: val(row.at) },
        ...row.body == null ? {} : { body: val(row.body) },
        answer: val(row.answer),
        status: lit(200),
      }, at(seq)),
    next,
    waiting: () => next() != null,
    recovering: () => exists(or(PENDING, REVIVABLE)),
    done: (seq) =>
      void db.query({
        t: 'delete',
        from: LOG,
        where: and(at(seq), not(APPLIED)),
      }),
    aside: (seq, why) =>
      void set(
        { state: lit('failed'), why: val(why) },
        and(at(seq), or(PENDING, RUNNING)),
      ),
    revived: () => {
      idle.delete(of)
      set({ state: lit('pending') }, REVIVABLE)
    },
    dead: (seq, why) =>
      void set({ state: lit('refused'), why: val(why) }, at(seq)),
    held: (seq) => exists(and(at(seq), or(PENDING, FAILED, RUNNING))),
    // One read a state, each on its own index: a log also keeps receipts, and
    // an outbox's for good.
    unanswered: () =>
      [PENDING, RUNNING, FAILED].flatMap((where) =>
        db.query(select({
          cols: [
            col('seq'),
            col('headers'),
            col('body'),
            col('search'),
            col('tries'),
          ],
          from: table(LOG),
          where,
        }))
      ).map((r) => ({ ...kept(r), tries: Number(r.tries) }))
        .sort((a, b) => a.seq - b.seq),
    stored: (after, limit) =>
      db.query(select({
        cols: [
          col('seq'),
          col('state'),
          col('headers'),
          col('body'),
          col('answer'),
        ],
        from: table(LOG),
        where: gt(col('seq'), val(after)),
        order: [col('seq')],
        limit: val(limit),
      })).map((r) => ({
        ...kept(r),
        state: String(r.state),
        answer: r.answer == null ? null : String(r.answer),
      })),
    rewrite: (was, body, answer) =>
      changed(
        { body: val(body), answer: val(answer) },
        and(
          at(was.seq),
          eq(col('state'), val(was.state)),
          eq(col('body'), val(was.body)),
        ),
      ) > 0,
  }
}
