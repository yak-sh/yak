import { compose } from '@yaks/cli/host'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid, limitRows, rateReadings } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import { reconcileResets } from './resets.ts'

let home = '/u/.claude', account = accountEid(home)
let claude = identityEid('provider', ['claude'])
let expires = '2026-12-25T07:59:00.000Z'
let before = '2026-12-22T12:00:00.000Z'
let after = '2026-12-22T13:00:00.000Z'
let end = '2026-12-24T05:00:00.000Z'
let fixture = async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/doc',
      '@yaks/notify',
      '@yaks/project',
      '@yaks/persona',
      '@yaks/session',
      '@yaks/model',
    ],
  }, ['graph'])
  await graph.apply([
    { entity: { eid: 'project' }, project: {} },
    { entity: { eid: 'operator' }, session: { operator: true } },
    {
      entity: { eid: 'project' },
      operating: { session: 'operator', until: '2099-01-01T00:00:00Z' },
    },
    { entity: { eid: claude }, provider: { name: 'claude' } },
    { entity: { eid: account }, account: { home, provider: claude } },
    {
      entity: { eid: 'reset' },
      plan_reset: { account, expires, notify: 'project' },
    },
    {
      entity: { eid: 'backup' },
      plan_reset: { account, expires: '2026-12-25T08:00:00Z' },
    },
  ], { trusted: true, now: '2026-12-22T11:00:00Z' })
  let meter = async (at: string, used: number, resets: string) => {
    let rows = limitRows([{
      provider: 'claude',
      account,
      window: 10080,
      used,
      resets,
    }], at)
    await graph.apply([
      ...rows.filter((b) => b.rate_limit),
      ...rateReadings(rows),
    ], { trusted: true })
    await reconcileResets(graph, Date.parse(at))
  }
  let knocks = async () =>
    (await graph.read('.knock .fields=knock')).map((b) => b.knock)
  let usedAt = async (eid = 'reset') =>
    ((await graph.get([eid], ['plan_reset']))[0].plan_reset as Comp).used_at
  return { meter, knocks, usedAt }
}
let manual = await fixture()
let natural = await fixture()
let kept = await fixture()

test('the operator is knocked once and an early weekly reset spends just one held reset', async () => {
  await manual.meter(before, 94, end)
  await manual.meter(before, 95, end)
  equal(await manual.knocks(), [{ target: 'operator', about: 'reset' }])
  await manual.meter(after, 1, '2026-12-29T13:00:00Z')
  equal(await manual.usedAt(), after)
  await manual.meter('2026-12-22T13:10:00Z', 2, '2026-12-29T13:00:00Z')
  equal(await manual.usedAt('backup'), undefined)
})

test('natural weekly rollover does not spend a held reset', async () => {
  await natural.meter(before, 89, end)
  equal(await natural.knocks(), [])
  await natural.meter('2026-12-24T05:01:00Z', 1, '2026-12-31T05:00:00Z')
  equal(await natural.usedAt(), undefined)
})

test('a press that keeps the window’s end spends a held reset, a correction does not', async () => {
  await kept.meter(before, 97, end)
  await kept.meter('2026-12-22T12:30:00Z', 90, end)
  equal(await kept.usedAt(), undefined)
  await kept.meter(after, 0, end)
  equal(await kept.usedAt(), after)
  await kept.meter('2026-12-22T13:10:00Z', 1, end)
  equal(await kept.usedAt('backup'), undefined)
})
