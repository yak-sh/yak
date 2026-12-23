/// <reference lib="deno.ns" />
// The client against a server, in one process: @yaks/mcp's own HTTP door is
// handed over as this client's `fetch`, so the JSON-RPC, the schemas and the
// results are the real ones and nothing opens a socket.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { Unauthorized as Refuse } from '@yaks/api'
import { mcp } from '@yaks/mcp'
import type { Bundle } from '@yaks/graph'
import { valueIn } from '@yaks/tools/value'
import { shopGraph } from '../mcp/testing.ts'
import { argsFor, type Reads } from './args.ts'
import { doorUrl, initialize, rpc, Unauthorized } from './rpc.ts'
import { saidBy } from './roster.ts'
import { toolHelp } from './show.ts'
import { type Listed as Tool, spelling } from './tool.ts'
import { cli, globals, via } from './run.ts'
import { YAK } from './main.ts'

let reads: Reads = { file: () => '', stdin: () => '' }

// A client of a door in this process. `signedIn: false` gives a door that
// refuses everything with the 401 an MCP server answers.
let client = (signedIn = true) => {
  let door = mcp({
    graph: shopGraph(),
    authenticate: (r: Request) => {
      if (!signedIn && !r.headers.get('authorization')) {
        throw new Refuse('sign in first')
      }
      return null
    },
  })
  return rpc({ url: doorUrl('shop.test'), fetch: (req) => door(req) })
}

let listed = async (): Promise<Tool[]> => {
  let ask = client()
  await initialize(ask)
  return (await ask('tools/list')).tools as Tool[]
}

test('a host becomes the /mcp door it names', () => {
  assertEquals(doorUrl('yaks.app'), 'https://yaks.app/mcp')
  assertEquals(doorUrl('http://localhost:8787/'), 'http://localhost:8787/mcp')
  assertEquals(doorUrl('localhost:5173'), 'http://localhost:5173/mcp')
  assertEquals(doorUrl('127.0.0.1:5173'), 'http://127.0.0.1:5173/mcp')
  assertEquals(doorUrl('[::1]:5173'), 'http://[::1]:5173/mcp')
  assertEquals(
    doorUrl('localhost.example.com'),
    'https://localhost.example.com/mcp',
  )
})

test('a line says which run it speaks for, and nothing when it is nobody', async () => {
  let seen: (string | null)[] = []
  let door = (r: Request) => {
    seen.push(r.headers.get('x-via'))
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }),
      { headers: { 'content-type': 'application/json' } },
    )
  }
  await rpc({ url: doorUrl('shop.test'), via: 's1', fetch: door })('ping')
  await rpc({ url: doorUrl('shop.test'), fetch: door })('ping')
  assertEquals(seen, ['s1', null])
})

test('the run a command line is part of is the one the environment named', () => {
  let env = (of: Record<string, string>) => (name: string) => of[name]
  assertEquals(
    via(env({ CLAUDE_CODE_SESSION_ID: 'a', TASKS_SESSION: 'b' })),
    'a',
  )
  assertEquals(via(env({ TASKS_SESSION: 'b' })), 'b')
  assertEquals(via(env({ CODEX_THREAD_ID: 'c' })), 'c')
  assertEquals(via(env({})), undefined)
})

test('the tool list is the subcommand list', async () => {
  let names = (await listed()).map((t) => t.name).sort()
  assertEquals(names, [
    'graph_apply',
    'graph_query',
    'graph_restore',
    'graph_schema',
    'graph_show',
    'graph_trash',
  ])
})

test('a tool is typed as the two words the server listed it with', async () => {
  let schema = (await listed()).find((t) => t.name == 'graph_schema')!
  let { noun, verb } = spelling(schema)
  assertEquals([noun, verb], ['graph', 'schema'])
})

