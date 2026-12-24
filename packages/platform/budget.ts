import type { Compute } from './directory-types.ts'
// A space's monthly model and voice budget as a person reads it, the same on
// the box's admin_budget and the platform admin's Operator (workers/yak
// budget.ts).
import { perUnit } from '@yaks/text/money'
import { PLATFORM_SPACE } from './names.ts'
import { type Built, line, sub } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { type Id, idOf } from './listing.ts'

/** The Free plan's monthly allowance, as set by the platform's owner. */
export let FREE_BUDGET_QUERY =
  line`.space.store=${PLATFORM_SPACE}&?free_ai_budget`

export let freeBudgetOf = (
  row: { entity: object; free_ai_budget?: unknown } | undefined,
): number | null =>
  (row?.free_ai_budget as { dollars?: number } | undefined)?.dollars ?? null

export type FreeBudget = { tier: 'free'; dollars: number; from: string }

/** The dollars set on a space, null where its plan's stands, the limit it
 * answers to, what it spent this month as measured, what open holds draw
 * beside that ({@link split}), what calls nothing measured were estimated at,
 * which draws nothing, and what is left of its starter as the month began. */
export type SpaceBudget = {
  space: string
  dollars: number | null
  limit: number
  spent: number
  held: number
  estimated: number
  starter: number
  compute?: Compute & { seconds: number; used: number }
}

// A month's draw on a budget is not all spend: a call still running holds the
// most it can cost, and gives it back once it ends (workers/yak
// model-spend.ts). A call that ended with nothing measured keeps an estimate,
// which is read beside the month and never counts against the budget.

/** Dollars of each kind of call a budget pays for. */
export type Kinds = { models: number; realtime: number; texts: number }

/** A month's open holds, and the estimates of its calls nothing measured. */
export type Unmeasured = { held: Kinds; estimated: Kinds }

type Paid = {
  space?: Id
  person?: string
  what?: keyof Kinds
  own?: boolean
  dollars?: number
}

let kinds = (): Kinds => ({ models: 0, realtime: 0, texts: 0 })

let total = (k: Kinds) => k.models + k.realtime + k.texts

/**
 * What holds among `rows` draw on a budget, and what its unmeasured calls were
 * estimated at. A call on the app's own key is no part of it.
 *
 * ```ts
 * import { unmeasuredOf } from '@yaks/platform/budget'
 * import { equal } from '@yaks/testing'
 *
 * let row = (c: object) => ({ entity: { eid: 'a' }, ...c })
 * equal(
 *   unmeasuredOf([
 *     row({ model_reservation: { what: 'models', dollars: 2 } }),
 *     row({ model_reservation: { what: 'models', dollars: 9, own: true } }),
 *     row({ model_estimate: { what: 'texts', dollars: 1 } }),
 *   ]),
 *   {
 *     held: { models: 2, realtime: 0, texts: 0 },
 *     estimated: { models: 0, realtime: 0, texts: 1 },
 *   },
 * )
 * ```
 */
export let unmeasuredOf = (rows: Bundle[]): Unmeasured => {
  let out = { held: kinds(), estimated: kinds() }
  for (let r of rows) {
    let hold = r.model_reservation as Paid | undefined
    let paid = hold ?? r.model_estimate as Paid | undefined
    if (!paid || paid.own) continue
    out[hold ? 'held' : 'estimated'][paid.what ?? 'models'] += paid.dollars ??
      0
  }
  return out
}

/** A month's draw on a budget, parted into what was measured and what is
 * held, with what was estimated beside it.
 *
 * ```ts
 * import { split, unmeasuredOf } from '@yaks/platform/budget'
 * import { equal } from '@yaks/testing'
 *
 * let held = { entity: { eid: 'a' }, model_reservation: { dollars: 0.2 } }
 * equal(split(0.3, unmeasuredOf([held])), { spent: 0.1, held: 0.2, estimated: 0 })
 * let guess = { entity: { eid: 'b' }, model_estimate: { dollars: 4 } }
 * equal(split(1, unmeasuredOf([guess])), { spent: 1, held: 0, estimated: 4 })
 * equal(split(5), { spent: 5, held: 0, estimated: 0 })
 * ```
 */
export let split = (drawn: number, of?: Unmeasured) => {
  let held = of ? total(of.held) : 0
  let estimated = of ? total(of.estimated) : 0
  // To a billionth of a dollar: a float's residue is not spend.
  let spent = Math.round((drawn - held) * 1e9) / 1e9
  return { spent: Math.max(0, spent), held, estimated }
}

