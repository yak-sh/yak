/** Telling a space's owners it has reached a limit of its plan, once: when the
 * hourly reading finds it there, or a door refuses a write at it (/pricing says
 * they are told).
 *
 * @module
 */
import { size } from '@yaks/fp'
import { type Metered, monthOf } from './meter.ts'
import { planName, STORES_MORE, type Tier, WARN } from './plans.ts'
import { count } from '@yaks/text/money'
import {
  type Ceiling,
  type Gauge,
  gauges,
  type Held,
  plans,
} from './standing.ts'
import type { Host } from './host.ts'

let REACHED: Record<
  Ceiling,
  (g: Gauge, plan: string, tier: Tier) => string
> = {
  apps: (g, plan) =>
    `has all ${count(g.limit)} apps ${plan} allows. To make another, ` +
    `delete one`,
  requests: (g, plan) =>
    `has passed the ${count(g.limit)} request units per month ${plan} ` +
    `includes. Visitors are still served`,
  bytes: (g, plan) =>
    `has reached the ${size(g.limit)} of app data ${plan} holds. To save ` +
    `more, delete what it no longer needs`,
  files: (g, plan, tier) =>
    `has reached its ${size(g.limit)} of photos and files on ${plan}. To ` +
    `upload more, delete files it no longer needs` +
    (STORES_MORE.includes(tier) ? ', or allow more GB in plan settings' : ''),
  emails: (g, plan) =>
    `has used the ${count(g.limit)} emails per month ${plan} includes. It ` +
    `sends no more until the 1st, and email sent to it is still kept`,
  seconds: (g, plan) =>
    `has used the ${count(g.limit)} compute seconds per month ${plan} ` +
    `includes. Its apps keep working; a sandbox or a compile waits until ` +
    `the 1st`,
}

/** What a space's owners have been told of: each limit it is still at, with
 * when they were told (`limits_told`). */
export type Told = Partial<Record<Ceiling, string | null>>

/** A space as it stands, with the apps it keeps: what it holds now where the
 * caller has it in hand, and the limit a door just refused it at. */
export type Read<S> = {
  space: S
  apps: number
  held?: Held
  refused?: Ceiling
}

/** What a space's owners are owed: the words for each limit reached and not
 * yet told of, and the change to the space's marks, null for none. A refused
 * limit counts as reached from four fifths of it, since a write that would
 * cross it never lands. A limit loses its mark once the space is back under
 * four fifths of it.
 *
 * ```ts
 * import { owed } from '@yaks/platform/limit-notices'
 * import { equal } from '@yaks/testing'
 *
 * let space = { slug: 'ada', tier: null, budget: null, meter: null }
 * let at = new Date('2026-12-01T00:00:00Z')
 * let first = owed({ space, apps: 5 }, at)
 * equal(first.notices.map((n) => n.what), ['apps'])
 * equal(first.mark, { apps: at.toISOString() })
 * let told = { ...space, limitsTold: first.mark }
 * equal(owed({ space: told, apps: 4 }, at), { notices: [], mark: null })
 * equal(owed({ space: told, apps: 3 }, at).mark, { apps: null })
 * ```
 */
export let owed = (
  { space, apps, held, refused }: Read<Metered>,
  now: Date = new Date(),
  env: Host = {},
): { notices: { what: Ceiling; words: string }[]; mark: Told | null } => {
  let plan = planName(space.tier)
  let notices: { what: Ceiling; words: string }[] = []
  let mark: Told = {}
  let all = gauges(space, apps, now, held)
  for (let what of Object.keys(REACHED) as Ceiling[]) {
    let gauge = all[what]
    let share = gauge ? gauge.used / gauge.limit : 0
    let told = !!space.limitsTold?.[what]
    if (!told && (share >= 1 || refused == what && share >= WARN)) {
      mark[what] = now.toISOString()
      notices.push({
        what,
        words: `${space.slug} ${
          REACHED[what](gauge!, plan, space.tier ?? 'free')
        }. ${plans(space, env)}`,
      })
    } else if (told && share < WARN) {
      mark[what] = null
    }
  }
  return { notices, mark: Object.keys(mark).length ? mark : null }
}

/** Tell the owners of each space what the reading owes them, and answer the
 * marks to write. A space whose telling fails keeps its marks as they were, so
 * the next reading tells it again; a notice's id names the space, the limit,
 * the month and the owner, so nobody hears the same one twice in a month. */
export let tellLimits = async <S extends Metered & { eid: string }>(
  read: Read<S>[],
  { now, env, owners, tell, failed }: {
    now: Date
    env?: Host
    owners: (space: S) => Promise<string[]>
    tell: (
      space: S,
      telling: { to: string; words: string; id: string; needs: true },
    ) => Promise<void>
    failed: (error: unknown, space: S) => void
  },
): Promise<{ entity: { eid: string }; limits_told: Told }[]> => {
  let marks: { entity: { eid: string }; limits_told: Told }[] = []
  for (let found of read) {
    let { space } = found
    let { notices, mark } = owed(found, now, env)
    if (!mark) continue
    try {
      let to = notices.length ? await owners(space) : []
      for (let { what, words } of notices) {
        for (let owner of to) {
          await tell(space, {
            to: owner,
            words,
            id: `limit|${space.eid}|${what}|${monthOf(now)}|${owner}`,
            needs: true,
          })
        }
      }
      marks.push({ entity: { eid: space.eid }, limits_told: mark })
    } catch (e) {
      failed(e, space)
    }
  }
  return marks
}
