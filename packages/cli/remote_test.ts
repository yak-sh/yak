import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { equal, test } from '@yaks/testing'
import { integrationEid } from '@yaks/connections'
import { secretEid } from '@yaks/secrets'
import { mint } from '@yaks/graph/identity'
import { compose } from './host.ts'
import { cli } from './run.ts'
import { feedbackCommand } from './feedback.ts'
import { pinned } from './release.ts'
import { rpc } from './rpc.ts'

test('host delivery reads its configured owner and vault for HTTP and MCP', async () => {
  let owner = crypto.randomUUID()
  let host = await compose(
    {
      db: ':memory:',
      person: owner,
      plugins: [
        '@yaks/kernel',
        '@yaks/provenance',
        '@yaks/effects',
        '@yaks/secrets',
        '@yaks/connections',
      ],
    },
    ['graph'],
    undefined,
    { process: false },
  )
  let explicit = Deno.env.get('YAKS_TOKEN')
  let fetcher = globalThis.fetch
  let requests: Request[] = []
  Deno.env.delete('YAKS_TOKEN')
  globalThis.fetch = ((url, options) => {
    requests.push(new Request(url, options))
    return Promise.resolve(
      Response.json({
        jsonrpc: '2.0',
        id: 1,
        result: { structuredContent: { result: [] } },
      }),
    )
  }) as typeof fetch
  try {
    for (let integration of ['https://bound.test/mcp', 'yaks.app']) {
      let name = `connection:${integration}`
      await host.graph.apply([
        {
          entity: { eid: integrationEid(integration) },
          integration: {
            name: integration,
            hosts: [integration == 'yaks.app' ? 'yaks.app' : 'bound.test'],
          },
        },
        {
          entity: { eid: secretEid(name) },
          connection: {
            owner,
            integration,
            account: 'selected@example.test',
          },
          secret: { name, value: 'fixture-handle' },
        },
      ], { trusted: true })
      await host.vault.seal(secretEid(name), {
        handle: 'fixture-handle',
        value: 'bound-fixture',
      })
    }
    await host.readJson!('https://bound.test/visualize/anatomy')
    await host.remote!('builder_build', { builder: 'remote', app: 'app' }, {
      as: 'selected',
    })
    equal(requests.map((r) => r.headers.get('authorization')), [
      'Bearer bound-fixture',
      'Bearer bound-fixture',
    ])
    equal(requests.map((r) => new URL(r.url).pathname), [
      '/visualize/anatomy',
      '/mcp',
    ])
  } finally {
    globalThis.fetch = fetcher
    if (explicit) Deno.env.set('YAKS_TOKEN', explicit)
    await host.close()
  }
})

test('local CLI and MCP send feedback to the public support door', async () => {
  let host = await compose(
    {
      db: ':memory:',
      plugins: ['@yaks/kernel', '@yaks/tools', '@yaks/api', '@yaks/mcp'],
    },
    ['graph', 'web'],
    undefined,
    { process: false },
  )
  let explicit = Deno.env.get('YAKS_TOKEN')
  let fetcher = globalThis.fetch
  let requests: Request[] = []
  Deno.env.delete('YAKS_TOKEN')
  globalThis.fetch = (url, options) => {
    requests.push(new Request(url, options))
    return Promise.resolve(Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          said: 'Support answered an earlier thread.',
          result: [{
            entity: { eid: '$said' },
            content: { body: 'Your report was kept.' },
            output: { value: { thread: 'support-thread' } },
          }],
        },
      },
    }))
  }
  try {
    let words = 'Please add a task export.'
    let out: string[] = []
    equal(
      await cli([feedbackCommand], {
        argv: [
          '--config',
          '/nonexistent-yak-feedback-test.json',
          'feedback',
          words,
        ],
        via: '',
        out: (text) => out.push(text),
      }),
      0,
    )
    equal(out, ['Your report was kept.\nSupport answered an earlier thread.'])
    let ask = rpc({ url: 'http://local/mcp', fetch: host.handler })
    let reply = await ask('tools/call', {
      name: 'feedback',
      arguments: { text: words },
    })
    let result =
      (reply.structuredContent as { result: Record<string, unknown>[] }).result
    let answer = result.find((row) => row.output)!
    equal(answer.content, { body: 'Your report was kept.' })
    equal(result.find((row) => !row.output)?.content, {
      body: 'Support answered an earlier thread.',
    })
    equal((answer.output as { value: unknown }).value, {
      thread: 'support-thread',
    })
    equal(requests.length, 2)
    for (let req of requests) {
      equal(req.url, 'https://yaks.app/mcp?auth=mixed')
      equal(req.headers.has('authorization'), false)
      equal(req.headers.has('x-via'), false)
      equal((await req.json()).params, {
        name: 'feedback',
        arguments: { text: words, yak_version: pinned['@yaks/cli'] },
      })
    }
  } finally {
    globalThis.fetch = fetcher
    if (explicit) Deno.env.set('YAKS_TOKEN', explicit)
    await host.close()
  }
})

