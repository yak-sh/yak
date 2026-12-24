#!/usr/bin/env -S deno run -A
// One-time: the journal's values become versions (D-395, T-130972), while the
// graph serves.
//
//   deno run -A bin/migrate-history.ts fill <db>        every entity, in windows
//   deno run -A bin/migrate-history.ts follow <db>      what was written since
//   deno run -A bin/migrate-history.ts check <db> <n>   compare, changing nothing
//
// `fill` makes the tables of versions empty and rebuilds the history of one
// range of entities per transaction: their live rows as the open versions, and
// every earlier version the journal's values (`journal_field`) tell, each
// `[from, to)` in transaction ids. An entity's history is always rebuilt
// whole, so doing one again is safe, and a stopped run resumes where it was.
//
// `follow` rebuilds the entities written since, and runs again until the
// processes that started before @yaks/journal kept versions have all ended. A
// change recorded without values is a versioning process's, and its value is
// the version it already keeps.
//
// Some writes went around the journal. A live row that differs from the
// journal's last version is open from that version's transaction. A row the
// journal never saw begin starts at its entity's first transaction, or when
// `created` says the entity was made, or before history where neither tells. A version it never saw
// end ends at the entity's burial, or at the transaction this move began at.

import { compose, facet } from '@yaks/cli/host'
import { read as config } from '@yaks/cli'
import type { Comp } from '@yaks/graph'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { sha256 } from '@yaks/graph/sha256'
import { dec } from '@yaks/journal'
import { isBody, sqliteBlobs } from '@yaks/blob'
import {
  among,
  and,
  array,
  as,
  call,
  cell,
  col,
  eq,
  type Expr,
  fn,
  ge,
  gt,
  isNull,
  join,
  left,
  lit,
  lt,
  not,
  op,
  type Param,
  parts,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql'
import {
  beside,
  bindStorage,
  BRANCH,
  FROM,
  historySchema,
  keeps,
  meta,
  standing,
  statements,
  TO,
  upsertSql,
} from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { add } from '@yaks/sqlite/follow'
import { covered, stored } from '../packages/sqlite/history.ts'
import { SHAPES } from '../packages/sqlite/history-shapes.ts'
import { versions } from '../packages/sqlite/lent.ts'
import { names } from '../packages/journal/names.ts'

let [mode, db, n] = Deno.args
if (!db || !['fill', 'follow', 'check'].includes(mode)) {
  throw new Error('usage: migrate-history.ts fill|follow|check <db> [n]')
}
let say = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
let num = (v: unknown) => Number(v ?? 0)
let sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

let cfg = config(`${Deno.env.get('HOME')}/.yak/yak.json`)
let h = await compose(
  { ...cfg, db, tracker: undefined, duties: false },
  ['graph'],
  facet,
  { process: false, readOnly: true },
)
let words = h.vocab
await h.close()

let d = open(db)
let vocab = bindStorage(d, words)
let named = names(words)
let sql = statements(d)
// Where the time of a window goes, by statement and table.
let spent = new Map<string, number>()
let total = new Map<string, number>()
let query = d.query.bind(d)
d.query = ((s: Stmt, ...rest: []) => {
  let at = performance.now()
  try {
    return query(s, ...rest)
  } finally {
    let on = 'into' in s ? s.into : s.t == 'delete' ? s.from : ''
    let k = `${s.t} ${on}`
    let took = performance.now() - at
    for (let m of [spent, total]) m.set(k, (m.get(k) ?? 0) + took)
  }
}) as typeof d.query
let slowest = () =>
  [...spent].sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([k, ms]) => `${k} ${Math.round(ms)}`).join(', ')
let blobs = sqliteBlobs(sql)
let marks = meta(d)
let MARK = 'history:move'
type Mark = { began: number; next: number; since: number; filled?: boolean }
let marked = (): Mark | undefined => {
  let v = marks.get(MARK)
  return v ? JSON.parse(v) : undefined
}
let mark = (m: Mark) => marks.set(MARK, JSON.stringify(m))

