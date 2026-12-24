/// <reference lib="deno.ns" />
// A server's answer, shown: the same views a local graph's answer goes
// through, drawn with the vocabulary the server reports and the views of the
// packages it names. @yaks/mcp's own HTTP door is this client's `fetch`, so
// the replies are the ones a server sends.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { idDoc } from '@yaks/id'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { runs as taskRuns } from '@yaks/task/tools'
import { toolsIn } from '@yaks/vocab/tools'
import { toolsDoc } from '@yaks/tools'
import { registryOf } from '@yaks/tools/registry'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { cli } from './run.ts'
import { loadVocab } from '@yaks/vocab'
import { doorUrl, rpc } from './rpc.ts'
import { commands, printed, rosterOf } from './platform.ts'
import type { Result } from './roster.ts'
import type { Ctx } from './run.ts'
import { cached } from './store.ts'
import { spelling } from './tool.ts'

// A server's graph as a host composes one: each document stamped with the
// package that declared it, including a server-only package with no local views.
let vocab = loadVocab([
  { ...kernelDoc, label: '@yaks/kernel' },
  { ...idDoc, label: '@yaks/id' },
  { ...docDoc, label: '@yaks/doc' },
  { ...taskDoc, label: '@yaks/task' },
  { ...toolsDoc, label: '@yaks/tools' },
  {
    label: new URL('../../workers/yak/app', import.meta.url).pathname,
    $defs: {
      space: {
        component: true,
        type: 'object',
        properties: { slug: { type: 'string' } },
      },
    },
  },
], [kernelKeywords])

// One command line against a server holding two tasks, one of them done, with
// the tool list cached in a scratch directory this test takes away.
let asking = async (
  go: (
    c: Ctx,
    call: (name: string, args?: object) => Promise<string>,
  ) => Promise<void>,
  roster?: NonNullable<Parameters<typeof mcp>[0]['roster']>,
) => {
  let home = Deno.makeTempDirSync()
  try {
    let g = graph({ storage: ram(vocab, { number: true }), vocab })
    await g.apply([
      { entity: { eid: '$a' }, doc: { title: 'Fix the bar' }, task: {} },
      {
        entity: { eid: '$b' },
        doc: { title: 'Ship it' },
        task: {},
        completed: {},
      },
    ])
    let door = mcp({ graph: g, authenticate: () => null, roster })
    let ask = rpc({ url: doorUrl('tasks.test'), fetch: (r) => door(r) })
    let said: string[] = []
    let c: Ctx = {
      host: 'tasks.test',
      duties: false,
      json: false,
      tui: false,
      help: false,
      state: home,
      ask,
      reads: { file: () => '', stdin: () => '' },
      out: (line) => said.push(line),
      note: (line) => said.push(line),
      all: () => Promise.resolve([]),
      held: () => Promise.resolve({ here: [] }),
      page: () => Promise.resolve(''),
    }
    let call = async (name: string, args = {}) => {
      said.length = 0
      let roster = await rosterOf(c.host, ask, home)
      let result = await ask('tools/call', { name, arguments: args })
      // Drawn as the server listed the tool, as a command made of it draws.
      let listed = roster.tools.find((t) => t.name == name)!
      await printed(c, roster, name, result as Result, args, {
        readOnly: listed.annotations?.readOnlyHint,
        page: spelling(listed).page,
      })
      return said.join('\n')
    }
    await go(c, call)
  } finally {
    Deno.removeSync(home, { recursive: true })
  }
}

test('a server’s answer is drawn through its packages’ views', async () => {
  await asking(async (c, call) => {
    let lines = (await call('graph_query', { q: '.task&*' })).split('\n')
      .sort()
    assertEquals(lines.length, 2)
    assert(/^T-\d+ Fix the bar open$/.test(lines[0]), lines.join('\n'))
    assert(/^T-\d+ Ship it done$/.test(lines[1]), lines.join('\n'))
    // The vocabulary is asked once and kept beside the tool list.
    assertEquals(
      (await cached(c.host, c.state))?.vocab?.$defs?.task?.label,
      '@yaks/task',
    )
  })
})

