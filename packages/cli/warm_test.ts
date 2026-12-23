/// <reference lib="deno.ns" />
// A command asked of the server running over its graph: @yaks/mcp's own door,
// addressed as `yak serve` addresses it, is this client's `fetch`, so the
// replies are the ones a server sends, and no server listens.

import { equal, ok, test, throws } from '@yaks/testing'
import { addressed } from '@yaks/api/tools'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { idDoc, idKeywords } from '@yaks/id'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { registry, toolsDoc } from '@yaks/tools'
import { measure, measuring } from '@yaks/tools/measurements'
import { slow } from './slow.ts'
import { loadVocab } from '@yaks/vocab'
import type { Ctx } from './run.ts'
import type { Declared } from './words.ts'
import { warm } from './warm.ts'

let vocab = loadVocab([
  { ...kernelDoc, label: '@yaks/kernel' },
  { ...idDoc, label: '@yaks/id' },
  { ...docDoc, label: '@yaks/doc' },
  { ...taskDoc, label: '@yaks/task' },
  { ...toolsDoc, label: '@yaks/tools' },
], [kernelKeywords, idKeywords])

let DB = '/box/yak.db'
// The config this command line reads: the server's plugins, whose own words
// and views the answer is drawn with.
let config = {
  db: DB,
  plugins: [
    '@yaks/kernel',
    '@yaks/id',
    '@yaks/doc',
    '@yaks/task',
    '@yaks/tools',
  ],
}
let query = { name: 'graph_query', readOnly: true } as Declared
let write = { name: 'graph_apply' } as Declared

type Fetch = (request: Request) => Response | Promise<Response>

// A server over a graph holding one task, serving `served` (undefined: one
// from before servers said which file they serve).
// A server that draws its own text (`yak serve`'s views) draws `drawn`.
let server = async (
  served?: string,
  text?: (answer: unknown[]) => Promise<string>,
): Promise<Fetch> => {
  let g = graph({ storage: ram(vocab, { number: true }), vocab })
  await g.apply([{
    entity: { eid: '$a' },
    doc: { title: 'Fix it' },
    task: {},
  }])
  let door = mcp({ graph: g, authenticate: () => null, text })
  return served ? addressed(door, served) : door
}

// One command line asked of `fetch`, as a session or a keyboard: its exit
// code (undefined where it was left to this process) and what it printed.
let asked = async (
  fetch: Fetch,
  declared = query,
  args: Record<string, unknown> = { q: '.task&*' },
  more: Partial<Ctx> = { via: crypto.randomUUID() },
) => {
  let home = Deno.makeTempDirSync()
  let said: string[] = []
  let sent: string[] = []
  try {
    let c: Ctx = {
      host: 'yaks.app',
      duties: false,
      json: false,
      tui: false,
      help: false,
      state: home,
      ask: () => Promise.reject(new Error('asked yaks.app')),
      reads: { file: () => '', stdin: () => '' },
      out: (line) => said.push(line),
      note: (line) => said.push(line),
      all: () => Promise.resolve([]),
      held: () => Promise.resolve({ here: [] }),
      page: () => Promise.resolve(''),
      ...more,
    }
    let code = await warm(c, config, declared, args, async (request) => {
      sent.push((await request.clone().json()).method)
      return fetch(request)
    })
    return { code, said: said.join('\n'), sent }
  } finally {
    Deno.removeSync(home, { recursive: true })
  }
}

test('the server for this graph answers a command, drawn as a local one is', async () => {
  let { code, said } = await asked(await server(DB))
  equal(code, 0)
  ok(/^T-\d+ Fix it open$/.test(said), said)
})

test('a server that could not have run it leaves the command here', async () => {
  let down: Fetch = () => Promise.reject(new TypeError('connection refused'))
  for (
    let [why, fetch, args] of [
      ['nothing listens', down],
      ['another graph', await server('/scratch/copy.db')],
      ['too old to say', await server()],
      ['an unknown tool', await server(DB), {}],
    ] as const
  ) {
    let declared = args ? { ...query, name: 'tool_from_tomorrow' } : query
    equal((await asked(fetch, declared, args)).code, undefined, why)
  }
})