let tables = () =>
  new Set(
    d.query(select({
      cols: [col('name')],
      from: table('sqlite_master'),
      where: eq(col('type'), lit('table')),
    })).map((r) => String(r.name)),
  )
let most = (name: string, c: string) =>
  num(
    d.query(select({ cols: [as(fn('max', col(c)), 'n')], from: table(name) }))[
      0
    ]?.n,
  )
let tip = () => most('journal_tx', 'id')

if (mode == 'fill' && !marked()) {
  let stood = standing(d, vocab)
  let left = add(
    d,
    historySchema(
      vocab,
      (comp, c) => {
        let found = stood[comp]?.cols.find((r) => r.name == c)
        return found ? String(found.type ?? '') : undefined
      },
      (comp) =>
        stood[comp]?.cols.map((r) => ({
          name: String(r.name),
          type: String(r.type ?? ''),
        })) ?? [],
    ),
  )
  if (left.length) throw new AggregateError(left, 'tables of versions')
  let at = tip()
  await sql.atomic(() => mark({ began: at, next: 0, since: at }))
  say('made the tables of versions at', at)
}
let begun = marked()
if (!begun) throw new Error('nothing to follow or check: run fill first')

let stands = tables()
let comps = [...covered(vocab)].filter((c) =>
  keeps(vocab, c) && stands.has(c) && stands.has(beside(c))
)
let kept = new Set(comps)
let skipped = new Map<string, number>()

// ---- the journal's clock ----

let [first] = d.query(
  select({
    cols: [col('ts')],
    from: table('journal_tx'),
    order: [col('id')],
    limit: lit(1),
  }),
)
let start = String(first.ts)
// The first transaction at or after a moment: every 500th one's time is held
// here, and the stretch the moment falls in is read.
let STRIDE = 500
let grid: { id: number; ts: string }[] = []
let clocked = new Map<string, number>()
let clock = (at: string): number => {
  let known = clocked.get(at)
  if (known != null) return known
  if (!grid.length) {
    for (let id = 1, end = tip(); id <= end; id += STRIDE) {
      let [r] = d.query(select({
        cols: [col('id'), col('ts')],
        from: table('journal_tx'),
        where: ge(col('id'), val(id)),
        order: [col('id')],
        limit: lit(1),
      }))
      if (r) grid.push({ id: num(r.id), ts: String(r.ts) })
    }
  }
  let lo = 0, hi = grid.length
  while (lo < hi) {
    let mid = (lo + hi) >> 1
    if (grid[mid].ts < at) lo = mid + 1
    else hi = mid
  }
  let [r] = d.query(select({
    cols: [col('id')],
    from: table('journal_tx'),
    where: and(
      ge(col('id'), val(grid[Math.max(0, lo - 1)].id)),
      ge(col('ts'), val(at)),
    ),
    order: [col('id')],
    limit: lit(1),
  }))
  let id = r ? num(r.id) : tip()
  if (clocked.size > 100_000) clocked.clear()
  clocked.set(at, id)
  return id
}

// ---- one set of entities ----

type Change = {
  tx: number
  ts: string
  comp: string
  op: string
  value: Comp
  // what the component held after, rather than what was patched
  whole?: boolean
}
type Version = { comp: string; value: Comp; from: number; to: number }
type Of = (c: Expr) => Expr

let same = (a: Comp, b: Comp) =>
  Object.keys({ ...a, ...b }).every((k) =>
    JSON.stringify(a[k] ?? null) == JSON.stringify(b[k] ?? null)
  )

