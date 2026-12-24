// The meter's plugin: a space's spends added to its month in the
// write's own transaction, and the platform's hourly meter and each held
// number's month asked of the host (./lent.ts `job`).
import { after, each } from '@yaks/fp'
import { type Bound, type Eid, hook, type Plugin, type Tx } from '@yaks/graph'
import { type ByDay, kept } from '@yaks/ui/chart'
import { derivedEid } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import { line } from '@yaks/query'
import {
  FREE_BUDGET_QUERY,
  freeBudgetOf,
  heldAfter,
  split,
  unmeasuredOf,
  unmeasuredRows,
} from './budget.ts'
import type { Options } from '@yaks/platform/lent'
import {
  added,
  meteredOf,
  type MeteredRow,
  meterOf,
  monthOf,
  overdrawn,
  spendDollars,
  trended,
  used,
  usesFreeBudget,
  type WorkSpend,
} from './meter.ts'
import { paid, planTier } from '@yaks/platform/plans'
import { dollars } from '@yaks/text/money'
import { unaffordable } from './standing.ts'

let props = (c: unknown): Record<string, unknown> =>
  c && typeof c == 'object' ? Object.fromEntries(Object.entries(c)) : {}

// A hold can be released: it is read in the refund's transaction so it is not
// refunded as usage.
let refundable = (tx: Tx, eid: string, month: string) =>
  after(tx.get([eid], ['meter']), ([row]) => {
    let meter = row && meterOf(row as unknown as MeteredRow)
    if (!meter || meter.month != month) return 0
    return after(
      tx.read(
        unmeasuredRows(month, 'space', line`=${eid}`),
        {},
        ['model_reservation', 'model_estimate'],
      ),
      (rows) => split(used(meter, 'models'), unmeasuredOf(rows)).spent,
    )
  })

let refunds = hook(
  ['spend'],
  (bundles, tx) =>
    each(bundles, bundles, (same, { entity: { eid }, spend }) => {
      let { month, refunded } = props(spend)
      if (typeof refunded != 'number' || refunded <= 0) return same
      return after(refundable(tx, eid, String(month)), (available) => {
        if (refunded > available + 1e-9) {
          throw new Refused(
            `Only ${
              dollars(available)
            } of settled usage is available to refund this month.`,
            { eid, comp: 'spend', prop: 'refunded' },
          )
        }
        return same
      })
    }),
)

// A spend added to its month, refused first where it is held and does not
// fit what is left (./standing.ts `unaffordable`). A space whose owner set a
// cap on use past its plan draws what the month spends past its budget, less
// what its running calls hold (./meter.ts `overdrawn`).
let spending = (row: Bound) => {
  let space = row.space
    ? meteredOf(row as unknown as MeteredRow, Date.parse(row.Now.at))
    : null
  if (
    !space || !usesFreeBudget(space) || !props(row.spend).held && !row.overage
  ) {
    return spend(row, space)
  }
  let read = row.FreeBudget as () => number | null | Promise<number | null>
  return after(read(), (freeMonthly) => spend(row, { ...space, freeMonthly }))
}

type Holding = (space: string, month: string) => number | Promise<number>

let spend = (row: Bound, space: ReturnType<typeof meteredOf> | null) =>
  row.overage && space
    ? after(
      (row.Held as Holding)(
        (row.entity as { eid: string }).eid,
        monthOf(new Date(row.Now.at)),
      ),
      (held) => spent(row, space, held),
    )
    : spent(row, space, 0)

let spent = (
  row: Bound,
  space: ReturnType<typeof meteredOf> | null,
  holding: number,
) => {
  let { meter, trend, spend, Now } = row
  let said = props(spend)
  let now = new Date(Now.at)
  let r = row as unknown as MeteredRow
  if (said.held) {
    if (!space) throw new Refused('The paying space is missing')
    let what: 'models' | 'realtime' | 'texts' =
      (['realtime', 'texts'] as const).find((k) => said[k]) ?? 'models'
    let no = unaffordable(
      space,
      what,
      Number(said[what] ?? 0),
      now,
      !!said.visitors,
    )
    if (no) {
      throw new Refused(no, {
        eid: (row.entity as { eid?: string } | undefined)?.eid,
        comp: 'spend',
        prop: what,
      })
    }
  }
  let { held: _, at, ...costs } = said
  let next = added(props(meter), costs)
  let drew = row.overage && space && overdrawn(space, next, now, holding)
  return {
    meter: drew ? { ...next, overage: drew.drawn } : next,
    // A space paying for its plan covers its dollars; every other's are the
    // platform's to give (a comp, the free plan, a starter, a newcomer's).
    trend: trended(
      props(trend),
      costs,
      Date.parse(Now.at),
      paid(space && planTier(r.plan, Date.parse(Now.at))),
      at ? Date.parse(String(at)) : undefined,
    ),
    // Only what it spent: the cap is its owner's, and `billed` the sweep's.
    ...drew ? { overage: { spent: drew.overage.spent } } : {},
    spend: null,
  }
}

