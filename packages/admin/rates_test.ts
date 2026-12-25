// Budgets and fees answer only through what a host lends, so a store that
// composes them shows nobody else a space's, and one lent a directory reads
// and never sets.
import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import type { BudgetDirectory } from '@yaks/billing/budget-door'
import { type RateOptions, runs } from './rates.ts'

let code = (options: RateOptions, name: string, args: object) =>
  Promise.resolve(
    runs({}, options)[name](
      { entity: { eid: '$call' }, call: { args } },
      {} as Graph,
    ),
  ).then(() => 'answered', (e) => e.code)

test('each refuses whoever is lent nothing', async () => {
  for (let name of Object.keys(runs({}))) {
    equal([name, await code({}, name, { space: 'ada' })], [name, 'access'])
  }
})

test('a directory reads and never sets', async () => {
  let directory = {
    freeBudget: () => Promise.resolve(5),
    platform: () => Promise.resolve({ slug: 'yak', fee: 250 }),
    space: () => Promise.resolve({ slug: 'ada' }),
  } as unknown as BudgetDirectory
  for (
    let [name, args, said] of [
      ['admin_budget', { tier: 'free' }, 'answered'],
      ['admin_budget', { tier: 'free', dollars: '9' }, 'access'],
      ['admin_budget', { space: 'ada', dollars: '9' }, 'access'],
      ['admin_budget', { space: 'ada', compute: '9' }, 'access'],
      ['admin_fee', {}, 'answered'],
      ['admin_fee', { space: 'ada' }, 'answered'],
      ['admin_fee', { space: 'ada', bps: '9' }, 'access'],
    ] as const
  ) equal([args, await code({ directory }, name, args)], [args, said])
})
