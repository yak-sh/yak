// The order work waiting for capacity starts in, as plain data: what
// ./queue.ts decides by and what the Queue page (./queue-page.ts) shows.
import type { Bundle, Comp } from '@yaks/graph'

/** The mark on a session whose next step or start waits for capacity. */
export const WAITS = 'room_wait'

/** The `room_wait.reason` of work that found room and lets more urgent work
 * have it. Any other reason says why there is no room. */
export let OUTRANKED = 'More urgent work goes first'

/** How long after a waiting run last asked it still counts (ms): it asks each
 * minute, so one silent this long has nothing asking for it. */
export let FRESH = 3 * 60_000

/** A bug a person met. */
export const MET = 0
/** A person waits on the reply. */
export const PERSON = 1
/** Work with no priority of its own, after everything that has one. */
export const UNRANKED = 1000

/** How urgent a session's work is, lowest first. */
/// urgency({ met: true, person: true }) -> 0
/// urgency({ person: true, priority: 3 }) -> 1
/// urgency({ priority: 0 }) -> 2
/// urgency({ priority: 3 }) -> 5
/// urgency({}) -> 1000
export let urgency = (
  o: { met?: boolean; person?: boolean; priority?: unknown },
): number =>
  o.met
    ? MET
    : o.person
    ? PERSON
    : typeof o.priority == 'number'
    ? 2 + Math.max(0, o.priority)
    : UNRANKED

/** An urgency, as a person reads it. */
/// [0, 1, 3, 1000].map(because) -> ['a bug a person met', 'a person is waiting', 'priority 1', 'no priority']
export let because = (n: number): string =>
  n == MET
    ? 'a bug a person met'
    : n == PERSON
    ? 'a person is waiting'
    : n >= UNRANKED
    ? 'no priority'
    : `priority ${n - 2}`

/** A session in the queue. */
export type Wait = {
  session: string
  /** when this wait began (ms) */
  at: number
  /** when it last asked for room (ms) */
  seen: number
  lane: string
  urgency: number
  reason: string
}

/** The more urgent first. Equals go newest first: oldest first would hand
 * each opening to the oldest work again. */
/// let w = (session: string, urgency: number, at: number) => ({ session, urgency, at })
/// [w('old', 3, 1), w('new', 3, 2), w('bug', 0, 0)].sort(sooner).map((x) => x.session) -> ['bug', 'new', 'old']
export let sooner = (
  a: Pick<Wait, 'session' | 'urgency' | 'at'>,
  b: Pick<Wait, 'session' | 'urgency' | 'at'>,
): number =>
  a.urgency - b.urgency || b.at - a.at || a.session.localeCompare(b.session)

/** What a session's mark says, where it wears one. */
export let waitOf = (b: Bundle): Wait | undefined => {
  let w = b[WAITS] as Comp | undefined
  return w && {
    session: b.entity.eid,
    at: Date.parse(String(w.at)),
    seen: Date.parse(String(w.seen)),
    lane: String(w.lane ?? ''),
    urgency: Number(w.urgency ?? UNRANKED),
    reason: String(w.reason ?? ''),
  }
}

/** The queue these sessions make at `now`, first to start first. */
export let lineup = (rows: Bundle[], now: number): Wait[] =>
  rows.map(waitOf).filter((w): w is Wait => !!w && now - w.seen < FRESH)
    .sort(sooner)
