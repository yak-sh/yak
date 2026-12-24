// The task a conversation is kept under: one that `contains` it and that it
// never claims, such as the task of a chat an outside agent has. What is said
// in the conversation is kept there: the words that carry it on
// (`carriedOn`), its answers (./finished.ts `answered`), and that it is over
// (./child-notice.ts), so a list of open tasks holds no chat that has closed.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { heard } from './asks.ts'

/** The task that keeps `session`, or none: a graph that links no work, or a
 * conversation of its own. */
export let keptBy = async (
  g: Pick<Graph, 'vocab' | 'read'>,
  session: Eid,
): Promise<Eid | undefined> => {
  if (!['contains', 'edge', 'task'].every((c) => g.vocab.comp(c))) return
  let [link] = await g.read(
    line`.contains&.edge.to=${session}&.edge.from.task&.limit=1&.fields=edge.from`,
  )
  return (link?.edge as Comp | undefined)?.from as Eid | undefined
}

/** Opens a finished or cancelled task again. */
export let reopened = (task: Eid): Bundle => ({
  entity: { eid: task },
  completed: null,
  cancelled: null,
})

/** What words carrying on a conversation owe the task that keeps it: the task
 * open again, and the words on it. Nothing where no task keeps it. */
export let carriedOn = async (
  g: Pick<Graph, 'vocab' | 'read'>,
  { session, body, by }: { session: Eid; body: string; by: Eid },
): Promise<Bundle[]> => {
  let task = await keptBy(g, session)
  return task ? [reopened(task), ...heard(g, session, task, body, { by })] : []
}

/** What a chat's task is marked with once the chat ended with `outcome`: done
 * when it settled, cancelled when it failed or was stopped.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { settledAs } from './conversation-task.ts'
 * equal(settledAs('settled'), { completed: {} })
 * equal(settledAs('failed'), { cancelled: { reason: 'The chat failed.' } })
 * equal(settledAs('stopped'), {
 *   cancelled: { reason: 'The chat was stopped.' },
 * })
 * ```
 */
export let settledAs = (outcome: unknown): Record<string, Comp> =>
  outcome == 'failed'
    ? { cancelled: { reason: 'The chat failed.' } }
    : outcome == 'stopped'
    ? { cancelled: { reason: 'The chat was stopped.' } }
    : { completed: {} }
