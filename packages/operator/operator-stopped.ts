/**
 * A stop (./operator-stop.ts) carried out in the Operator's store: the
 * conversation named, with every helper under it.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { owns } from './operator-access.ts'
import type { OperatorStore } from './operator-store.ts'

/** `open`, a session or a task named by eid or short id, stopped by `who` as
 * every host stops one (@yaks/session `stopOn`): only the sessions that are
 * theirs, or anyone's for the platform's admin (`administrative`). Answers the
 * session, with `stop` where any of it was at work, or undefined for one that
 * is missing or not theirs. */
export let stopped = async (
  store: OperatorStore,
  who: { person: string; space: string },
  open: string,
  administrative = false,
): Promise<Bundle | undefined> => {
  let { stopOn } = await import('@yaks/session')
  let found = await stopOn(
    store.g,
    open,
    { by: who.person },
    async (session) => administrative || await owns(store, session, who),
  )
  return found &&
    { entity: { eid: found.session }, ...found.stopped ? { stop: {} } : {} }
}
