// Counts linked home-page visitors once, by their first recorded arrival.
export let COHORT: string = 'yaks.app/cohort'

/** Earlier aggregate events cannot be joined to a visit. */
export let LINKED_SINCE: string = '2026-12-29T07:04:00Z'

/** The cumulative milestones shown in the acquisition funnel. */
export let MILESTONES = [
  'started',
  'first_app',
  'signup',
  'plan_payment',
] as const

type Milestone = typeof MILESTONES[number]

export let cohortStep = (step: string, button?: string): boolean =>
  (step == 'home_loaded' || step == 'returned') || MILESTONES.some((s) =>
    s == step
  ) ||
  (step == 'click' &&
    (button == 'start' || button == 'signup' || button == 'join' ||
      button == 'yak' || button == 'tabs' || button == 'free'))

export type CohortEvent = {
  step: string
  at: number
  browser?: string
  person?: string
}
export type CohortCounts = Record<'home_loaded' | Milestone, number>
export type Cohorts = {
  current: CohortCounts
  previous?: CohortCounts
  returning: number
  partial: boolean
}

let key = (e: CohortEvent, owners: ReadonlyMap<string, string>) =>
  e.person || (e.browser && (owners.get(e.browser) ?? e.browser))

let blank = (): CohortCounts => ({
  home_loaded: 0,
  started: 0,
  first_app: 0,
  signup: 0,
  plan_payment: 0,
})

let visits = (rows: CohortEvent[], owners: ReadonlyMap<string, string>) => {
  let groups = new Map<string, CohortEvent[]>()
  for (let e of rows) {
    let id = key(e, owners)
    if (!id) continue
    let group = groups.get(id)
    if (group) group.push(e)
    else groups.set(id, [e])
  }
  return groups
}

/** Counts only steps after arrival. An app can be built before or after
 * signup, so milestones are cumulative requirements, not a timestamp order.
 * Existing people active in the selected window are counted separately. */
export let cohortCounts = (
  events: CohortEvent[],
  owners: ReadonlyMap<string, string>,
  { since, until, previous, covered }: {
    since: number
    until: number
    previous: number
    covered: number
  },
): Cohorts => {
  let current = blank(), before = previous >= covered ? blank() : undefined
  let returning = 0
  for (
    let group of visits(events.filter((e) => e.at < until), owners).values()
  ) {
    let first = group.reduce(
      (at, e) => e.step == 'home_loaded' ? Math.min(at, e.at) : at,
      Infinity,
    )
    if (
      first < since &&
        group.some((e) => e.step == 'home_loaded' && e.at >= since) ||
      !(first >= since && first < until) &&
        group.some((e) => e.step == 'returned' && e.at >= since)
    ) returning++
    let count = first >= since && first < until
      ? current
      : first >= previous && first < since
      ? before
      : undefined
    if (!count) continue
    count.home_loaded++
    let end = count == current ? until : since
    let reached = new Set(
      group.filter((e) => e.at >= first && e.at < end).map((e) =>
        e.step == 'click' ? 'started' : e.step
      ),
    )
    for (let step of MILESTONES) {
      if (!reached.has(step)) break
      count[step]++
    }
  }
  return { current, previous: before, returning, partial: since < covered }
}
