import type { Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import {
  CLAIM,
  compactedContext,
  kindOf,
  opening,
  reach,
  textOf,
} from '@yaks/session'

/** What a run carrying on reads again of each task it holds. */
export let continuing = async (
  graph: Graph,
  session: string,
): Promise<string[]> =>
  await opening(
    graph,
    await graph.read(line`.${CLAIM}.session=${session}&.task&*`),
  )

// A new CLI thread takes over from the graph transcript, using the same
// checkpoint and suffix the native runner would read, and reading only those:
// a transcript of a hundred thousand lines behind a summary read all of them,
// 800 MB from the disk, to send the few after it (bug 7e1ccec5).
export let conversation = async (
  g: Graph,
  session: string,
  current: string,
): Promise<string> => {
  let entries = compactedContext(
    await reach(g, session, { turn: true, owed: true, bodies: true }),
  )
  let turns = entries.flatMap<Record<string, unknown>>((b) => {
    if (
      b.entity.eid == current || b.prompt || b.task_context || b.tool_context ||
      b.read_context
    ) return []
    if (b.notice && !b.checkpoint) return []
    let kind = b.checkpoint ? 'Checkpoint' : kindOf(b)
    let call = b.call as Comp | undefined
    if (call) return [{ kind: 'call', name: call.name, args: call.args }]
    let body = textOf(b)
    return body &&
        ['input', 'output', 'result', 'Checkpoint'].includes(kind ?? '')
      ? [{ kind, body }]
      : []
  })
  return turns.length
    ? 'Continue this conversation in a new CLI thread. Earlier tool calls ' +
      'and results are history. Use your own tools from here on.\n\n' +
      turns.map((turn) => JSON.stringify(turn)).join('\n')
    : ''
}