let walk = (changes: Change[]) => {
  let held = new Map<string, { value: Comp; from: number }>()
  let ended: Version[] = []
  let last = new Map<string, number>()
  let end = (comp: string, to: number) => {
    let o = held.get(comp)
    if (!o) return
    held.delete(comp)
    if (o.from < to) ended.push({ comp, ...o, to })
    last.set(comp, to)
  }
  for (let ch of changes) {
    if (ch.comp == 'entity') {
      if (ch.op != 'remove') continue
      for (let comp of [...held.keys()]) {
        if (comp != TOMBSTONE) end(comp, ch.tx)
      }
      if (!held.has(TOMBSTONE)) {
        held.set(TOMBSTONE, { value: { deleted_at: ch.ts }, from: ch.tx })
      }
      continue
    }
    if (ch.op != 'remove') end(TOMBSTONE, ch.tx)
    if (!kept.has(ch.comp)) {
      skipped.set(ch.comp, (skipped.get(ch.comp) ?? 0) + 1)
      continue
    }
    if (ch.op == 'remove') {
      end(ch.comp, ch.tx)
      continue
    }
    let o = held.get(ch.comp)
    let value = ch.whole ? ch.value : { ...o?.value, ...ch.value }
    if (o && same(o.value, value)) continue
    if (o && o.from == ch.tx) o.value = value
    else {
      if (o) ended.push({ comp: ch.comp, ...o, to: ch.tx })
      held.set(ch.comp, { value, from: ch.tx })
    }
  }
  return { ended, held, last }
}

// A body is kept under its hash. An old journal recorded some as a reference
// to an entity named by that hash, and some as their text.
let SHA = /^[0-9a-f]{64}$/
let jc = (c: string) => col(c, 'jc'), jf = (c: string) => col(c, 'jf')
// Components this host keeps no history of, whose rows are never read.
let exempt = words.all.filter((c) => c != 'entity' && !kept.has(c))
  .flatMap((c) => named.comps(c))

type Life = { eid: string; changes: Change[] }
let lives = (of: Of, texts: Map<string, string>): Map<number, Life> => {
  let out = new Map<number, Life>()
  let bare: [string, Change][] = []
  let rows = d.query(select({
    cols: [
      as(jc('entity'), 'id'),
      as(col('eid', 'e'), 'eid'),
      as(jc('id'), 'change'),
      as(fn('coalesce', col('clock', 'jt'), jc('tx')), 'tx'),
      as(col('ts', 'jt'), 'ts'),
      as(jc('component'), 'comp'),
      as(jc('operation'), 'op'),
      as(jf('field'), 'prop'),
      as(jf('value'), 'value'),
      as(col('eid', 'r'), 'address'),
    ],
    from: table('journal_change', 'jc'),
    joins: [
      join(table('entity', 'e'), eq(col('id', 'e'), jc('entity'))),
      join(table('journal_tx', 'jt'), eq(col('id', 'jt'), jc('tx'))),
      left(
        table('journal_field', 'jf'),
        and(eq(jf('change'), jc('id')), eq(jf('present'), lit(1))),
      ),
      left(table('entity', 'r'), eq(col('id', 'r'), jf('ref'))),
    ],
    where: and(
      of(jc('entity')),
      eq(fn('coalesce', col('branch', 'jt'), lit(0)), lit(0)),
      not(among(jc('component'), array(exempt))),
    ),
    order: [jc('entity'), jc('tx'), jc('ordinal'), jc('id'), jf('ordinal')],
  }))
  for (let i = 0; i < rows.length;) {
    let r = rows[i], id = num(r.id)
    let life = out.get(id)
    if (!life) out.set(id, life = { eid: String(r.eid), changes: [] })
    let ch: Change = {
      tx: num(r.tx),
      ts: String(r.ts),
      comp: named.compLabel(String(r.comp)),
      op: String(r.op),
      value: {},
    }
    if (r.prop == null && ch.op != 'remove') bare.push([life.eid, ch])
    for (; i < rows.length && rows[i].change == r.change; i++) {
      let f = rows[i]
      if (f.prop == null) continue
      let prop = named.propLabel(String(f.prop)), v = dec(f.value)
      if (f.address != null) v = String(f.address)
      else if (
        typeof v == 'string' && !SHA.test(v) &&
        isBody(words.prop(ch.comp, prop))
      ) {
        let sha = sha256(v)
        texts.set(sha, v)
        v = sha
      }
      ch.value[prop] = v
    }
    life.changes.push(ch)
  }
  // A versioning process recorded no values: its versions hold them.
  let late = bare.filter(([, ch]) => ch.tx > begun!.began && kept.has(ch.comp))
  if (late.length) {
    let had = new Map(
      lend.of({ eids: [...new Set(late.map(([eid]) => eid))] })
        .map((v) => [`${v.eid} ${v.comp} ${v.from}`, v.value]),
    )
    for (let [eid, ch] of late) {
      let value = had.get(`${eid} ${ch.comp} ${ch.tx}`)
      if (value) [ch.value, ch.whole] = [value, true]
    }
  }
  return out
}
let lend = versions(d, vocab)

