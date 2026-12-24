import type { Bundle, Comp, Tx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { after } from '@yaks/fp'

/** The dollars one newcomer's build may spend. Every Operator turn holds
 * its most before it starts (./model-spend.ts `reserved`), about $1.30 for
 * its first and growing slowly with the conversation (@yaks/model
 * `requestBound`), and a turn that does not fit what is left is refused, so
 * a build spends up to this, less one such hold. */
export let PER_BUILD: number = 5
/** Newcomers' spaces opened a day (UTC), across everybody. */
export let DAILY: number = 10
/** The same, from one address. */
export let PER_SOURCE: number = 2

export let NEWCOMER_BUILD: string = '$newcomerBuild'

export let dayOf = (now: Date): string => now.toISOString().slice(0, 10)

export let tallyEid = (day: string, source = ''): string =>
  derivedEid('newcomer-builds|' + day + (source ? '|' + source : ''))

export let buildsOn = (row: Bundle | undefined, day: string): number => {
  let tally = row?.newcomer_builds as Comp | undefined
  return tally?.day == day ? Number(tally.builds ?? 0) : 0
}

/** Count an opening against its day and source in the directory transaction.
 * A prior opening in the same batch counts too. */
export let countBuild = (
  tx: Pick<Tx, 'get'>,
  day: string,
  source: string,
  pending: Bundle[],
): Bundle[] | Promise<Bundle[]> => {
  let ids = [tallyEid(day), ...source ? [tallyEid(day, source)] : []]
  return after(tx.get(ids, ['newcomer_builds']), (rows) => {
    let tallies = new Map([...rows, ...pending].map((r) => [r.entity.eid, r]))
    let builds = ids.map((id) => buildsOn(tallies.get(id), day))
    if (builds[0] >= DAILY || (builds[1] ?? 0) >= PER_SOURCE) return []
    return ids.map((eid, i) => ({
      entity: { eid },
      newcomer_builds: { day, builds: builds[i] + 1 },
    }))
  })
}
