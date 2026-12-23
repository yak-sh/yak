/**
 * Being notified. A `knock` is a nudge aimed at an entity, with the message
 * that came with it; a `notification` tells someone what happened, a thread
 * of its own; a `subscription` records whether somebody watches or mutes
 * that entity, with their archived/opened attention marks on the same row;
 * and a `chat` is an open conversation between an actor and an
 * entity.
 *
 * Pure thread subjects and the notification vocabulary. Graph writes live
 * behind the ./attention boundary.
 */

export { notifyDoc } from './vocab.ts'

/** A thread's subject, following mail reply ancestry before its target. */
export let threadOf = (
  r: ThreadRow,
  who?: ThreadReader,
  byId?: Map<string, ThreadRow>,
  seen: Set<string> = new Set<string>(),
): string => {
  let reply = str(r.comps.mail?.reply_to)
  if (reply && byId?.has(reply) && !seen.has(r.eid)) {
    seen.add(r.eid)
    return threadOf(byId.get(reply)!, who, byId, seen)
  }
  let target = r.comps.mail && who &&
      [who.actor, who.session, who.scope].includes(str(r.comps.mail.target))
    ? ''
    : String(
      r.comps.comment?.target ?? r.comps.mail?.target ??
        r.comps.knock?.target ?? '',
    )
  // A question is a thread of its own, even said as a line of a
  // conversation: it waits on whom it asks, apart from what was said there.
  if (r.comps.decision) return target || r.eid
  return target || str(r.comps.entry?.session ?? r.comps.commit?.target) ||
    r.eid
}

/** The latest of some stamps, or '' where there is none. */
export let newest = (...times: unknown[]): string => {
  let latest = ''
  for (let time of times) {
    let value = str(time)
    if (value > latest) latest = value
  }
  return latest
}

let states = [
  'completed',
  'cancelled',
  'failed',
  'blocked',
  'broken',
  'resolved',
  'regressed',
  'decided',
  'exit',
]
/** When a row's state last changed. */
export let stateAt = (r: ThreadRow): string =>
  newest(r.comps.blocked?.since, ...states.map((s) => r.comps[s]?.at))
/** When a row's words were said. */
export let messageAt = (r: ThreadRow): string =>
  newest(r.comps.created?.at, r.comps.mail?.at, r.comps.commit?.at)
/** Reading, archiving, delivery and arbitrary edits are not new activity. */
export let activityAt = (r: ThreadRow): string =>
  newest(messageAt(r), stateAt(r), r.comps.bug?.last, r.comps.bug?.first)

type ThreadRow = { eid: string; comps: Record<string, Record<string, unknown>> }
type ThreadReader = { actor?: string; session?: string; scope?: string }
let str = (v: unknown): string => String(v ?? '')

/** Atomic replacement gives repeated marks a fresh server timestamp. */
export let attention = (eid: string, mark: 'archived' | 'opened') => [
  { entity: { eid }, [mark]: null },
  { entity: { eid }, [mark]: {} },
]