d.query({
  t: 'create table',
  name: 'starts',
  temp: true,
  ifNot: true,
  cols: [{ name: 'k', type: 'text', pk: true }, {
    name: 'tx',
    type: 'integer',
  }],
})
let bulk = (into: string, cols: string[], rows: Param[][]) => {
  for (let part of parts(rows)) {
    d.query({
      t: 'insert',
      into,
      cols,
      q: select({
        cols: cols.map((_, i) => cell(i)),
        from: call('json_each', [val(part)]),
      }),
    })
  }
}

// Whether these entities have no versions yet, so there are none to clear.
let fresh = false

let count = {
  entities: 0,
  open: 0,
  ended: 0,
  spans: 0,
  unseenStart: 0,
  unseenEnd: 0,
  texts: 0,
}

// Everything read of the journal, ready to write.
let prepared = (of: Of) => {
  let texts = new Map<string, string>()
  let all = lives(of, texts)
  let made = new Map(
    d.query(select({
      cols: [col('entity'), col('at')],
      from: table('created'),
      where: of(col('entity')),
    })).map((r) => [num(r.entity), String(r.at)]),
  )
  let graves = new Map(
    d.query(select({
      cols: [col('entity'), col('deleted_at')],
      from: table(TOMBSTONE),
      where: of(col('entity')),
    })).map((r) => [num(r.entity), String(r.deleted_at)]),
  )
  let told = new Map(
    [...all].map(([id, l]) => [id, { eid: l.eid, ...walk(l.changes) }]),
  )
  let starts: Param[][] = []
  for (let [id, t] of told) {
    for (let [comp, to] of t.last) {
      if (!t.held.has(comp)) starts.push([`${comp} ${id}`, to])
    }
    for (let [comp, o] of t.held) starts.push([`${comp} ${id}`, o.from])
    // Begun by a write the journal never saw, of an entity made since.
    if ((made.get(id) ?? '') > start) {
      starts.push([`* ${id}`, all.get(id)!.changes[0].tx])
    }
  }
  for (let [id, at] of graves) {
    let t = told.get(id)
    if (at > start && !t?.held.has(TOMBSTONE) && !t?.last.has(TOMBSTONE)) {
      starts.push([`${TOMBSTONE} ${id}`, clock(at)])
    }
  }
  d.query({ t: 'delete', from: 'starts' })
  bulk('starts', ['k', 'tx'], starts)
  return { told, texts, graves, made }
}

let startOf = (comp: string, key: Expr) =>
  sub(select({
    cols: [col('tx', 's')],
    from: table('starts', 's'),
    where: eq(
      col('k', 's'),
      op('||', key, col('entity', comp)),
    ),
  }))

