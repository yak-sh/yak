#!/usr/bin/env -S deno run -A
// One-time (T-10156): remove what the box's journal recorded of the six
// components it no longer keeps, while the graph serves.
//
//   deno run -A bin/journal-prune.ts count <db>   how many remain
//   deno run -A bin/journal-prune.ts pilot|prune <db> <change> <tx> <UTC deadline>
// The change and transaction bounds come from the verified export.
//
// A window is at most 50 changes by id. Its values
// (`journal_field`) go before the changes they refer to, in one transaction,
// with the id it reached, so a stopped run resumes. The rows are read before
// the lock is taken, so the lock isn't held while the disk finds them. A
// window over 400 ms makes the next one smaller; one over 2 s stops the run
// after commit. The script rests at least as long as each write lock was held.
// `journal_tx` stays: versions name its ids.

import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  type Expr,
  fn,
  from,
  gt,
  isNull,
  join,
  le,
  lit,
  not,
  op,
  select,
  table,
  val,
} from '@yaks/sql'
import { meta, statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'

export let gone = ['entry', 'call', 'result', 'output', 'execution', 'attempt']

export let recorded = (d: Driver): Map<string, string> => {
  let words = new Map(
    d.query(select({
      cols: [col('recorded'), col('label')],
      from: table('journal_word'),
      where: and(among(col('label'), array(gone)), not(isNull(col('row')))),
    })).map((r) => [String(r.recorded), String(r.label)]),
  )
  if (gone.some((label) => ![...words.values()].includes(label))) {
    throw new Error('journal_word lacks a target component')
  }
  return words
}
let MARK = 'journal:prune'
let MOST = 50, LEAST = 1
let LONG = 400, SHORT = 150 // ms a window may hold the lock, and one that may grow

let STOP = 2000

let say = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
let num = (v: unknown) => Number(v ?? 0)
let sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
let secs = (ms: number) => (ms / 1000).toFixed(3) + ' s'

type Bound = { through?: number; tx?: number; pilot?: boolean; until?: number }

export let prune = async (
  mode: string,
  d: Driver,
  now = () => performance.now(),
  {
    through = Number.MAX_SAFE_INTEGER,
    tx = Number.MAX_SAFE_INTEGER,
    pilot = false,
    until = Infinity,
  }: Bound = {},
): Promise<number> => {
  let words = [...recorded(d).keys()]
  let within = (id: Expr, txn: Expr) =>
    and(le(id, val(through)), le(txn, val(tx)))!

  let jc = (c: string) => col(c, 'jc')
  let left = () =>
    Object.fromEntries(words.map((w) => [
      w,
      num(
        d.query(select({
          cols: [as(fn('count', lit('*')), 'n')],
          from: table('journal_change'),
          where: and(
            eq(col('component'), val(w)),
            within(col('id'), col('tx')),
          ),
        }))[0]?.n,
      ),
    ]))
  let sum = (all: Record<string, number>) =>
    Object.values(all).reduce((a, b) => a + b, 0)

  if (mode == 'count') {
    let all = left()
    say(sum(all), 'changes', JSON.stringify(all))
    return 0
  }

  // Read what a window will write: its values whole, and each change's place in
  // the index on its entity (`id + 0` keeps SQLite from going by id instead).
  let warm = (mine: Expr) => {
    d.query(select({
      cols: [
        as(fn('count', lit('*')), 'n'),
        as(fn('sum', fn('length', col('value', 'jf'))), 'b'),
      ],
      from: table('journal_change', 'jc'),
      joins: [
        join(table('journal_field', 'jf'), eq(col('change', 'jf'), jc('id'))),
      ],
      where: mine,
    }))
    d.query(select({
      cols: [as(fn('count', lit('*')), 'n')],
      from: table('journal_change', 'jc'),
      joins: [join(
        table('journal_change', 'je'),
        and(
          eq(col('entity', 'je'), jc('entity')),
          eq(col('component', 'je'), jc('component')),
          eq(op('+', col('id', 'je'), lit(0)), jc('id')),
        ),
      )],
      where: mine,
    }))
  }

  let first = () =>
    Math.min(...words.map((word) =>
      num(
        d.query(select({
          cols: [col('id')],
          from: table('journal_change', undefined, 'journal_change_comp'),
          where: and(
            eq(col('component'), val(word)),
            within(col('id'), col('tx')),
          ),
          order: [col('id')],
          limit: val(1),
        }))[0]?.id ?? Infinity,
      )
    ))
  let any = () => Number.isFinite(first())

  let sql = statements(d)
  let marks = meta(d)
  let at = num(marks.get(MARK))
  let size = pilot ? 1 : MOST, values = 0, changes = 0, n = 0
  let holds: number[] = []
  let stopped = false
  let locked = async (write: () => void) => {
    let start = 0
    let done = sql.atomic(() => {
      start = now()
      if (Date.now() >= until) {
        throw new Error('operating window ended before lock acquisition')
      }
      write()
    })
    if (done instanceof Promise) await done
    let held = now() - start
    holds.push(held)
    return held
  }
  let began = performance.now()
  if (at && marks.get('journal:prune:bound') != `${through}:${tx}`) {
    throw new Error('prune marker belongs to a different export boundary')
  }
  if (at > through) {
    throw new Error('prune marker is beyond the export boundary')
  }
  if (pilot && at) throw new Error('pilot requires a fresh marker')
  say('from change', at, 'through', through, 'tx', tx)
  let next = first()
  if (Number.isFinite(next)) {
    if (pilot) at = next - 1
    for (;;) {
      if (Date.now() >= until) {
        say('stopped: operating window ended; resume from committed marker')
        stopped = true
        break
      }
      let hi = d.query(select({
        cols: [as(fn('max', col('id')), 'hi')],
        from: from(
          select({
            cols: [col('id')],
            from: table('journal_change'),
            where: and(gt(col('id'), val(at)), within(col('id'), col('tx'))),
            order: [col('id')],
            limit: val(size),
          }),
          'w',
        ),
      }))[0]?.hi
      if (hi == null) break
      let mine = and(
        gt(jc('id'), val(at)),
        le(jc('id'), val(num(hi))),
        within(jc('id'), jc('tx')),
        among(jc('component'), array(words)),
      )!
      let ids = d.query(select({
        cols: [jc('id')],
        from: table('journal_change', 'jc'),
        where: mine,
      })).map((r) => num(r.id))
      let held = 0
      if (ids.length) {
        warm(mine)
        if (Date.now() >= until) {
          say('stopped: operating window ended; resume from committed marker')
          stopped = true
          break
        }
        held = await locked(() => {
          d.query({
            t: 'delete',
            from: 'journal_field',
            where: among(col('change'), array(ids)),
          })
          let erased = () =>
            num(d.query(select({ cols: [as(fn('changes'), 'n')] }))[0]?.n)
          let fields = erased()
          d.query({
            t: 'delete',
            from: 'journal_change',
            where: among(col('id'), array(ids)),
          })
          if (erased() != ids.length) {
            throw new Error('the selected change window moved')
          }
          values += fields
          if (marks.get('journal:prune:bound') == null) {
            marks.set('journal:prune:bound', `${through}:${tx}`)
          }
          marks.set(MARK, String(hi))
        })
        changes += ids.length
      }
      at = num(hi)
      if (held > STOP) {
        say(
          `stopped: write lock held ${
            secs(held)
          } (limit 2 s); resume from change ${at}`,
        )
        stopped = true
        break
      }
      if (pilot && ids.length) {
        say('pilot complete: resume from committed marker', at)
        break
      }
      if (held > LONG) {
        say('held', secs(held), 'for', ids.length, 'changes to', at)
        size = Math.max(LEAST, size >> 1)
      } else if (!pilot && held < SHORT) {
        size = Math.min(MOST, Math.ceil(size * 1.25))
      }
      if (++n % 2000 == 0) {
        say('at', at, changes, 'changes', values, 'values', size)
      }
      if (ids.length) {
        await sleep(Math.max(1, held))
      }
    }
  }
  if (!stopped && !pilot && Date.now() >= until) stopped = true
  if (!stopped && !pilot && marks.get(MARK) != null) {
    if (any()) throw new Error('target rows remain behind the committed marker')
    let held = await locked(() => {
      d.query({
        t: 'delete',
        from: 'server_meta',
        where: among(col('k'), array([MARK, 'journal:prune:bound'])),
      })
    })
    if (held > STOP) {
      say(
        `stopped: marker cleanup held the write lock ${
          secs(held)
        } (limit 2 s); prune already complete`,
      )
      stopped = true
    }
  }
  holds.sort((a, b) => a - b)
  let part = (p: number) => secs(holds[Math.floor((holds.length - 1) * p)] ?? 0)
  say(
    `removed ${changes} changes, ${values} values in ${holds.length} write transactions,`,
    secs(performance.now() - began),
  )
  say(`lock held: half ${part(.5)}, 99% ${part(.99)}, longest ${part(1)}`)
  if (!stopped && !pilot) say(sum(left()), 'left')
  return stopped ? 1 : 0
}

if (import.meta.main) {
  let [mode, path, last, txn, deadline, ...rest] = Deno.args
  let through = Number(last), tx = Number(txn), until = Date.parse(deadline)
  if (
    !path || rest.length || !['count', 'prune', 'pilot'].includes(mode) ||
    (last != null && (!Number.isSafeInteger(through) || through < 1)) ||
    (txn != null && (!Number.isSafeInteger(tx) || tx < 1)) ||
    (deadline != null && !Number.isFinite(until)) ||
    (mode != 'count' && (!last || !txn || !deadline || until <= Date.now()))
  ) {
    throw new Error(
      'usage: journal-prune.ts count <db> [through tx] | pilot|prune <db> <through> <tx> <UTC deadline>',
    )
  }
  let d = open(path, { readOnly: mode == 'count' })
  try {
    Deno.exitCode = await prune(mode, d, undefined, {
      through: last == null ? undefined : through,
      tx: txn == null ? undefined : tx,
      until: deadline == null ? undefined : until,
      pilot: mode == 'pilot',
    })
  } finally {
    d.close()
  }
}
