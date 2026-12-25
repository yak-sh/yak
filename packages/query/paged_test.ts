import { equal, test } from '@yaks/testing'
import { everyPage } from './paged.ts'

type Row = { entity: { eid: string }; $page?: unknown }
let row = (eid: string): Row => ({ entity: { eid } })
let said = ($page?: unknown): Row => ({ ...row('$said'), $page })

// A store of `all` that sends at most `fit` rows of a query at once.
let store = (all: string[], fit: number) => {
  let sent: string[] = []
  let read = (q: string) => {
    sent.push(q)
    let n = Number(/\.limit=(\d+)/.exec(q)?.[1] ?? Infinity)
    let from = all.indexOf(/\.after=(\w+)/.exec(q)?.[1] ?? '') + 1
    let rows = all.slice(from, from + Math.min(n, fit)).map(row)
    let more = rows.length == fit && n > fit
    return Promise.resolve(
      more
        ? [
          ...rows,
          said({
            after: rows.at(-1)!.entity.eid,
            ...n < Infinity ? { left: n - rows.length } : {},
          }),
        ]
        : rows,
    )
  }
  return { read, sent }
}
let eids = (rows: Row[]) => rows.map((r) => r.entity.eid).join('')

test('a cut answer is read on to its last match, its limit or neither', async () => {
  let all = [...'abcdefg']
  for (
    let [q, want] of [
      ['.app', 'abcdefg'],
      ['.app .limit=10', 'abcdefg'],
      ['.app .limit=5', 'abcde'],
      ['.app .limit=4', 'abcd'],
      ['.app&.after=b&.in=yak/platform', 'cdefg'],
      ['.app .limit=2', 'ab'],
    ]
  ) equal(eids(await everyPage(store(all, 2).read, q)), want)
  let { read, sent } = store(all, 3)
  await everyPage(read, '.app|.doc .after=a .in=yak/platform')
  equal(sent[1], '.app|.doc&.in=yak/platform&.limit=3&.after=d')
})

test('an answer of ids alone, or a cut walk, still says so', async () => {
  let ids = said({ after: 'c', ids: true })
  let pages = [[row('a'), row('b'), said({ after: 'b' })], [row('c'), ids]]
  equal(await everyPage(() => Promise.resolve(pages.shift()!), '.app'), [
    ...['a', 'b', 'c'].map(row),
    ids,
  ])
  let walk = said()
  pages = [[row('a'), walk, said({ after: 'a' })], [walk]]
  equal(
    eids(await everyPage(() => Promise.resolve(pages.shift()!), '.app')),
    'a$said',
  )
})

test('a limit the store set itself is not read past', async () => {
  let pages = [[row('a'), said({ after: 'a', left: 1 })], [row('b')]]
  equal(
    eids(await everyPage(() => Promise.resolve(pages.shift()!), 'soup')),
    'ab',
  )
})
