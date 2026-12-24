// The operator hears once of a week about to reset unused.
import { compose } from '@yaks/cli/host'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid } from '@yaks/model'
import { READY } from '@yaks/spawn/fill'
import { equal, test } from '@yaks/testing'
import { flagUnused } from './unused.ts'

const NOW = Date.parse('2026-11-14T00:00:00Z')

test('a week about to reset unused knocks the operator once', async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/doc',
      '@yaks/notify',
      '@yaks/task',
      '@yaks/project',
      '@yaks/persona',
      '@yaks/session',
      '@yaks/model',
    ],
  }, ['graph'])
  let claude = identityEid('provider', ['claude'])
  let account = (home: string, resets: string) => [{
    entity: { eid: accountEid(home) },
    account: { home, provider: claude, offered: true },
  }, {
    entity: { eid: '$' + home.slice(4) },
    rate_limit: {
      provider: claude,
      account: accountEid(home),
      window: 10080,
      used: 20,
      resets,
      at: '2026-11-13T23:59:00Z',
    },
  }]
  await graph.apply([
    { entity: { eid: 'project' }, project: {} },
    { entity: { eid: 'operator' }, session: { operator: true } },
    {
      entity: { eid: 'project' },
      operating: { session: 'operator', until: '2099-01-01T00:00:00Z' },
    },
    { entity: { eid: claude }, provider: { name: 'claude' } },
    ...account('/u/.soon', '2026-11-14T05:00:00Z'),
    ...account('/u/.later', '2026-11-18T00:00:00Z'),
    {
      entity: { eid: READY },
      board: { query: '.task.status=open' },
      filed: { project: 'project' },
    },
  ], { trusted: true, now: '2026-11-13T00:00:00Z' })
  await flagUnused(graph, NOW)
  await flagUnused(graph, NOW + 600_000)
  let knocks = await graph.read('.knock ?doc')
  equal(knocks.map((b) => (b.knock as Comp).about), [accountEid('/u/.soon')])
  equal(
    String((knocks[0].doc as Comp).body).split('.  ')[0].startsWith(
      '.soon: 80% of the week unused, 5h to reset.',
    ),
    true,
  )
})
