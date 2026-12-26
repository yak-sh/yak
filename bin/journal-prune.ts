#!/usr/bin/env -S deno run -A
// One-time (T-10156): remove what the box's journal recorded of the six
// components it no longer keeps, while the graph serves.
//
//   deno run -A bin/journal-prune.ts count <db>   how many remain
//   deno run -A bin/journal-prune.ts prune <db>   remove them, in windows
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

let GONE = ['entry', 'call', 'result', 'output', 'execution', 'attempt']
let MARK = 'journal:prune'
let MOST = 50, LEAST = 1
let LONG = 400, SHORT = 150 // ms a window may hold the lock, and one that may grow

let STOP = 2000

let say = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
let num = (v: unknown) => Number(v ?? 0)
let sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
let secs = (ms: number) => (ms / 1000).toFixed(3) + ' s'

export let prune = async (
  mode: string,
  d: Driver,
  now = () => performance.now(),
): Promise<number> => {
  // Every name a change may record one of them by: its identity or its label.
  let words = d.query(select({
    cols: [col('recorded')],
    from: table('journal_word'),
    where: and(among(col('label'), array(GONE)), not(isNull(col('row')))),
  })).map((r) => String(r.recorded))
  if (words.length < GONE.length) throw new Error('journal_word lacks a name')

  let jc = (c: string) => col(c, 'jc')
  let left = () =>
    Object.fromEntries(words.map((w) => [
      w,
      num(
        d.query(select({
          cols: [as(fn('count', lit('*')), 'n')],
          from: table('journal_change'),
          where: eq(col('component'), val(w)),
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
    let [r] = d.query(select({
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
    return num(r?.n)
  }

  let any = () =>
    words.some((word) =>
      d.query(select({
        cols: [col('id')],
        from: table('journal_change'),
        where: eq(col('component'), val(word)),
        limit: val(1),
      })).length > 0
    )

  let sql = statements(d)
  let marks = meta(d)
  let at = num(marks.get(MARK))
  let size = MOST, values = 0, changes = 0, n = 0
  let holds: number[] = []
  let stopped = false
  let locked = async (write: () => void) => {
    let start = 0
    let done = sql.atomic(() => {
      start = now()
      write()
    })
    if (done instanceof Promise) await done
    let held = now() - start
    holds.push(held)
    return held
  }
  let began = performance.now()
  say('from change', at)
  if (any()) {
    for (;;) {
      let hi = d.query(select({
        cols: [as(fn('max', col('id')), 'hi')],
        from: from(
          select({
            cols: [col('id')],
            from: table('journal_change'),
            where: gt(col('id'), val(at)),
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
        among(jc('component'), array(words)),
      )!
      let ids = d.query(select({
        cols: [jc('id')],
        from: table('journal_change', 'jc'),
        where: mine,
      })).map((r) => num(r.id))
      let held = 0
      if (ids.length) {
        values += warm(mine)
        held = await locked(() => {
          d.query({
            t: 'delete',
            from: 'journal_field',
            where: among(col('change'), array(ids)),
          })
          d.query({
            t: 'delete',
            from: 'journal_change',
            where: among(col('id'), array(ids)),
          })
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
      if (held > LONG) {
        say('held', secs(held), 'for', ids.length, 'changes to', at)
        size = Math.max(LEAST, size >> 1)
      } else if (held < SHORT) size = Math.min(MOST, Math.ceil(size * 1.25))
      if (++n % 2000 == 0) {
        say('at', at, changes, 'changes', values, 'values', size)
      }
      if (ids.length) {
        await sleep(Math.max(1, held))
      }
    }
  }
  if (!stopped && marks.get(MARK) != null) {
    let held = await locked(() => {
      d.query({
        t: 'delete',
        from: 'server_meta',
        where: eq(col('k'), val(MARK)),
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
  if (!stopped) say(sum(left()), 'left')
  return stopped ? 1 : 0
}

if (import.meta.main) {
  let [mode, path] = Deno.args
  if (!path || !['count', 'prune'].includes(mode)) {
    throw new Error('usage: journal-prune.ts count|prune <db>')
  }
  let d = open(path, { readOnly: mode == 'count' })
  try {
    Deno.exitCode = await prune(mode, d)
  } finally {
    d.close()
  }
}
