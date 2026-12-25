// Where no duty stands, a request owes its day a tally, made by an effect.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { tallyMarked, WAIT } from './effects.ts'
import { dayEid } from './window.ts'

let box = async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/doc',
      '@yaks/task',
      '@yaks/session',
      '@yaks/model',
      { use: '@yaks/spend', with: { pooled: true } },
    ],
  }, ['graph'])
  await graph.apply([{ entity: { eid: 's' }, session: { id: 's' } }])
  let ask = (eid: string, now: string) =>
    graph.apply([{ entity: { eid }, entry: { session: 's' }, ask: {} }], {
      now,
      trusted: true,
    })
  let answer = (eid: string, now: string) =>
    graph.apply([{
      entity: { eid },
      usage: { input_tokens: 1000, output_tokens: 10 },
    }], { now, trusted: true })
  let requests = async (day: string) =>
    ((await graph.get([dayEid(day)], ['spend']))[0]?.spend as
      | { requests?: number }
      | undefined)?.requests
  let marks = async () =>
    (await graph.read('.untallied .fields=untallied.day')).map((b) =>
      (b.untallied as { day: string }).day
    ).sort()
  let runs = async () => (await graph.read('.effect.handler=tally_days')).length
  return { graph, ask, answer, requests, marks, runs }
}

let late = await box()
test('usage written after its ask owes the day one tally, made an hour on', async () => {
  let { graph, ask, answer, requests, marks, runs } = late
  await ask('a', '2026-10-20T09:00:00.000Z')
  equal([await marks(), await runs()], [[], 0])
  await answer('a', '2026-10-20T09:01:00.000Z')
  await ask('b', '2026-10-20T09:02:00.000Z')
  await answer('b', '2026-10-20T09:03:00.000Z')
  equal([await marks(), await runs()], [['2026-10-20'], 1])
  let first = Date.parse('2026-10-20T09:01:00Z')
  let eid = dayEid('2026-10-20')
  equal(await tallyMarked(graph, eid, first), WAIT)
  equal(await requests('2026-10-20'), undefined)
  equal(await tallyMarked(graph, eid, first + WAIT), undefined)
  equal([await requests('2026-10-20'), await marks()], [2, []])
})

let old = await box()
test('days from before the store tallied are filled in, a day a run', async () => {
  let { graph, ask, answer, requests, marks } = old
  for (let day of ['2026-08-01', '2026-10-12', '2026-10-15', '2026-10-20']) {
    await ask(day, `${day}T09:00:00.000Z`)
    await answer(day, `${day}T09:00:01.000Z`)
  }
  // As a store holds them that began to tally on the last day.
  let before = (await graph.read('.untallied .fields=untallied.day'))
    .filter((b) => (b.untallied as { day: string }).day != '2026-10-20')
  await graph.apply(
    before.map(({ entity }) => ({ entity, untallied: null })),
    { trusted: true },
  )
  let now = Date.parse('2026-10-20T12:00:00Z')
  for (let day of ['2026-10-20', '2026-10-15', '2026-10-12']) {
    equal(await marks(), [day])
    await tallyMarked(graph, dayEid(day), now)
  }
  equal(
    await Promise.all(
      ['2026-10-20', '2026-10-15', '2026-10-12', '2026-08-01'].map(requests),
    ),
    [1, 1, 1, undefined],
  )
  equal(await marks(), [])
})

let busy = await box()
test('a request written while its day is counted owes the day another run', async () => {
  let { graph, ask, answer, marks, runs } = busy
  await ask('a', '2026-10-20T09:00:00.000Z')
  await answer('a', '2026-10-20T09:01:00.000Z')
  // As the run leaves the mark when its count begins.
  let entity = { eid: dayEid('2026-10-20') }
  await graph.apply([{ entity, untallied: { at: null } }], { trusted: true })
  equal(await runs(), 1)
  await ask('b', '2026-10-20T10:30:00.000Z')
  await answer('b', '2026-10-20T10:31:00.000Z')
  equal([await marks(), await runs()], [['2026-10-20'], 2])
})
