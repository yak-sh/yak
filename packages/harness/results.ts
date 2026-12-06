/** Narrow snapshots at the harness door; direct tool calls return complete data. */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { outputValue } from '@yaks/context'
import { jqOver, jqRegex } from '@yaks/context/result'
import type { Tool } from '@yaks/session'
import { ToolError } from '@yaks/session'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

export let resultTool = (g: Graph): Tool => ({
  name: 'result_query',
  title: 'Query kept result',
  step: {
    doing: 'Looking through an earlier answer…',
    done: 'Looked through an earlier answer',
    icon: 'look',
  },
  description:
    'Run a jq filter against a complete tool result kept by id, or a result line by its id. The filter runs on the whole kept answer, not on its rows: a graph answer is {"result": [rows]}, so .result[:3] gives the first three rows, where .[:3] fails. Returns {values: [...]} for the jq output stream. Third-party MCP replies retain .structuredContent and .content. Plain text is a jq string.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      query: { type: 'string', description: jqRegex },
    },
    required: ['id', 'query'],
  },
  readOnly: true,
  run: async ({ id, query }) => {
    let [row] = await g.get([String(id)], [
      'context_output',
      'result',
      'content',
    ])
    let output = row?.context_output as Comp | undefined
    let result = row?.result as Comp | undefined
    // A kept answer, or a result line itself (one a session dropped).
    let value = output && !output.reader
      ? outputValue(String(output.body))
      : result
      ? result.value ?? outputValue(String(comp(row!, 'content')?.body ?? ''))
      : undefined
    if (value === undefined) {
      throw new ToolError('result', 'Kept result unavailable')
    }
    try {
      let values = jqOver(String(query), value)
      return JSON.stringify({ values })
    } catch (error) {
      throw new ToolError('query', (error as Error).message)
    }
  },
})
