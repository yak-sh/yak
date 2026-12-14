// The tools a native session manages its own context with (@yaks/session
// `contextTools`), as the model reads them. A copy, so a session starts without
// waiting on yak; ./tools_test.ts holds it to what yak declares.
export let TOOLS = [
  {
    name: 'drop',
    description:
      "Say which lines of your context you no longer need, and they leave it at the next moment that costs no extra cache: a finished tool call with its result (a screenshot or a long answer you have finished with), named by the call's id, or a worker's report by its line id. They stay in your context until then. The line stays in the graph, and a dropped result is read again with result_query by the line id this answers. A person's words, your own replies and calls still running stay.",
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'call ids, or line ids',
        },
      },
      required: ['ids'],
    },
  },
  {
    name: 'summarize',
    description:
      "Replace a stretch of your context with your own summary of it: every line from `from` through `through`, the person's words, your replies, and calls with their results alike. Name each end by a call's id, as each result names it; without `from`, the stretch starts at the oldest line you still have, and without `through`, it runs through your newest finished call. The lines leave your context at the next moment that costs no extra cache, and this call, holding your summary, stays where you made it. Write the summary to work from: what was asked, decided and found, and any id or detail you may need again. `expand` with this call's id reads the lines again.",
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'a call id, or a line id' },
        through: { type: 'string', description: 'a call id, or a line id' },
        summary: {
          type: 'string',
          description: 'what stands in for the lines',
        },
      },
      required: ['summary'],
    },
  },
  {
    name: 'expand',
    description:
      'Read again the lines one of your summaries stands in for, named by its summarize call id. They come back as this answer, in the order they were said; your context before it is left as it is.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'a summarize call id' },
      },
      required: ['id'],
    },
  },
]