export let workEid = (space: string, person: string): Eid =>
  derivedEid(JSON.stringify(['work_spend', space, person]))

export let workRow = (
  space: string,
  person: string,
  days: ByDay,
): { entity: { eid: Eid }; work_spend: WorkSpend } => ({
  entity: { eid: workEid(space, person) },
  work_spend: {
    space,
    person,
    days,
    last: Object.keys(days).sort().at(-1) ?? '',
  },
})

// The meter rules consume spend in this same transaction. Attribute the
// dollars to the caller who started the work, even across spaces.
let attributed = (now: () => number) =>
  hook(['spend'], (bundles, tx) => {
    let time = now()
    return each(bundles, bundles, (out, { entity: { eid }, spend }) => {
      let said = props(spend)
      let person = said.person
      let dollars = spendDollars(said)
      if (typeof person != 'string' || !dollars) return out
      return after(tx.get([workEid(eid, person)], ['work_spend']), ([row]) => {
        let before = props(row?.work_spend).days as ByDay | undefined
        let at = said.at ? Date.parse(String(said.at)) : time
        let days = kept(before, dollars, time, undefined, at)
        return Object.keys(days).length
          ? [...out, workRow(eid, person, days)]
          : out
      })
    })
  })

export let plugins = (_host: unknown, { store }: Options): Plugin[] => [{
  name: '@yaks/billing/meter',
  admission: () => true,
  resources: {
    FreeBudget: ({ tx }) => {
      let reading: number | null | Promise<number | null> | undefined
      return () =>
        reading === undefined
          ? reading = after(
            tx.read(FREE_BUDGET_QUERY),
            ([row]) => freeBudgetOf(row),
          )
          : reading
    },
    // What a space's calls still running hold, once this write is made.
    Held: ({ tx, bundles }) => (space: string, month: string) =>
      after(
        tx!.read(
          line`.model_reservation.space=${space}&.model_reservation.month=${month}`,
          {},
          ['model_reservation'],
        ),
        (rows) => heldAfter(rows, bundles, space, month),
      ),
  },
  hooks: {
    precondition: hook(
      ['spend'],
      (bundles, tx) =>
        after(
          refunds(bundles, tx),
          (rows) => attributed(store.now ?? Date.now)(rows, tx),
        ),
    ),
  },
  rules: [{
    // The hourly meter, fired by its wake row: the platform's job `meter`
    // (@yaks/platform/lent `job`).
    name: 'meter',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=meter, #Now',
    run: (row) => store.job?.('meter', row),
  }, {
    name: 'phone-release',
    phase: 'effect',
    match: '.wake, *fired, .phone_release, #Now',
    run: (row) => store.job?.('phone_release', row),
  }, {
    // A held number's month, spent from its space's budget: the platform's
    // job `lines`.
    name: 'lines',
    phase: 'effect',
    match: '.wake, *fired, .phone_line, #Now',
    run: (row) => store.job?.('lines', row),
  }, {
    // A spend, added to the month's meter inside the write's own transaction
    // and taken off again (./directory-vocab.ts `spend`): the sum is the
    // directory's, never a caller's, so two spends at once both count. A held
    // one is checked against what is left of the month in that same
    // transaction, so holds made at once never spend past the budget
    // together, and none waits on another (workers/yak model-spend.ts
    // `reserved`).
    name: 'spend',
    phase: 'rules',
    // The space's plan and budget are read from its view, never named in the
    // match: a `+` there would give a space that has none an empty one. A
    // space with a cap on use past its plan is the rule below's, which
    // writes it too.
    match: '+meter, +trend, *spend, !overage, #Now, #FreeBudget',
    run: spending,
  }, {
    // The same spend on a space whose owner set a cap on use past its plan
    // (T-7075): what the month now spends past its budget is drawn in this
    // same transaction, up to the cap (./meter.ts `overdrawn`).
    name: 'spend-overage',
    phase: 'rules',
    match: '+meter, +trend, *overage, *spend, #Now, #FreeBudget, #Held',
    run: spending,
  }],
}]
