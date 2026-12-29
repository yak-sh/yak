import type { Bundle, Comp, Tx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { after } from '@yaks/fp'
import { INTERNAL, NOREPLY, toPlatform } from '@yaks/mail/platform-letter'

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
/** Spaces opened a day by our own checks and other scripts, counted apart so
 * they never take a visitor's place. Anyone can mark a visit as a check, so
 * the mark is worth no more than this many builds a day to everybody. */
export let CHECKS: number = 4

export let NEWCOMER_BUILD: string = '$newcomerBuild'

export let dayOf = (now: Date): string => now.toISOString().slice(0, 10)

/** The row that counts a day's builds, or one address's: a visitor's, or a
 * check's. */
export let tallyEid = (day: string, source = '', check = false): string =>
  derivedEid(
    (check ? 'newcomer-checks|' : 'newcomer-builds|') + day +
      (source ? '|' + source : ''),
  )

export let buildsOn = (row: Bundle | undefined, day: string): number => {
  let tally = row?.newcomer_builds as Comp | undefined
  return tally?.day == day ? Number(tally.builds ?? 0) : 0
}

// One letter a day, whoever else is refused after it.
let fullLetter = (day: string): string => derivedEid('newcomer-full|' + day)

let told = (day: string): Bundle[] =>
  toPlatform(INTERNAL, fullLetter(day), {
    subject: `Visitors are being turned away: ${day}'s free builds are taken`,
    body: `The home page's box refused a visitor because all ${DAILY} of ` +
      `today's free builds (UTC) are taken. Until midnight UTC every new ` +
      `visitor is asked to sign up first. Our own checks are counted apart ` +
      `and took none of them.\n\nThe builds: https://yaks.app/admin/builds`,
    reply: NOREPLY,
  })

/** What an opening writes: its tallies when it is `admitted`, else the day's
 * letter to Shep when the day's cap turned a visitor away. */
export type Counted = { admitted: boolean; rows: Bundle[] }

/** Count an opening against its day and source in the directory transaction.
 * A `check` keeps tallies of its own. A prior opening in the same batch
 * counts too. */
export let countBuild = (
  tx: Pick<Tx, 'get'>,
  day: string,
  { source, check = false }: { source: string; check?: boolean },
  pending: Bundle[],
): Counted | Promise<Counted> => {
  let ids = [
    tallyEid(day, '', check),
    ...source ? [tallyEid(day, source, check)] : [],
  ]
  let letter = fullLetter(day)
  return after(
    tx.get([...ids, letter], ['newcomer_builds', 'mail']),
    (rows) => {
      let held = new Map([...rows, ...pending].map((r) => [r.entity.eid, r]))
      let builds = ids.map((id) => buildsOn(held.get(id), day))
      if ((builds[1] ?? 0) >= PER_SOURCE) return { admitted: false, rows: [] }
      if (builds[0] >= (check ? CHECKS : DAILY)) {
        let quiet = check || held.get(letter)?.mail
        return { admitted: false, rows: quiet ? [] : told(day) }
      }
      return {
        admitted: true,
        rows: ids.map((eid, i) => ({
          entity: { eid },
          newcomer_builds: { day, builds: builds[i] + 1 },
        })),
      }
    },
  )
}