/** What a space's open holds draw on `month`: those `rows` hold, as `batch`,
 * a write not yet made, leaves them.
 *
 * ```ts
 * import { heldAfter } from '@yaks/platform/budget'
 * import { equal } from '@yaks/testing'
 *
 * let hold = (eid: string, dollars: number) => ({
 *   entity: { eid },
 *   model_reservation: { space: 's', month: '2026-12', dollars },
 * })
 * let ended = { entity: { eid: 'a' }, model_reservation: null }
 * equal(
 *   heldAfter([hold('a', 2), hold('b', 1)], [ended, hold('c', 4)], 's', '2026-12'),
 *   5,
 * )
 * ```
 */
export let heldAfter = (
  rows: Bundle[],
  batch: Bundle[],
  space: string,
  month: string,
): number => {
  let open = new Map(rows.map((r) => [r.entity.eid, r]))
  for (let b of batch) {
    if (!('model_reservation' in b)) continue
    let hold = b.model_reservation as Paid & { month?: string } | null
    if (hold?.space && idOf(hold.space) == space && hold.month == month) {
      open.set(b.entity.eid, b)
    } else if (!hold) open.delete(b.entity.eid)
  }
  return total(unmeasuredOf([...open.values()]).held)
}

type By = 'space' | 'person'

/** The rows of `month` nothing has measured: all of them, or those of the
 * spaces or people `at` names, as `=` and their ids or as a walk to them. */
export let unmeasuredRows = (
  month: string,
  by: By = 'space',
  at?: Built,
): Built => {
  if (!at) {
    return line`(.model_reservation.month=${month})|(.model_estimate.month=${month}&.model_estimate.dollars>0)`
  }
  return by == 'space'
    ? line`(.model_reservation.space${
      sub(at)
    }&.model_reservation.month=${month})|(.model_estimate.space${
      sub(at)
    }&.model_estimate.month=${month}&.model_estimate.dollars>0)`
    : line`(.model_reservation.person${
      sub(at)
    }&.model_reservation.month=${month})|(.model_estimate.person${
      sub(at)
    }&.model_estimate.month=${month}&.model_estimate.dollars>0)`
}

/** The {@link Unmeasured} of each space, or person, among `rows`; rows that
 * are no hold or estimate are passed over. */
export let unmeasuredBy = (
  rows: Bundle[],
  by: By = 'space',
): Map<string, Unmeasured> => {
  let paid = (r: Bundle) =>
    (r.model_reservation ?? r.model_estimate) as Paid | undefined
  let of = (r: Bundle) => {
    let id = paid(r)?.[by]
    return id ? idOf(id) : ''
  }
  return new Map(
    [...Map.groupBy(rows.filter(paid), of)].map((
      [id, mine],
    ) => [id, unmeasuredOf(mine)]),
  )
}

// How many ids one query names.
let CHUNK = 100

/** A month's {@link Unmeasured} for each space, or person, of `ids`, read from
 * the directory through `read`; with no `ids`, for every one with any. */
export let unmeasured = async (
  read: (query: Built) => PromiseLike<Bundle[]>,
  month: string,
  by: By = 'space',
  ids?: string[],
): Promise<Map<string, Unmeasured>> => {
  let queries = ids
    ? Array.from(
      { length: Math.ceil(ids.length / CHUNK) },
      (_, i) =>
        unmeasuredRows(
          month,
          by,
          line`=${ids.slice(i * CHUNK, (i + 1) * CHUNK)}`,
        ),
    )
    : [unmeasuredRows(month, by)]
  let rows = (await Promise.all(queries.map((q) => read(q)))).flat()
  return unmeasuredBy(rows, by)
}

// Dollars to the cent, as a person reads them.
let usd = (n: number) => `$${n.toFixed(2)}`

export let freeBudgetLine = (b: FreeBudget): string =>
  `Free plan: ${perUnit(usd(b.dollars), 'month')} (from ${b.from} UTC)`

export let budgetLines = (b: SpaceBudget): string[] => [
  `${b.space}: ${perUnit(usd(b.limit), 'month')} (${
    b.dollars == null ? "its plan's" : 'set by the platform'
  })`,
  `spent    ${usd(b.spent)} this month, measured`,
  `held     ${usd(b.held)} by calls still running`,
  `estimate ${usd(b.estimated)} for calls nothing measured, not counted`,
  `starter  ${usd(b.starter)} left as the month began`,
  ...b.compute
    ? [
      `compute  ${b.compute.used} / ${b.compute.seconds} seconds this month`,
      `machine  ${b.compute.coder ? 'standard-4' : 'standard-2'}, ${
        b.compute.awake ?? 'plan default'
      } awake, ${b.compute.command ?? 240} seconds per command`,
    ]
    : [],
]
