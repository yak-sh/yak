/** Narrow snapshots at the harness door; direct tool calls return complete data. */
import { valueTools } from '@yaks/blob'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { outputBody, outputValue } from '@yaks/context'
import { jqOver, jqRegex } from '@yaks/context/result'
import { line, sub } from '@yaks/query'
import { expiredNote } from '@yaks/tools/expired'
import type { Tool } from '@yaks/session'
import { ToolError, transcriptSegments, within } from '@yaks/session'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

// The call a provider's id names (`toolu_...`, the id a model sees over each
// result) in the caller's own transcript, the ancestors it was forked from
// included. Read a session at a time, so it never scans every call kept.
let callNamed = async (
  g: Graph,
  id: string,
  session?: Eid,
): Promise<Bundle | undefined> => {
  if (!session || !g.vocab.comp('call')) return
  for (let s of (await transcriptSegments(g, session)).reverse()) {
    let [call] = await g.read(
      line`${
        sub(within(s))
      }&.call.id=${id}&.order=-entry.seq&.limit=1&.fields=call.id`,
    )
    if (call) return call
  }
}

let answerOf = async (g: Graph, call: Eid): Promise<Bundle | undefined> => {
  let [found] = await g.read(
    line`.result.call=${call}&.limit=1&.fields=result.call`,
  )
  return found &&
    (await g.get([found.entity.eid], [
      'result',
      'content',
      ...g.vocab.comp('expired') ? ['expired'] : [],
    ]))[0]
}

/** What `id` names to the session asking: an entity, or a call of its
 * transcript by the provider's id. A call or a result line carries the whole
 * answer as `context_output{body}`, the text its kept copy holds. */
export let namedRow = async (
  g: Graph,
  id: string,
  session?: Eid,
): Promise<Bundle | undefined> => {
  let [own] = await g.get([id])
  let known = own && Object.keys(own).some((k) => k != 'entity')
  let row = known ? own : await callNamed(g, id, session)
  if (!row || row.context_output) return row
  let result = row.result
    ? row
    : row.call
    ? await answerOf(g, row.entity.eid)
    : undefined
  return result
    ? {
      ...row,
      result: result.result,
      ...result.expired ? { expired: result.expired } : {},
      context_output: { source: result.entity.eid, body: outputBody(result) },
    }
    : row
}

/** The bounded text readers (@yaks/blob), each address read by
 * {@link namedRow}. */
export let valueReaders = (g: Graph): Tool[] =>
  valueTools(() => Promise.resolve(undefined)).map((tool, i) => ({
    ...tool,
    run: (args, context) =>
      valueTools((id) => namedRow(g, id, context?.session))[i].run(args),
  }))

export let resultTool = (g: Graph): Tool => ({
  name: 'result_query',
  title: 'Query kept result',
  step: {
    doing: 'Looking through an earlier answer…',
    done: 'Looked through an earlier answer',
    icon: 'look',
  },
  description:
    'Run a jq filter against a complete tool result, by the id its preview names, the id of the call that made it, or the id of its line. The filter runs on the whole kept answer, not on its rows: a graph answer is {"result": [rows]}, so .result[:3] gives the first three rows, where .[:3] fails. Returns {values: [...]} for the jq output stream. Third-party MCP replies retain .structuredContent and .content. Plain text is a jq string.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      query: { type: 'string', description: jqRegex },
    },
    required: ['id', 'query'],
  },
  readOnly: true,
  run: async ({ id, query }, context) => {
    let row = await namedRow(g, String(id), context?.session)
    let gone = row && expiredNote(row)
    if (gone) throw new ToolError('result', gone)
    let output = comp(row ?? { entity: { eid: '' } }, 'context_output')
    if (!output || output.reader) {
      throw new ToolError(
        'result',
        row?.call
          ? 'That call has no result yet'
          : 'Kept result unavailable: pass the id over the result, or the one its preview names',
      )
    }
    let value = comp(row!, 'result')?.value ?? outputValue(String(output.body))
    try {
      let values = jqOver(String(query), value)
      return JSON.stringify({ values })
    } catch (error) {
      throw new ToolError('query', (error as Error).message)
    }
  },
})
