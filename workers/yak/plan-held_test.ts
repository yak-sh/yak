// A plan held with no subscription, given for a period (D-517): it gives its
// tier through the period and the free plan after, read against the clock.
import { equal, ok, test } from '@yaks/testing'
import { connector, fresh, seed } from './probe.ts'
import { stamp } from './directory.ts'
import type { Env } from './env.ts'

let env!: Env
let k = await fresh({}, (e) => env = e)
let them = await seed(k, [{ slug: 'held-site', apps: ['site'] }])
let eid = them.eids['held-site']
let agent = connector(k, them.cookie)
let DAY = 86_400_000
let held = (until: number) =>
  stamp(env, {
    entities: [{
      entity: { eid },
      plan: {
        tier: 'pro',
        per: 'year',
        from: new Date(Date.now() - 30 * DAY).toISOString(),
        until: new Date(until).toISOString(),
        method: 'invoice',
      },
    }],
  })
let attach = (hostname: string) =>
  agent.tool('domain_attach', { space: 'held-site', app: 'site', hostname })
    .catch((e) => String(e?.message ?? e))

test('a plan with no subscription holds its tier through its period and is free after it', async () => {
  try {
    await held(Date.now() + 335 * DAY)
    equal((await k.dir.at(eid))!.tier, 'pro')
    ok((await attach('held.example.com')).includes('held.example.com'))

    await held(Date.now() - DAY)
    let after = (await k.dir.at(eid))!
    equal([after.tier, after.plan!.tier], ['free', 'pro'])
    ok(!(await attach('late.example.com')).includes('is attached'))
  } finally {
    await k.stop()
  }
})
