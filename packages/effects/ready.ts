// Work discovery asks for eligibility before taking a bounded page. Relative
// time stays in the query; each pass supplies its clock at the read boundary.
import type { Access, Bundle, Comp, ReadTx, Taken } from '@yaks/graph'
import type { Rank } from './registry.ts'
import {
  absent,
  type And,
  and,
  eq,
  fields,
  le,
  limit,
  list,
  ne,
  or,
  order,
  time,
} from '@yaks/query'

/** How many of a ranked fifo queue's oldest runs its rank orders. */
export let QUEUE = 200

/** A ranked fifo queue's head: the run somebody holds, else the one its rank
 * puts first, else the oldest. */
export let foremost = async (
  g: Pick<Access, 'read'>,
  tx: ReadTx,
  handler: string,
  rank: Rank,
  now: number,
  running?: { has: (run: string) => boolean },
): Promise<Bundle | undefined> => {
  let runs = await g.read(
    and(
      eq('effect.handler', handler),
      eq('effect.state', 'pending'),
      order('effect.at'),
      limit(QUEUE),
    ),
    { unordered: true, keyed: true },
  )
  let held = runs.find((b) =>
    running?.has(b.entity.eid) ||
    Date.parse(String((b.effect as Comp).lease_expiry)) > now
  )
  if (held || runs.length < 2) return held ?? runs[0]
  // A pass waits for these reads too, so they are asked as its own are.
  let ranks = await rank(runs, {
    ...tx,
    read: (query, opts, comps) =>
      tx.read(query as Taken, { ...opts, keyed: true }, comps),
  })
  let at = (i: number) => ranks[i] ?? Infinity
  return runs[runs.reduce((best, _, i) => at(i) < at(best) ? i : best, 0)]
}

/** The first outstanding run in request order, even if held or deferred. */
export let firstPending = async (
  g: Pick<Access, 'read'>,
  handler: string,
): Promise<Bundle | undefined> =>
  (await g.read(
    and(
      eq('effect.handler', handler),
      eq('effect.state', 'pending'),
      order('effect.at'),
      limit(1),
    ),
    { unordered: true, keyed: true },
  ))[0]

/** The most pending runs one look reads. */
export let LOOK = 32

/** What these handlers owe, ready or not: a page of their pending runs, and
 * the handlers that have one. A short page holds every run. Behind a full one
 * the handlers it did not show are looked for again, a page at a time, so no
 * look reads a whole backlog. `ready` seeks each handler it names once for
 * every way a run can be ready, and a claim behind a backlog reads each
 * handler's queue, so asking this first spares both for the idle ones. */
export let owing = async (
  g: Pick<Access, 'rows'>,
  names: string[],
): Promise<{ page: Record<string, unknown>[]; names: string[] }> => {
  let look = (left: string[]) =>
    g.rows(
      and(
        eq('effect.state', 'pending'),
        eq('effect.handler', list(...left)),
        limit(LOOK),
        fields('effect.handler', 'effect.next', 'effect.lease_expiry'),
      ),
      { unordered: true, keyed: true },
    )
  let owed = new Set<string>(), left = names
  let first: Record<string, unknown>[] | undefined
  while (left.length) {
    let page = await look(left)
    first ??= page
    for (let row of page) owed.add(String(row['effect.handler']))
    if (page.length < LOOK) break
    left = left.filter((name) => !owed.has(name))
  }
  return { page: first ?? [], names: names.filter((name) => owed.has(name)) }
}

let due = or(absent('effect.next'), le('effect.next', time('now')))
let free = or(
  absent('effect.lease_owner'),
  absent('effect.lease_expiry'),
  le('effect.lease_expiry', time('now')),
)

export type Waiting = ReadonlyMap<string, string>

export let available = (handlers: string[], waiting?: Waiting) => {
  let named = eq('effect.handler', list(...handlers))
  if (!waiting?.size) return named
  let unblocked = handlers.flatMap((name) => {
    let reason = waiting.get(name)
    return reason
      ? [or(ne('effect.handler', name), ne('effect.waiting', reason))]
      : []
  })
  return unblocked.length ? and(named, ...unblocked) : named
}

export let ready = (
  handlers: string[],
  opts: {
    singleOwner?: boolean
    disabled?: string[]
    owner?: string
    waiting?: Waiting
  } = {},
): And => {
  let enabled = handlers.filter((name) => !opts.disabled?.includes(name))
  let disabled = handlers.filter((name) => opts.disabled?.includes(name))
  let claims = opts.singleOwner ? [] : [free]
  // A replacement owes its own startup. A peer taking that row would run its
  // own closure instead, then lose the duty when the peer shuts down. Not
  // equals holds where there is no kind, so absence needs no arm of its own;
  // each arm of this disjunction is another seek per pass.
  let owner = opts.singleOwner || !opts.owner ? [] : [or(
    ne('effect.kind', 'started'),
    eq('effect.target', opts.owner),
  )]
  let active = enabled.length
    ? [and(available(enabled, opts.waiting), due, ...claims, ...owner)]
    : []
  let obsolete = disabled.length
    ? [
      and(
        eq('effect.handler', list(...disabled)),
        absent('effect.lease_owner'),
      ),
    ]
    : []
  let branches = [...active, ...obsolete]
  return and(
    eq('effect.state', 'pending'),
    ...branches.length == 1 ? branches[0].clauses : [or(...branches)],
  )
}

export let except = (q: And, ids: string[]) =>
  ids.length ? and(...q.clauses, ne('entity.eid', list(...ids))) : q