let write = (
  of: Of,
  { told, texts, graves, made }: ReturnType<typeof prepared>,
) => {
  for (let [sha, text] of texts) {
    if (blobs.has(sha)) continue
    blobs.put(sha, new TextEncoder().encode(text))
    count.texts++
  }
  let mine = (c: string): Expr => and(of(col(c)), eq(col(BRANCH), lit(0)))
  let spans = new Map<string, [number | null, number][]>()
  let span = (id: number, comp: string, from: number | null, to: number) => {
    let k = `${comp} ${id}`, held = spans.get(k)
    if (held) held.push([from, to])
    else spans.set(k, [[from, to]])
  }
  let live = new Set<string>()
  for (let comp of comps) {
    if (!fresh) {
      d.query({ t: 'delete', from: beside(comp), where: mine('entity') })
    }
    let cols = stored(vocab, comp)
    let rows = d.query({
      t: 'insert',
      into: beside(comp),
      cols: ['entity', ...cols, BRANCH, FROM, TO],
      q: select({
        cols: [
          col('entity', comp),
          ...cols.map((c) => col(c, comp)),
          lit(0),
          fn(
            'coalesce',
            startOf(comp, lit(`${comp} `)),
            comp == TOMBSTONE ? lit(null) : startOf(comp, lit('* ')),
          ),
          lit(0),
        ],
        from: table(comp),
        where: of(col('entity', comp)),
      }),
      returning: [col('entity'), as(col(FROM), 'since')],
    })
    count.open += rows.length
    // Of an entity made since the journal began that it never recorded: open
    // from when the entity was made.
    let late = new Map<number, number[]>()
    for (let r of rows) {
      let id = num(r.entity), at = made.get(id)
      if (r.since != null || comp == TOMBSTONE || !at || at <= start) continue
      let tx = clock(at)
      r.since = tx
      late.set(tx, [...late.get(tx) ?? [], id])
    }
    for (let [tx, ids] of late) {
      d.query({
        t: 'update',
        table: beside(comp),
        set: { [FROM]: val(tx) },
        where: and(
          among(col('entity'), array(ids)),
          eq(col(BRANCH), lit(0)),
          eq(col(TO), lit(0)),
        ),
      })
    }
    for (let r of rows) {
      let id = num(r.entity)
      live.add(`${comp} ${id}`)
      span(id, comp, r.since == null ? null : num(r.since), 0)
      let t = told.get(id)
      if (!t?.held.has(comp)) count.unseenStart++
    }
  }
  for (let [id, { eid, ended, held }] of told) {
    count.entities++
    let lost = [...held].flatMap(([comp, o]): Version[] => {
      if (live.has(`${comp} ${id}`)) return []
      count.unseenEnd++
      let at = graves.get(id)
      let buried = comp != TOMBSTONE && at && at > start ? clock(at) : 0
      let to = Math.max(buried > o.from ? buried : begun!.began, o.from + 1)
      return [{ comp, ...o, to }]
    })
    for (let v of [...ended, ...lost]) {
      let at = [lit(0), val(v.from), val(v.to)]
      let w = v.comp == TOMBSTONE ? undefined : upsertSql(
        vocab,
        eid,
        v.comp,
        v.value,
      )
      if (w && w.q?.t != 'select') throw new Error(`no select for ${v.comp}`)
      d.query({
        t: 'insert',
        into: beside(v.comp),
        ...w?.q?.t == 'select'
          ? {
            cols: [...w.cols!, BRANCH, FROM, TO],
            q: { ...w.q, cols: [...w.q.cols!, ...at] },
          }
          : {
            cols: ['entity', 'deleted_at', BRANCH, FROM, TO],
            rows: [[val(id), val(String(v.value.deleted_at)), ...at]],
          },
      } as Stmt)
      count.ended++
      span(id, v.comp, v.from, v.to)
    }
  }
  if (!fresh) d.query({ t: 'delete', from: SHAPES, where: mine('entity') })
  let out: Param[][] = []
  for (let [k, list] of spans) {
    let [comp, id] = k.split(' ')
    list.sort(([a], [b]) => (a ?? 0) - (b ?? 0))
    let joined: [number | null, number][] = []
    for (let [from, to] of list) {
      let was = joined.at(-1)
      if (was && was[1] == from) was[1] = to
      else joined.push([from, to])
    }
    for (let [from, to] of joined) out.push([Number(id), comp, 0, from, to])
  }
  bulk(SHAPES, ['entity', 'component', BRANCH, FROM, TO], out)
  count.spans += out.length
}

// ---- the passes ----

