// The weekly report uses the same saved meter points and account-hour tally as the page.
import { compose } from '@yaks/cli/host'
import { accountEid, limitRows, rateReadings } from '@yaks/model'
import { equal, ok, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { recompute } from './counting.ts'
import {
  histories,
  historyQuery,
  historySpan,
  observed,
  pointOf,
  spendIn,
} from './history.ts'
import { MeterHistory } from './history-view.ts'
import { report } from './tools.ts'

let { graph } = await compose({
  db: ':memory:',
  person: 'owner',
  plugins: [
    '@yaks/kernel',
    '@yaks/provenance',
    '@yaks/id',
    '@yaks/session',
    '@yaks/task',
    '@yaks/doc',
    '@yaks/edge',
    '@yaks/model',
    '@yaks/spend',
  ],
}, ['graph'])
let a = accountEid('/u/.claude'), b = accountEid('/u/.claude-work')
let day = '2026-12-20'
let time = (hm: string) => `${day}T${hm}:00.000Z`
let now = Date.parse(time('15:30'))
let read = (account: string, used: number, hm: string, window = 10080) => {
  let rows = limitRows(
    [{ provider: 'claude', account, used, window }],
    time(hm),
  )
  return [...rows, ...rateReadings(rows)]
}
let [provider] = read(a, 0, '12:00')
await graph.apply([
  provider,
  {
    entity: { eid: a },
    account: { home: '/u/.claude', provider: provider.entity.eid },
  },
  {
    entity: { eid: b },
    account: { home: '/u/.claude-work', provider: provider.entity.eid },
  },
  { entity: { eid: 's' }, session: { id: 's' } },
], { trusted: true })
for (
  let rows of [
    read(a, 65, '12:05'),
    read(a, 68, '12:55'),
    read(a, 75, '13:02', 300),
    read(a, 100, '14:05'),
    read(b, 10, '14:05'),
  ]
) {
  await graph.apply(rows, { trusted: true })
}
let request = (eid: string, account: string, hm: string, dollars?: number) =>
  graph.apply([{
    entity: { eid },
    entry: { session: 's' },
    ask: {},
    using: { provider: provider.entity.eid, account },
    usage: { input_tokens: 1000 },
    ...dollars != null ? { cost: { dollars, reported: true } } : {},
  }], { trusted: true, now: time(hm) })
await request('one', a, '12:59', 2)
await request('two', a, '13:00', 3)
await request('three', a, '14:10')
await request('four', b, '14:10', 7)
let tally = await recompute(graph, day)
let span = historySpan(now)
let history = histories(
  await graph.read(historyQuery(span.start, span.end)),
  await graph.read('.rate_limit .fields=rate_limit'),
  [tally],
  new Map([[a, '.claude'], [b, '.claude-work']]),
  span,
)

test('the weekly report pairs each account’s last point in an hour with only its own spend', async () => {
  let text = await report(graph, { history: true, now })
  let [personal, work] = text.split('\n.claude-work\n')
  ok(personal.includes(`${day} 12:00       68.0%  $2.00`))
  ok(personal.includes(`${day} 13:00           —  $3.00`))
  ok(personal.includes(`${day} 14:00      100.0%  Unpriced`))
  ok(work.includes(`${day} 14:00       10.0%  $7.00`))
})

test('the chart keeps gaps and the table says when no tally is available', () => {
  equal(history[0].hours.length, 168)
  equal(observed(history[0].hours).map((r) => [pointOf(r), spendIn(r)]), [
    ['100.0%', 'Unpriced'],
    ['—', '$3.00'],
    ['68.0%', '$2.00'],
  ])
  let html = renderToStaticMarkup(h(MeterHistory, { history }))
  equal(html.match(/<rect /g)?.length, 3)
  ok(html.includes('Hourly readings and spend') && html.includes('Unpriced'))
  let untallied = histories(
    [{
      entity: { eid: 'r' },
      rate_reading: { limit: 'l', at: time('14:05'), used: 0 },
    }],
    [{ entity: { eid: 'l' }, rate_limit: { account: a, window: 10080 } }],
    [],
    new Map(),
    span,
  )
  let [hour] = observed(untallied[0].hours)
  equal([pointOf(hour), spendIn(hour)], ['0%', '—'])
})
