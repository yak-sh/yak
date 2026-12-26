import { mint } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import { equal, test, throws } from '@yaks/testing'
import { type Ledger, QUOTED, reserved } from './model-spend.ts'

// A directory of one free space, which refuses a hold past its allowance.
let directory = (allowance: number) => {
  let space = {
    eid: mint(),
    tier: 'free',
    slug: 'free',
    starter: 0,
  } as unknown as Space
  let d = { allowance, reads: 0, held: 0 }
  let ledger: Ledger = {
    source: d,
    query: () => Promise.resolve([{ entity: { eid: space.eid }, space: {} }]),
    withBudget: (s) => {
      d.reads++
      return Promise.resolve({ ...s, freeMonthly: d.allowance })
    },
    current: () => space,
    unpaid: () => {},
    write: ({ entities }) => {
      let dollars = entities.reduce(
        (sum, b) => sum + Number((b.spend as { models?: number })?.models ?? 0),
        0,
      )
      if (d.held + dollars > d.allowance) {
        return Promise.reject(
          Object.assign(new Error('Past the budget'), {
            name: 'Refused',
            comp: 'spend',
          }),
        )
      }
      d.held += dollars
      return Promise.resolve([])
    },
  }
  let hold = (dollars: number, at: number) =>
    reserved(
      ledger,
      space,
      (left) => dollars <= left ? { dollars } : null,
      mint(),
      { now: new Date(Date.UTC(2027, 0, 5) + at) },
    )
  return { d, hold }
}

let steady = directory(10)
test('holds within a minute read the free allowance once', async () => {
  await steady.hold(1, 0)
  await steady.hold(1, QUOTED - 1)
  equal(steady.d.reads, 1)
  await steady.hold(1, QUOTED)
  equal(steady.d.reads, 2)
})

let lowered = directory(10)
test('a lowered allowance refuses a hold quoted on the old one', async () => {
  await lowered.hold(1, 0)
  lowered.d.allowance = 2
  await throws(() => lowered.hold(5, 1))
  equal(lowered.d.held, 1)
})

let raised = directory(2)
test('a raised allowance admits a hold the old one could not', async () => {
  await raised.hold(1, 0)
  raised.d.allowance = 10
  await raised.hold(5, 1)
  equal(raised.d.held, 6)
})