test('a command line goes through the published schema and answers', async () => {
  let ask = client()
  await initialize(ask)
  let tools = (await ask('tools/list')).tools as Tool[]
  let apply = tools.find((t) => t.name == 'graph_apply')!
  let query = tools.find((t) => t.name == 'graph_query')!

  // The schema says `bundles` is an array, so the word on the line parses.
  let args = await argsFor(
    apply,
    ['--bundles', '[{"entity":{"eid":"b1"},"book":{"price":12}}]'],
    reads,
  )
  assertEquals((args.bundles as unknown[]).length, 1)
  let wrote = await ask('tools/call', { name: 'graph_apply', arguments: args })
  assertEquals(wrote.isError, undefined)

  // And a filter line rides as the string it is, JSON-looking or not.
  let said = await ask('tools/call', {
    name: 'graph_query',
    arguments: await argsFor(query, ['--q', '.book.price<20'], reads),
  })
  let { text } = saidBy(said)
  assertEquals(JSON.parse(text)[0].entity.eid, 'b1')
})

let recovery = shopGraph()
await recovery.apply([{
  entity: { eid: 'saved-book' },
  doc: { title: 'Saved book' },
  book: { price: 12 },
}])
await recovery.apply([{ entity: { eid: 'saved-book' }, $delete: true }])
let recoveryDoor = mcp({ graph: recovery })
let recoveryAsk = rpc({
  url: doorUrl('shop.test'),
  fetch: (request) => recoveryDoor(request),
})
await initialize(recoveryAsk)
let recoveryTools = (await recoveryAsk('tools/list')).tools as Tool[]

test('trash and restore command lines use their published schemas', async () => {
  let trash = recoveryTools.find((t) => t.name == 'graph_trash')!
  let restore = recoveryTools.find((t) => t.name == 'graph_restore')!
  assertEquals(
    [trash, restore].map((tool) => {
      let { noun, verb } = spelling(tool)
      return [noun, verb]
    }),
    [['graph', 'trash'], ['graph', 'restore']],
  )
  let saved = await recoveryAsk('tools/call', {
    name: trash.name,
    arguments: await argsFor(
      trash,
      ['--ids', '["saved-book"]', '--limit', '1'],
      reads,
    ),
  })
  assertEquals(saved.isError, undefined)
  let result = saved.structuredContent as { result: Bundle[] }
  let groups = valueIn(result.result) as unknown as { id: string }[]
  assertEquals(groups.length, 1)
  let restored = await recoveryAsk('tools/call', {
    name: restore.name,
    arguments: await argsFor(restore, ['--id', groups[0].id], reads),
  })
  assertEquals(restored.isError, undefined)
  assertEquals((await recovery.get(['saved-book']))[0].doc, {
    title: 'Saved book',
  })
})

test('a tool that refused says so, and the words are what is printed', async () => {
  let graph = shopGraph()
  let door = mcp({ graph })
  let ask = rpc({ url: doorUrl('shop.test'), fetch: (req) => door(req) })
  await initialize(ask)
  let malformed = await ask('tools/call', {
    name: 'graph_apply',
    arguments: { bundles: [{ entity: {}, book: {} }] },
  })
  assertEquals(malformed.isError, true)
  assert(saidBy(malformed).text.includes('bundle 1 of 1 has no entity'))
  let home = Deno.makeTempDirSync()
  try {
    for (let check of [false, true]) {
      let said: string[] = []
      let code = await cli([], {
        ...YAK,
        argv: [
          'graph',
          'apply',
          '--bundles',
          JSON.stringify([
            { entity: { eid: 'b1' }, book: { price: 12 } },
            { entity: { eid: 'b2' }, created: { at: null } },
          ]),
          ...(check ? ['--check'] : []),
        ],
        host: 'shop.test',
        ask,
        env: (name) => name == 'YAKS_HOME' ? home : undefined,
        reads,
        out: (line) => said.push(line),
        note: (line) => said.push(line),
      })
      assertEquals(code, 1)
      assert(said.join('\n').includes('created.at is server-owned'))
      assert(said.join('\n').includes('only trusted writers'))
      assertEquals(await graph.get(['b1', 'b2']), [])
    }
  } finally {
    Deno.removeSync(home, { recursive: true })
  }
})

