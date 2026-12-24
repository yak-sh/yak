// A session started on a wake's brief is that firing's occurrence (@yaks/wake
// `occurrence`), so how the session ends is how the run ended. The runner asks
// this of every transcript that ends (./run.ts), on every host.
import type { Eid, Graph } from '@yaks/graph'
import { OCCURRENCE } from '@yaks/wake'
import { conclude } from '@yaks/wake/run'
import { answerOf } from './answer.ts'
import type { TranscriptStatus } from './state.ts'
import { parked } from './wake.ts'
import { workingChildren } from './working.ts'

/**
 * Mark the occurrence `session` is, now that its turn ended with `status`:
 * completed where it settled, failed with the reason where it failed or was
 * stopped. One that settled while its helpers work, or parked on what it waits
 * for, has not ended its work. Any other session is left alone.
 */
export let occurred = async (
  g: Graph,
  session: Eid,
  status: TranscriptStatus,
): Promise<void> => {
  if (!g.vocab.comp(OCCURRENCE)) return
  let [row] = await g.get([session])
  if (!row?.[OCCURRENCE] || row.completed || row.failed) return
  if (status == 'settled') {
    if (await workingChildren(g, session) || await parked(g, session)) return
    return await conclude(g, session)
  }
  let { fault, text } = await answerOf(g, session)
  await conclude(
    g,
    session,
    status == 'stopped'
      ? 'Stopped before it finished.'
      : fault || text || 'ended without an answer',
  )
}
