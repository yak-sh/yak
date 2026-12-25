import type { Clock } from '@yaks/fp'
import type { Graph } from '@yaks/graph'
import { entryStatus } from './reach.ts'
import { changes, type Heard } from './wait.ts'

let ENDED = new Set(['settled', 'failed', 'stopped'])

/** Whether the conversation `session` has ended its turn, read off the
 * entries a status looks at (@yaks/session `entryStatus`), never their
 * bodies: a wait asks after every write the store makes. */
export let ended = async (g: Graph, session: string): Promise<boolean> =>
  ENDED.has(await entryStatus(g, session))

/** Until the conversation `session` ends, or `timeout` passes, read again
 * as the store writes while its own alarm works it: as each commit lands,
 * where the store's process tells of them (`heard`). */
export let settled = async (
  g: Graph,
  session: string,
  o: { timeout?: number; clock?: Clock; heard?: Heard } = {},
): Promise<void> => {
  for await (
    let done of changes(g, {
      timeout: o.timeout ?? 25_000,
      clock: o.clock,
      heard: o.heard,
    })
  ) if (done || await ended(g, session)) return
}
