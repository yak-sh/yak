// Read pointers for an operator taking over from an ended session. The words
// stay in the original transcript; the listener does not load their bodies.
import type { Bundle, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import {
  absent,
  and,
  eq,
  fields,
  gt,
  limit,
  order,
  present,
  stringify,
} from '@yaks/query'
import { kinded, seqOf } from './state.ts'
import { NOT_INPUT } from './theirs.ts'

let notTyped = [
  ...new Set([
    ...NOT_INPUT,
    ...kinded(),
    'checkpoint',
    'system',
    'heard',
    'delivery',
    'intake',
  ]),
]

export let predecessor = async (
  graph: Pick<Graph, 'read' | 'vocab'>,
  session: Bundle,
): Promise<string> => {
  let eid = session.entity.eid
  let inSession = eq('entry.session', eid)
  let [summary] = await graph.read(and(
    inSession,
    present('checkpoint'),
    order('-entry.seq'),
    limit(1),
    fields('entry.seq'),
  ))
  let messages = stringify(and(
    inSession,
    ...summary ? [gt('entry.seq', seqOf(summary))] : [],
    present('content.body'),
    present('created.by.person'),
    ...notTyped.filter((name) => graph.vocab.comp(name)).map(absent),
    order('entry.seq'),
    fields('entry.seq', 'content.body'),
    limit(20),
  ))
  return [
    `Previous operator ${human(graph.vocab)(session)} (${eid}) ended.`,
    summary
      ? `Read its last compaction summary first: \`yak graph show ${summary.entity.eid} --json\`.`
      : 'No compaction summary was recorded.',
    `Then read the person’s messages in transcript order: \`yak graph query '${messages}' --json\`.`,
    'If the page is full, continue with `.after=<last entry eid>`.',
  ].join(' ')
}