let AIM = 150
let holds: number[] = []
// One transaction, timed from inside it: how long others waited on its lock.
let hold = async (body: () => void) => {
  let ms = 0
  let whole = performance.now()
  let inside = 0
  await sql.atomic(() => {
    waitMs += performance.now() - whole
    whole = performance.now()
    spent.clear()
    body()
    inside = performance.now() - whole
  })
  ms = performance.now() - whole
  bodyMs += inside
  commitMs += ms - inside
  if (ms > 1000) {
    say('slow', Math.round(ms), 'body', Math.round(inside), slowest())
  }
  holds.push(ms)
  await sleep(Math.max(20, ms * 2))
  return ms
}
let readMs = 0, waitMs = 0, bodyMs = 0, commitMs = 0
let locks = () => {
  let s = holds.toSorted((a, b) => a - b)
  let at = (q: number) => Math.round(s[Math.floor(q * (s.length - 1))] ?? 0)
  return {
    windows: s.length,
    p50: at(.5),
    p99: at(.99),
    max: at(1),
    held: Math.round(holds.reduce((a, b) => a + b, 0)),
    readMs: Math.round(readMs),
    waitMs: Math.round(waitMs),
    bodyMs: Math.round(bodyMs),
    commitMs: Math.round(commitMs),
    top: [...total].sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([k, ms]) => `${k} ${Math.round(ms)}`).join(', '),
    over1s: s.filter((m) => m > 1000).length,
  }
}

let fill = async () => {
  fresh = true
  let end = most('entity', 'id'), step = 500, t0 = performance.now(), told = t0
  let m = marked()!
  for (let lo = m.next; lo <= end;) {
    let hi = lo + step
    let of: Of = (c) => and(ge(c, val(lo)), lt(c, val(hi)))
    spent.clear()
    let t = performance.now()
    let ready = prepared(of)
    let reading = performance.now() - t
    if (reading > 2000) say('slow read', Math.round(reading), slowest())
    readMs += reading
    let ms = await hold(() => {
      write(of, ready)
      mark({ ...m, next: hi })
    })
    lo = hi
    step = Math.round(
      Math.min(20_000, Math.max(50, step * Math.min(2, AIM / ms))),
    )
    if (performance.now() - told > 30_000) {
      told = performance.now()
      say(lo, 'of', end, 'step', step, count, locks())
    }
  }
  await sql.atomic(() => mark({ ...m, next: end + 1, filled: true }))
  fresh = false
  say('filled in', Math.round((performance.now() - t0) / 1000), 's', count)
}

// The newest change recorded of these entities.
let newest = (of: Of) =>
  num(
    d.query(select({
      cols: [as(fn('max', jc('id')), 'n')],
      from: table('journal_change', 'jc'),
      where: of(jc('entity')),
    }))[0]?.n,
  )

// Rebuild these entities' histories, a page a transaction. Answers how many
// were read again.
let rebuild = async (ids: number[]) => {
  let redone = 0
  // How much history each has, so one with thousands of changes is a page of
  // its own.
  let sizes = new Map(
    d.query(select({
      cols: [jc('entity'), as(fn('count', lit(1)), 'n')],
      from: table('journal_change', 'jc'),
      where: among(jc('entity'), array(ids)),
      group: [jc('entity')],
    })).map((r) => [num(r.entity), num(r.n)]),
  )
  let left = ids.map((id) => ({ id, n: sizes.get(id) ?? 1, tries: 0 }))
  let size = 100
  while (left.length) {
    let page = [left.shift()!], n = page[0].n
    while (left.length && page.length < 500 && n + left[0].n <= size) {
      n += left[0].n
      page.push(left.shift()!)
    }
    let of: Of = (c) => among(c, array(page.map((p) => p.id)))
    // Read before the lock is held. A change another process made since the
    // read is not in it, so the page is read again; one that keeps changing
    // is read inside the transaction.
    let inside = page.some((p) => p.tries >= 3)
    let seen = newest(of)
    let ready = inside ? undefined : prepared(of)
    let stale = false
    let ms = await hold(() => {
      if (!ready) return write(of, prepared(of))
      stale = newest(of) != seen
      if (!stale) write(of, ready)
    })
    if (stale) {
      redone += page.length
      left.push(...page.map((p) => ({ ...p, tries: p.tries + 1 })))
      continue
    }
    size = Math.round(
      Math.min(2000, Math.max(20, size * Math.min(2, AIM / ms))),
    )
  }
  return redone
}