test('a 401 is one sentence a person can act on', async () => {
  let err = await assertRejects(() => client(false)('tools/list'), Unauthorized)
  // It names the command that signs in, as the command is spelled.
  assert(err.message.includes('`yak auth yaks.app`'), err.message)
  for (let body of ['', 'null']) {
    let ask = rpc({
      url: doorUrl('shop.test'),
      fetch: () => new Response(body, { status: 401 }),
    })
    let error = await assertRejects(() => ask('tools/list'), Unauthorized)
    assertEquals(error.message, err.message)
  }
})

test('a shaped 401 keeps the door’s refusal and remains unauthorized', async () => {
  let ask = rpc({
    url: doorUrl('shop.test'),
    fetch: () =>
      Response.json({
        error: { code: 'unauthorized', message: 'this credential has expired' },
      }, { status: 401 }),
  })
  let error = await assertRejects(() => ask('tools/list'), Unauthorized)
  assertEquals(error.message, 'this credential has expired')
})

test('help is drawn from the schema the server published', async () => {
  let query = (await listed()).find((t) => t.name == 'graph_query')!
  let help = toolHelp(query)
  assert(help.startsWith('Usage: yak graph_query --q <string>'), help)
  assert(help.includes('--limit'), help)
})

test('a reply framed as one SSE event reads the same', async () => {
  let ask = rpc({
    url: 'https://x.test/mcp',
    fetch: () =>
      Promise.resolve(
        new Response(
          'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      ),
  })
  assertEquals(await ask('tools/list'), { tools: [] })
})

test('the timing flag is the program’s, and off unless asked', () => {
  assertEquals(globals(['app_list']).timing, false)
  assertEquals(globals(['--timing', 'app_list']).rest, ['app_list'])
  assert(globals(['app_list', '--timing']).timing)
})

test('--version is the program’s only before a command names its own', () => {
  assert(globals(['--version']).version)
  let { version, rest } = globals(['command', 'app_rollback', '--version', '3'])
  assertEquals([version, rest], [false, [
    'command',
    'app_rollback',
    '--version',
    '3',
  ]])
})

test('duties run unless the command line turns them off', () => {
  assert(globals(['serve']).duties)
  assertEquals(globals(['--no-duties', 'serve']).duties, false)
  assertEquals(globals(['serve', '--no-duties']).rest, ['serve'])
})

test('YAKS_TIMING enables timing only when set to 1', () => {
  for (let value of ['1', '0', 'true', '']) {
    let env = (name: string) => name == 'YAKS_TIMING' ? value : undefined
    assertEquals(globals(['app_list'], env).timing, value == '1')
  }
  assertEquals(globals(['app_list'], () => undefined).timing, false)
})

test('the same missing argument names its command at each door', async () => {
  let ask = client()
  await initialize(ask)
  let reply = await ask('tools/call', { name: 'graph_show', arguments: {} })
  assertEquals(reply.isError, true)
  assertEquals(saidBy(reply).text, 'graph_show: Give at least one id.')
  let home = Deno.makeTempDirSync()
  try {
    for (let words of [['graph', 'show'], ['show', 'graph'], ['graph_show']]) {
      let out: string[] = [], notes: string[] = []
      let code = await cli([], {
        ...YAK,
        argv: words,
        host: 'shop.test',
        ask,
        env: (name) => name == 'YAKS_HOME' ? home : undefined,
        reads,
        out: (line) => out.push(line),
        note: (line) => notes.push(line),
      })
      let command = `yak ${words.join(' ')}`
      assertEquals([code, out], [1, []])
      assertEquals(notes.length, 1)
      assert(notes[0].startsWith(`${command}: Give at least one id.`), notes[0])
      assert(notes[0].includes(`Usage: ${command} [ids...]`), notes[0])
      assert(notes[0].includes(`Example: ${command} T-12 M-34`), notes[0])
      if (words.length == 2) assert(!notes[0].includes('graph_show'), notes[0])
    }
  } finally {
    Deno.removeSync(home, { recursive: true })
  }
})