test('a server notice is appended to a rendered CLI tool result', async () => {
  let line = 'Support answered your thread.'
  await asking(async (c, call) => {
    let text = await call('graph_query', { q: '.completed&*' })
    assert(
      /^T-\d+ Ship it done\nSupport answered your thread\.$/.test(text),
      text,
    )
    c.json = true
    let json = JSON.parse(await call('graph_query', { q: '.completed&*' }))
    assertEquals(json.said, line)
    assertEquals(json.result.length, 1)
  }, () => ({ line }))
})

test('a list of one is a line, and a page tool’s lone entity a page', async () => {
  await asking(async (c, call) => {
    let line = await call('graph_query', { q: '.completed&*' })
    assert(/^T-(\d+) Ship it done$/.test(line), line)
    let said = await c.ask('tools/call', {
      name: 'graph_query',
      arguments: { q: '.completed&*' },
    }) as { structuredContent: { result: { entity: { eid: string } }[] } }
    let [done] = said.structuredContent.result
    let page = await call('graph_show', { ids: [done.entity.eid] })
    assert(/^task T-\d+ done\n\nShip it\n/.test(page), page)
  })
})

test('a count is answered as its value', async () => {
  await asking(async (_c, call) => {
    assertEquals(
      await call('graph_query', { q: '.task&.count' }),
      '{"count":2}',
    )
    assertEquals(
      await call('graph_query', { q: '.task', filters: ['.completed&.count'] }),
      '{"count":1}',
    )
  })
})

test('an answer that is not entities prints as the text it came as', async () => {
  await asking(async (_c, call) => {
    let schema = await call('graph_schema')
    assert(schema.includes('task'), schema)
    assert(!schema.startsWith('{'), schema)
  })
})

test('prepared views fail only for an entity drawing that needs them', async () => {
  let vocab = { $defs: {} }
  let preparations = 0
  let [command] = commands({
    tools: [{
      name: 'probe',
      outputSchema: { properties: { result: { type: 'array' } } },
    }],
    vocab,
  }, () => {
    preparations++
    return Promise.reject(new Error('broken views'))
  })
  let said: string[] = []
  let entity = {
    structuredContent: { result: [{ entity: { eid: 'test' } }] },
  }
  let run = async (reply: Result, json = false) => {
    let c: Ctx = {
      host: 'tasks.test',
      duties: false,
      json,
      tui: false,
      help: false,
      ask: () => Promise.resolve(reply),
      reads: { file: () => '', stdin: () => '' },
      out: (line) => said.push(line),
      note: (line) => said.push(line),
      all: () => Promise.resolve([]),
      held: () => Promise.resolve({ here: [] }),
      page: () => Promise.resolve(''),
    }
    said.length = 0
    return await command.run!({}, c)
  }
  assertEquals(await run(entity, true), 0)
  assertEquals(preparations, 0)
  assertEquals(JSON.parse(said[0]), entity.structuredContent)
  assertEquals(await run({ content: [{ type: 'text', text: 'plain' }] }), 0)
  assertEquals(said, ['plain'])
  assertEquals(
    await run({
      isError: true,
      content: [{ type: 'text', text: 'tool failed' }],
    }),
    1,
  )
  assertEquals(said, ['tool failed'])
  await assertRejects(() => run(entity), Error, 'broken views')
  assertEquals(preparations, 3)
})

