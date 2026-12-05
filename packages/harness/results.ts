/** Narrow snapshots at the harness door; direct tool calls return complete data. */
import type { Comp, Graph } from '@yaks/graph'
import { outputValue } from '@yaks/context'
import { jqOver, jqRegex } from '@yaks/context/result'
import type { Tool } from '@yaks/session'
import { ToolError } from '@yaks/session'

export let resultTool = (g: Graph): Tool => ({
  name: 'result_query',
  title: 'Query kept result',
  step: {
    doing: 'Looking through an earlier answer…',
    done: 'Looked through an earlier answer',
    icon: 'look',
  },
  description:
    'Run a jq filter against a complete tool result kept by id. The filter runs on the whole kept answer, not on its rows: a graph answer is {"result": [rows]}, so .result[:3] gives the first three rows, where .[:3] fails. Returns {values: [...]} for the jq output stream. Third-party MCP replies retain .structuredContent and .content. Plain text is a jq string.',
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
    let [row] = await g.get([String(id)], ['context_output'])
    let output = row?.context_output as Comp | undefined
    if (!output || output.reader) {
      throw new ToolError('result', 'Kept result unavailable')
    }
    try {
      let values = jqOver(String(query), outputValue(String(output.body)))
      return JSON.stringify({ values })
    } catch (error) {
      throw new ToolError('query', (error as Error).message)
    }
  },
})
