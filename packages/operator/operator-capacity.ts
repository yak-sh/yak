// A conversation-facing explanation of a session's current capacity wait.
import type { Graph } from '@yaks/graph'
import { queued, type Wait } from '@yaks/session'

/** What a waiting session's place in the capacity queue means. */
export type CapacityStatus = {
  session: string
  lane: string
  reason: string
  position: number
  total: number
  text: string
}

/** The queue status for a session in a snapshot, or undefined if it is absent. */
export let capacityStatus = (
  session: string,
  waits: Wait[],
): CapacityStatus | undefined => {
  let wait = waits.find((item) => item.session == session)
  if (!wait) return
  let lane = waits.filter((item) => item.lane == wait.lane)
  let position = lane.findIndex((item) => item.session == session) + 1
  let reason = wait.reason.trim()
  let why = !reason
    ? ''
    : /[.!?]$/.test(reason)
    ? `: ${reason}`
    : `: ${reason}.`
  return {
    session,
    lane: wait.lane,
    reason: wait.reason,
    position,
    total: lane.length,
    text: `Waiting for capacity${
      why || '.'
    } Queue position ${position} of ${lane.length} in the ${wait.lane} queue.`,
  }
}

/** Current capacity status for a session, if it has an active queue place. */
export let waitingForCapacity = async (
  g: Graph,
  session: string,
  now = Date.now(),
): Promise<CapacityStatus | undefined> =>
  capacityStatus(session, await queued(g, now))