test('MCP and CLI spell suggested commands without rewriting the query', async () => {
  let q = `.doc.title="store_inspect(space: 'acme')"`
  let g = graph({ storage: ram(vocab), vocab })
  let registry = registryOf([{
    name: 'graph_query',
    noun: 'graph',
    verb: 'query',
    readOnly: true,
    description: 'Query rows',
    example: '--q .task',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    run: () => {
      throw new CallError(
        'Unknown',
        `Bad query: ${q}`,
        refusalWords(
          'For trash, use ',
          commandRef('store_inspect', { space: 'acme', app: 'my app' }),
          '.',
        ),
      )
    },
  }, {
    name: 'store_inspect',
    noun: 'trash',
    verb: 'inspect',
    readOnly: true,
    description: 'Inspect trash',
    run: () => [],
  }])
  let door = mcp({ graph: g, registry, authenticate: () => null })
  let ask = rpc({ url: doorUrl('tasks.test'), fetch: (r) => door(r) })
  let response = await ask('tools/call', {
    name: 'graph_query',
    arguments: { q },
  }) as Result
  assertEquals(response.isError, true)
  let mcpText = response.content?.[0]?.text ?? ''
  assert(mcpText.startsWith(`graph_query: Bad query: ${q}`), mcpText)
  assert(
    mcpText.includes('store_inspect(space: "acme", app: "my app")'),
    mcpText,
  )
  let roster = await ask('tools/list') as {
    tools: Parameters<typeof commands>[0]['tools']
  }
  let notes: string[] = []
  let exit = await cli(commands(roster), {
    argv: ['query', 'graph', '--q', q],
    host: 'tasks.test',
    ask,
    env: () => undefined,
    note: (line) => notes.push(line),
  })
  let cliText = notes.join('\n')
  assertEquals(exit, 1)
  assert(cliText.startsWith(`yak query graph: Bad query: ${q}`), cliText)
  assert(
    cliText.includes("yak trash inspect --space=acme --app='my app'"),
    cliText,
  )
  assert(cliText.includes('Usage: yak query graph'), cliText)
  assert(cliText.includes('Example: yak query graph --q .task'), cliText)
})

test('a task command missing its title shows its usage and example', async () => {
  let run = taskRuns()
  let registry = registryOf(
    toolsIn(taskDoc).filter((t) => t.name == 'task_new')
      .map((t) => ({ ...t, run: run[t.name!]! })),
  )
  let door = mcp({
    graph: graph({ storage: ram(vocab), vocab }),
    registry,
    authenticate: () => null,
  })
  let ask = rpc({ url: doorUrl('tasks.test'), fetch: (r) => door(r) })
  let roster = await ask('tools/list') as {
    tools: Parameters<typeof commands>[0]['tools']
  }
  let notes: string[] = []
  let exit = await cli(commands(roster), {
    argv: ['task', 'new'],
    host: 'tasks.test',
    ask,
    env: () => undefined,
    note: (line) => notes.push(line),
  })
  let said = notes.join('\n')
  assertEquals(exit, 1)
  assert(said.startsWith('yak task new: Supply title'), said)
  assert(said.includes('Usage: yak task new [title]'), said)
  assert(said.includes("Example: yak task new 'Fix the login page'"), said)
  assert(!said.includes('task_new'), said)
})

test('an unknown remote command suggests CLI commands without MCP syntax', async () => {
  let g = graph({ storage: ram(vocab), vocab })
  let registry = registryOf([{
    name: 'book_list',
    noun: 'book',
    verb: 'list',
    description: 'List books',
    readOnly: true,
    run: () => [],
  }])
  let door = mcp({ graph: g, registry, authenticate: () => null })
  let ask = rpc({ url: doorUrl('tasks.test'), fetch: (r) => door(r) })
  let notes: string[] = []
  let code = await cli([{
    name: 'books_list',
    noun: 'books',
    verb: 'list',
    description: 'List books',
    run: async () => {
      await ask('tools/call', { name: 'books_list', arguments: {} })
      return 0
    },
  }], {
    argv: ['books', 'list'],
    host: 'tasks.test',
    ask,
    env: () => undefined,
    note: (line) => notes.push(line),
  })
  assertEquals(code, 1)
  let text = notes.join('\n')
  assert(text.includes('yak books list'), text)
  assert(text.includes('yak book list'), text)
  assert(!text.includes('books_list'), text)
  assert(!text.includes('tools/list'), text)
})
