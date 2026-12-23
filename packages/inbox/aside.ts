/**
 * Putting something out of a person's sight, as their inbox reads it
 * (./read.ts): archived, or snoozed until a time, on their subscription to it.
 * A browsing app offers this on its Updates where this package is configured.
 *
 * ```ts
 * import { aside } from '@yaks/inbox/views'
 * import { equal } from '@yaks/testing'
 * let [row] = aside.archive('ada', 'note')
 * equal([row.subscription, row.archived], [{ actor: 'ada', target: 'note' }, {}])
 * ```
 *
 * @module
 */
import type { Bundle, Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import type { Io } from '@yaks/inspect'

let marked = (
  actor: string,
  target: string,
  mark: Bundle,
  had?: string,
): Bundle[] => [{
  ...mark,
  entity: { eid: had ?? mint() },
  subscription: { actor, target },
}]

/** What a person has put away, and how they put more. */
export let aside = {
  /** A person's subscriptions to `targets`, with what says each is away. A
   * hook. */
  held: (io: Io, actor: string, targets: string[]): Bundle[] =>
    io.ask(
      targets.length
        ? {
          held: `.subscription.actor=${actor}&.subscription.target=${
            targets.join(',')
          }&?archived&?snoozed`,
        }
        : {},
    ).held?.rows ?? [],
  /** Those of `held` it is away by: archived, or snoozed past `now`. */
  away: (held: Bundle[], now: number): Set<string> =>
    new Set(held.flatMap((b) => {
      let until = (b.snoozed as Comp | undefined)?.until
      return b.archived || until && Date.parse(String(until)) > now
        ? [String((b.subscription as Comp).target)]
        : []
    })),
  /** Put `target` away, on the subscription `had` where they hold one. */
  archive: (actor: string, target: string, had?: string): Bundle[] =>
    marked(actor, target, { entity: { eid: '' }, archived: {} }, had),
  /** Set `target` aside until `until`. */
  snooze: (
    actor: string,
    target: string,
    until: string,
    had?: string,
  ): Bundle[] =>
    marked(
      actor,
      target,
      { entity: { eid: '' }, snoozed: { until } },
      had,
    ),
}
