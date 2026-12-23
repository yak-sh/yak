/**
 * What notify offers a browsing app, as a `./views` facet: putting an Update
 * out of a person's sight, archived or snoozed until a time, on their
 * subscription to it. An archived one comes back on new activity (a comment, a
 * knock, a change of state, the end of a snooze).
 *
 * ```ts
 * import { aside } from '@yaks/notify/views'
 * import { equal } from '@yaks/testing'
 * let [row, , marked] = aside.archive('ada', 'note')
 * equal([row.subscription, marked.archived], [
 *   { actor: 'ada', target: 'note' },
 *   {},
 * ])
 * ```
 *
 * @module
 */
import type { Bundle, Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { activityAt, attention, newest } from './mod.ts'

/** The part of a host's `io` these read through (@yaks/inspect). */
type Asker = {
  ask: (
    asks: Record<string, string>,
  ) => Record<string, { rows: Bundle[]; ready: boolean; error?: string }>
}

let target = (b: Bundle) => String((b.subscription as Comp).target)
let at = (b: Bundle | undefined, comp: string, prop = 'at') =>
  String((b?.[comp] as Comp | undefined)?.[prop] ?? '')

// What a row is about: itself, or what its comment or knock hangs on.
let about = (b: Bundle) =>
  at(b, 'comment', 'target') || at(b, 'knock', 'target') || b.entity.eid

// A patch on the subscription `had`, or on one made where they have none.
let on = (
  actor: string,
  target: string,
  had: string | undefined,
  patch: (eid: string) => Bundle[],
): Bundle[] => {
  let eid = had ?? mint()
  return [
    ...(had ? [] : [{ entity: { eid }, subscription: { actor, target } }]),
    ...patch(eid),
  ]
}

/** What a person has put away, and how they put more. */
export let aside = {
  /** A person's subscription to each of `targets` they hold one for. A hook. */
  held: (io: Asker, actor: string, targets: string[]): Map<string, string> =>
    new Map(
      (io.ask(
        targets.length
          ? {
            held: `.subscription.actor=${actor}&.subscription.target=${
              targets.join(',')
            }`,
          }
          : {},
      ).held?.rows ?? []).map((b) => [target(b), b.entity.eid]),
    ),
  /** What is out of their sight: snoozed past `now`, or archived with nothing
   * new on it since; undefined until that is read. A hook. */
  away: (io: Asker, actor: string, now: number): Set<string> | undefined => {
    let mine = io.ask({
      archived: `.subscription.actor=${actor}&.archived&*`,
      snoozed: `.subscription.actor=${actor}&.snoozed&*`,
    })
    let archived = mine.archived?.rows ?? []
    let ids = archived.map(target).join(',')
    let got = io.ask(
      ids
        ? {
          rows: `.entity.eid=${ids}&*`,
          comments: `.comment.target=${ids}&?created`,
          knocks: `.knock.target=${ids}&?created`,
        }
        : {},
    )
    // Asked above whatever has arrived, so the hooks keep their order.
    if (Object.values(mine).some((a) => !a.ready && !a.error)) return
    let news = new Map<string, string>()
    for (let b of Object.values(got).flatMap((a) => a.rows)) {
      let time = activityAt({
        eid: b.entity.eid,
        comps: b as unknown as Record<string, Comp>,
      })
      news.set(
        about(b),
        newest(news.get(about(b)), time, at(b, 'resurfaced')),
      )
    }
    return new Set([
      ...(mine.snoozed?.rows ?? []).filter((b) =>
        Date.parse(at(b, 'snoozed', 'until')) > now
      ),
      // A mark not yet stamped is one just made.
      ...archived.filter((b) => {
        let since = at(b, 'archived')
        return !since ||
          newest(news.get(target(b)), at(b, 'resurfaced')) <= since
      }),
    ].map(target))
  },
  /** Put `target` away, on the subscription `had` where they hold one. */
  archive: (actor: string, target: string, had?: string): Bundle[] =>
    on(actor, target, had, (eid) => attention(eid, 'archived')),
  /** Set `target` aside until `until`. */
  snooze: (
    actor: string,
    target: string,
    until: string,
    had?: string,
  ): Bundle[] =>
    on(actor, target, had, (eid) => [{
      entity: { eid },
      snoozed: { until },
    }]),
}
