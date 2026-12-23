// What a server hears of the refusals it answers: those its runner gives,
// and those made before any runner, each once.
import { equal, test } from '@yaks/testing'
import type { Tool } from '@yaks/graph'
import type { Refusal } from '@yaks/tools'
import { server } from './server.ts'
import { shopGraph } from './testing.ts'

let echo: Tool = {
  name: 'echo',
  description: 'Say a body back',
  inputSchema: {
    type: 'object',
    properties: { body: { type: 'string' } },
    required: ['body'],
  },
  readOnly: true,
  run: () => [],
}
let heard: [string, string | undefined, string][] = []
let told: unknown[] = []
let settled: [string, string][] = []
let started: string[] = []
let mcp = server({
  graph: shopGraph(),
  tools: [echo],
  core: false,
  refused: (r: Refusal, call, tool) => {
    heard.push([r.code, tool, call.entity.eid])
  },
  report: (e) => told.push(e),
  roster: (_, { call }) => {
    started.push(call.entity.eid)
    return undefined
  },
  settled: ({ call }, outcome) => {
    settled.push([call.entity.eid, outcome.state])
  },
})
let id = 0
let asked = async (params: unknown) => {
  heard.length = 0
  told.length = 0
  settled.length = 0
  started.length = 0
  await mcp.answer(
    { jsonrpc: '2.0', id: ++id, method: 'tools/call', params } as never,
    'legacy',
  )
  return heard.map(([code, tool]) => [code, tool])
}

test('each refusal of a tool call is heard once, with its code and tool', async () => {
  for (
    let [params, said] of [
      [{ name: 'nope', arguments: {} }, ['tool', 'nope']],
      [{ name: 'echo', arguments: 'body' }, ['arguments', 'echo']],
      [{ name: 'echo', arguments: {} }, ['arguments', 'echo']],
    ] as const
  ) {
    equal(await asked(params), [[...said]], JSON.stringify(params))
    equal(settled, [[heard[0][2], 'refused']])
    equal(told, [])
  }
})

test('an unknown tool suggests listed tools and keeps the retry warning', async () => {
  let names = ['book_list', 'book_add', 'books_list']
  let hidden = names.at(-1)!
  let refusals: string[] = []
  let door = server({
    graph: shopGraph(),
    core: false,
    tools: names.map((name) => ({ ...echo, name })),
    only: names.filter((name) => name != hidden),
    refused: (r) => {
      refusals.push(r.said)
    },
    advise: () => 'Stop retrying this call.',
  })
  let { reply } = await door.answer({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: hidden, arguments: {} },
  }, 'legacy')
  equal(reply, {
    jsonrpc: '2.0',
    id: 1,
    error: {
      code: -32602,
      data: {
        'yak.sh/refusalCommands': [
          { start: 5, end: 15, name: 'books_list', args: undefined },
          { start: 30, end: 39, name: 'book_list', args: undefined },
        ],
      },
      message: 'Tool books_list not found\n' +
        'Try book_list. Call tools/list for the full list.\n' +
        'Stop retrying this call.',
    },
  })
  equal(refusals, ['Tool books_list not found'])
})

test('a name callers guess for a tool is answered with that tool', async () => {
  let door = server({
    graph: shopGraph(),
    core: false,
    tools: [echo, { ...echo, name: 'command', guessed: ['api_call'] }],
  })
  let { reply } = await door.answer({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'api_call', arguments: {} },
  }, 'legacy')
  equal(
    (reply as { error: { message: string } }).error.message,
    'Tool api_call not found\nTry command. Call tools/list for the full list.',
  )
})

test('a call to a read-only tool tells the door it only reads', async () => {
  let told = 0
  let tools: Tool[] = [echo, { ...echo, name: 'save', readOnly: false }]
  let door = server({
    graph: shopGraph(),
    tools,
    core: false,
    reading: () => told++,
  })
  let said = []
  for (let name of ['echo', 'save']) {
    told = 0
    await door.answer({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { body: 'hi' } },
    } as never, 'legacy')
    said.push(told)
  }
  equal(said, [1, 0])
})

test('an answered call is heard by nobody', async () => {
  equal(await asked({ name: 'echo', arguments: { body: 'hi' } }), [])
  equal(started.length, 1)
  equal(settled, [[started[0], 'returned']])
})