// The entities whose live row and open version of some component differ: what
// a process keeping no versions wrote that the journal leaves out, such as the
// deletion of an entity that held only unrecorded components.
let drifted = async () => {
  let end = most('entity', 'id'), found = new Set<number>()
  let by = new Map<string, number>()
  for (let lo = 0; lo <= end; lo += 200_000) {
    let here = (c: Expr) => and(ge(c, val(lo)), lt(c, val(lo + 200_000)))
    for (let comp of comps) {
      let to = beside(comp), l = (c: string) => col(c, 'l')
      let v = (c: string) => col(c, 'v')
      let open = and(eq(v(BRANCH), lit(0)), eq(v(TO), lit(0)))
      let match = eq(v('entity'), l('entity'))
      let rows = [
        ...d.query(select({
          cols: [as(l('entity'), 'id')],
          from: table(comp, 'l'),
          joins: [left(table(to, 'v'), and(match, open))],
          where: and(
            here(l('entity')),
            not(and(
              eq(fn('coalesce', v('entity'), lit(0)), l('entity')),
              ...stored(vocab, comp).map((c) => op('is', l(c), v(c))),
            )),
          ),
        })),
        ...d.query(select({
          cols: [as(v('entity'), 'id')],
          from: table(to, 'v'),
          joins: [left(table(comp, 'l'), match)],
          where: and(here(v('entity')), open, isNull(l('entity'))),
        })),
      ]
      for (let r of rows) found.add(num(r.id))
      if (rows.length) by.set(comp, (by.get(comp) ?? 0) + rows.length)
    }
    await sleep(5)
  }
  say('drifted', found.size, Object.fromEntries(by))
  return [...found]
}

let follow = async () => {
  for (let round = 0; round < 20; round++) {
    let m = marked()!, upto = tip()
    if (!m.filled) throw new Error('fill has not finished')
    // Not `distinct`, which SQLite answers by walking the index on entity.
    let ids = [
      ...new Set(
        d.query(select({
          cols: [jc('entity')],
          from: table('journal_change', 'jc'),
          where: gt(jc('tx'), val(m.since)),
        })).map((r) => num(r.entity)),
      ),
    ]
    let redone = await rebuild(ids)
    await sql.atomic(() => mark({ ...m, since: upto }))
    say('followed', ids.length, 'entities to', upto, 'read again', redone)
    if (ids.length < 200) break
  }
  let apart = await drifted()
  if (apart.length) await rebuild(apart)
}

// ---- the check ----

