import type { Bundle, Comp, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import {
  asksOn,
  asksSaid,
  CLAIM,
  compactedContext,
  kindOf,
  reach,
  textOf,
} from '@yaks/session'
import { quotes } from '@yaks/memory'
import { spelled } from '@yaks/tools/readable'

/** The current task spec, the words it comes from (each memory it cites,
 * rendered whole) and feedback, shared by new and continuing runs. */
export let briefs = async (
  graph: Graph,
  session: string,
  tasks: Bundle[],
): Promise<string[]> => {
  let eids = tasks.map((b) => b.entity.eid)
  let on = await asksOn(graph, eids)
  let said = await quotes(graph, eids)
  return await Promise.all(tasks.map(async (task) => {
    let name = human(graph.vocab)(task)
    let doc = task.doc as Comp | undefined
    let asks = on.get(task.entity.eid) ?? []
    // A knock sent after the claim ended may have no comment on the task.
    let targets = [name, session]
    let feedback =
      line`(.entity.eid=${name}|.comment.target=${name}|.knock.target=${targets}) .order=-created.at ?doc`
    let brief = [
      `The task is your spec. Read \`yak graph show ${name} --json\` for its current body.`,
      doc?.title,
      doc?.body,
      said.get(task.entity.eid),
      asks.length &&
      [
        'Asked of this work so far, oldest first. Later feedback can revise earlier requests.',
        ...await asksSaid(graph, asks),
      ].join('\n'),
      `Before you ship, reread the task, comments and session knocks with \`yak graph query '${feedback}' --json\`. Check each requested outcome against the result, including behavior the work should carry forward.`,
    ].filter(Boolean).join('\n\n')
    return await spelled(graph, brief)
  }))
}

export let continuing = async (
  graph: Graph,
  session: string,
): Promise<string[]> =>
  await briefs(
    graph,
    session,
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
    if (b.entity.eid == current || b.prompt || b.task_context) return []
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