test('a command-line tool declared served runs there for a command, and for no other client', async () => {
  let ran = 0
  let tool = (name: string, served?: boolean) => ({
    name,
    description: name,
    surfaces: ['cli' as const],
    served,
    readOnly: true,
    run: () => (ran++, []),
  })
  let door = mcp({
    graph: graph({ storage: ram(vocab), vocab }),
    authenticate: () => null,
    registry: registry([{
      name: 'local',
      tools: [tool('tidy', true), tool('tail')],
    }]),
  })
  let fetch = addressed(door, DB)
  let declared = (name: string) => ({ name, readOnly: true }) as Declared
  equal((await asked(fetch, declared('tidy'), {})).code, 0)
  equal((await asked(fetch, declared('tail'), {})).code, undefined)
  equal(ran, 1)
  let rpc = async (method: string, params = {}) =>
    await (await door(
      new Request('http://x/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    )).json()
  equal((await rpc('tools/list')).result.tools, [])
  equal((await rpc('tools/call', { name: 'tidy' })).error.code, -32602)
  equal(ran, 1)
})

test('a warm command carries measurements back without changing the answer', async () => {
  let door = addressed(
    mcp({
      graph: graph({ storage: ram(vocab), vocab }),
      authenticate: () => null,
      text: () => Promise.resolve('ordinary answer'),
      registry: registry([{
        name: 'local',
        tools: [{
          name: 'measured',
          description: 'Measured',
          readOnly: true,
          surfaces: ['cli'],
          served: true,
          run: async () => {
            await Promise.resolve()
            measure('transcript_entries', 42)
            return []
          },
        }],
      }]),
    }),
    DB,
  )
  let declared = { name: 'measured', readOnly: true } as Declared
  let sent: unknown[] = []
  let at = [0, 1001]
  let answer = await slow(
    declared.name,
    {},
    () => asked((request) => measuring({}, () => door(request)), declared, {}),
    (_name, _ms, measurements) => Promise.resolve(void sent.push(measurements)),
    () => at.shift()!,
  )
  equal(answer.code, 0)
  equal(answer.said, 'ordinary answer')
  equal(sent, [{ transcript_entries: 42 }])
})

test('a write typed with no session, or a tool another role runs, is never sent', async () => {
  let fetch = await server(DB)
  let typed = await asked(fetch, write, { bundles: [] }, { via: undefined })
  equal([typed.code, typed.sent], [undefined, []])
  let serve = { ...query, roles: ['web'] } as Declared
  equal((await asked(fetch, serve)).sent, [])
  equal((await asked(fetch, query, {}, { tui: true })).sent, [])
})

test('a call lost after it was sent is an error, never run again here', async () => {
  let fetch = await server(DB)
  let lost: Fetch = async (request) => {
    let { method } = await request.clone().json()
    if (method == 'tools/call') throw new TypeError('connection reset')
    return fetch(request)
  }
  await throws(() => asked(lost), 'connection reset')
})

test("an answer for no terminal is the server's own text, and one for a terminal or as data is not", async () => {
  let fetch = await server(
    DB,
    (answer) => Promise.resolve(`${answer.length} drawn there`),
  )
  equal((await asked(fetch)).said, '1 drawn there')
  let via = crypto.randomUUID()
  let tty = { columns: 80, write: () => {} }
  for (let more of [{ via, tty }, { via, json: true }]) {
    let { said } = await asked(fetch, query, undefined, more)
    ok(!said.includes('drawn there'), said)
  }
})

test('a check whose own answer fails exits 1, and one that passes 0', async () => {
  let fetch = await server(DB)
  let check = {
    name: 'sweep_check',
    verb: 'check',
    readOnly: true,
  } as Declared
  // The server's reply to the call, as @yaks/mcp sends a check's answer.
  let answering = (level?: string): Fetch => async (request) => {
    let { id, method } = await request.clone().json()
    let sent = await fetch(request)
    if (method != 'tools/call') return sent
    let found = level ? { finding: { level } } : {}
    let result = [{ entity: { eid: 'c' }, ...found, content: { body: 'ok' } }]
    let reply = { content: [], structuredContent: { result } }
    let body = JSON.stringify({ jsonrpc: '2.0', id, result: reply })
    return new Response(body, { headers: sent.headers })
  }
  for (let [level, code] of [['fail', 1], ['warn', 0], [undefined, 0]]) {
    equal((await asked(answering(level as string), check, {})).code, code)
  }
  equal((await asked(answering('fail'), query)).code, 0)
})

test('a warm refusal uses the CLI boundary even with drawn text requested', async () => {
  let faults: string[][] = []
  let show = { name: 'graph_show', readOnly: true } as Declared
  let { code, said } = await asked(
    await server(DB, () => Promise.resolve('drawn answer')),
    show,
    {},
    { refused: (message, code) => faults.push([message, code]) },
  )
  equal([code, said], [1, ''])
  equal(faults, [['graph_show: Give at least one id.', 'arguments']])
})