test('the next local graph read gets knocks for its own session only', async () => {
  let host = await compose(
    {
      db: ':memory:',
      plugins: [
        '@yaks/kernel',
        '@yaks/provenance',
        '@yaks/tools',
        '@yaks/session',
        '@yaks/api',
        '@yaks/mcp',
      ],
    },
    ['graph', 'web'],
    undefined,
    { process: false },
  )
  let via = mint(), other = mint(), id = mint()
  let persona = mint()
  await host.graph.apply([
    { entity: { eid: persona } },
    { entity: { eid: via }, session: { id: 'harness-owner', persona } },
    { entity: { eid: other }, session: { id: 'harness-other', persona } },
  ])
  let state = memory()
  let explicit = Deno.env.get('YAKS_TOKEN')
  let prior = Deno.env.get('YAKS_HOME')
  let fetcher = globalThis.fetch
  let line = 'Support answered the feedback.'
  let ack = Promise.withResolvers<void>()
  let reads = 0
  let knocks = [{ id, line }]
  Deno.env.set('YAKS_TOKEN', 'fixture-credential')
  Deno.env.set('YAKS_HOME', state)
  globalThis.fetch = async (url, options) => {
    let request = new Request(url, options)
    equal(request.headers.get('authorization'), 'Bearer fixture-credential')
    equal(request.headers.get('x-via'), via)
    if (new URL(request.url).searchParams.has('knocks')) {
      if (request.method == 'GET') {
        reads++
        return Response.json({ knocks })
      }
      equal(await request.json(), { knocks: [id] })
      knocks = []
      ack.resolve()
      return new Response(null, { status: 204 })
    }
    equal((await request.json()).params.name, 'feedback')
    return Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          result: [{
            entity: { eid: '$said' },
            content: { body: 'Your report was kept.' },
            output: { value: { thread: 'support-thread', watch: true } },
          }],
        },
      },
    })
  }
  try {
    let local = (via: string) =>
      rpc({
        url: 'http://local/mcp',
        via,
        fetch: host.handler,
      })
    let caller = local('harness-owner')
    let query = async (ask: ReturnType<typeof local>) =>
      (await ask('tools/call', {
        name: 'graph_query',
        arguments: { q: '.session' },
      })).structuredContent as { said?: string }
    equal((await query(caller)).said, undefined)
    await caller('tools/call', {
      name: 'feedback',
      arguments: { text: 'The board is blank.' },
    })
    equal((await query(local(other))).said, undefined)
    equal(reads, 0)
    equal((await query(caller)).said, line)
    await ack.promise
    equal((await query(caller)).said, undefined)
    equal(reads, 2)
  } finally {
    globalThis.fetch = fetcher
    explicit
      ? Deno.env.set('YAKS_TOKEN', explicit)
      : Deno.env.delete('YAKS_TOKEN')
    prior ? Deno.env.set('YAKS_HOME', prior) : Deno.env.delete('YAKS_HOME')
    io.removeSync(state, { recursive: true })
    await host.close()
  }
})