// Live rows and open versions, side by side, in short reads; then what the
// journal says some entities held just after a transaction, against the
// versions of them.
let check = async (samples: number) => {
  let end = most('entity', 'id'), off = new Map<string, number[]>(), rows = 0
  for (let lo = 0; lo <= end; lo += 200_000) {
    for (let comp of comps) {
      let to = beside(comp), cols = stored(vocab, comp)
      let here = (t: string) =>
        and(ge(col('entity', t), val(lo)), lt(col('entity', t), val(lo + 2e5)))
      let open = and(eq(col(BRANCH, 'v'), lit(0)), eq(col(TO, 'v'), lit(0)))
      let tally = (from: string, extra: Expr) =>
        num(
          d.query(select({
            cols: [as(fn('count', lit(1)), 'n')],
            from: table(from, from == to ? 'v' : 'l'),
            where: extra,
          }))[0].n,
        )
      let l = tally(comp, here('l')), v = tally(to, and(here('v'), open))
      let match = l && v
        ? num(
          d.query(select({
            cols: [as(fn('count', lit(1)), 'n')],
            from: table(comp, 'l'),
            joins: [
              join(
                table(to, 'v'),
                and(eq(col('entity', 'v'), col('entity', 'l')), open),
              ),
            ],
            where: and(
              here('l'),
              ...cols.map((c) => op('is', col(c, 'l'), col(c, 'v'))),
            ),
          }))[0].n,
        )
        : 0
      rows += l
      if (l != v || l != match) {
        let was = off.get(comp) ?? [0, 0, 0]
        off.set(comp, [was[0] + l, was[1] + v, was[2] + match])
      }
    }
    await sleep(5)
  }
  say('live rows', rows, 'apart [live, open, equal]', Object.fromEntries(off))

  let top = most('journal_change', 'id'), agreed = 0, apart: unknown[] = []
  let around = 0, seen = 0
  let differs = new Map<string, { n: number; eg: unknown[] }>()
  while (seen < samples) {
    let [c] = d.query(select({
      cols: [col('entity'), col('tx'), col('component')],
      from: table('journal_change'),
      where: eq(col('id'), val(Math.ceil(Math.random() * top))),
      order: [col('id')],
      limit: lit(1),
    }))
    let comp = named.compLabel(String(c?.component))
    if (!c || !kept.has(comp) || num(c.tx) > begun!.began) continue
    seen++
    let id = num(c.entity), tx = num(c.tx)
    let life = lives((e) => eq(e, val(id)), new Map()).get(id)!
    let then = walk(life.changes.filter((x) => x.tx <= tx)).held.get(comp)
    let had = lend.of({ eids: [life.eid], comps: [comp] })
    let now = had.find((v) => (v.from ?? 0) <= tx && (!v.to || v.to > tx))
    let real = (x?: Comp) =>
      x &&
      Object.fromEntries(
        Object.entries(x).filter(([p, v]) =>
          v != null && words.prop(comp, p)?.computed === false
        ).map(([p, v]) => [
          p,
          typeof v == 'boolean'
            ? Number(v)
            : typeof v == 'string' && !SHA.test(v) &&
                isBody(words.prop(comp, p))
            ? sha256(v)
            : v,
        ]),
      )
    let a = real(then?.value), b = real(now?.value)
    if (!a == !b && same(a ?? {}, b ?? {})) agreed++
    else if (now && !now.to) {
      around++
      let props = [
        ...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]),
      ]
        .filter((p) => !same({ v: a?.[p] }, { v: b?.[p] }))
      let k = `${comp}{${a ? props.sort().join(',') : 'no journal version'}}`
      let was = differs.get(k) ?? { n: 0, eg: [] }
      was.n++
      if (was.eg.length < 2) {
        was.eg.push({
          eid: life.eid,
          tx,
          from: now.from,
          changes: life.changes.filter((x) => x.comp == comp).length,
          journal: a && Object.fromEntries(props.map((p) => [p, a[p]])),
          version: b && Object.fromEntries(props.map((p) => [p, b[p]])),
        })
      }
      differs.set(k, was)
    } else apart.push({ eid: life.eid, tx, comp, journal: a, version: b })
  }
  say('sampled', seen, { agreed, liveDiffers: around, apart: apart.length })
  for (let [k, v] of [...differs].sort((a, b) => b[1].n - a[1].n)) {
    console.log('differs', v.n, k, JSON.stringify(v.eg).slice(0, 900))
  }
  for (let x of apart.slice(0, 12)) {
    console.log(JSON.stringify(x).slice(0, 700))
  }
}

// The clock's grid is thousands of reads: made here, before any lock is held.
if (mode != 'check') clock(start)

if (mode == 'fill') {
  if (!begun.filled) await fill()
  await follow()
} else if (mode == 'follow') await follow()
else await check(Number(n ?? 400))
say(count, locks())
say('left out', [...skipped].sort((a, b) => b[1] - a[1]).slice(0, 40).join(' '))
d.close?.()
