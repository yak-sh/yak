import { equal, test } from '@yaks/testing'
import { argsOf, mint, type Tool } from '@yaks/graph'
import { listing } from '@yaks/mcp'
import {
  platform as runtimePlatform,
  preparedPlatform as platform,
} from './testing.ts'
import { directoryOf, stamp } from './directory.ts'
import { operatorContext } from './operator-lent.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { compiler } from '../../packages/esbuild/testing.ts'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { coded } from './agent-code.ts'
import { reserveScript } from './script-spend.ts'
import { tallying } from '@yaks/workerd/hops'

test('remote MCP tools run in code mode while the connector keeps its published roster', async () => {
  let aparts: unknown[] = []
  let { env } = platform('mcp-code', {
    CODE_MODE: (modules, bridge, signal, running) => {
      aparts.push(running?.apart)
      return evaluate(modules, bridge, signal)
    },
    ESBUILD: compiler(),
  })
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'books', 'Books', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let ctx = await operatorContext(
    env,
    { person },
    (await dir.at(eid))!,
    () => dir,
  )
  let store = operatorMemory(), calls: unknown[] = []
  let remote: Tool = {
    name: 'Books_Print__quote',
    description: 'Quote a book',
    inputSchema: {
      type: 'object',
      properties: { pages: { type: 'number' } },
      required: ['pages'],
    },
    readOnly: true,
    run: (call) => {
      calls.push(argsOf(call))
      return [{
        entity: { eid: '$said' },
        output: { source: call.entity.eid, value: { total: 12 } },
      }]
    },
  }
  let opts = { graph: store.g, core: false as const }
  let local = { graph: store.g, person, space: eid }
  let base = listing(coded(opts, ctx, local)).map((t) => t.name)
  let reads = 0
  let connected = coded(opts, ctx, local, () => {
    reads++
    return Promise.resolve([remote])
  })
  equal(listing(connected).map((t) => t.name), base)
  equal(reads, 0)
  let code = listing(connected).find((t) => t.name == 'code_mode')!
  let run = (args: Record<string, unknown>) =>
    code.run({
      entity: { eid: mint() },
      call: { args },
    }, store.g)
  let described = await run({ search: 'Quote a book' })
  equal(reads, 1)
  let value =
    (described[0].output as { value: { tools: { path: string[] }[] } }).value
  equal(value.tools.map((t) => t.path), [['mcp', 'Books_Print__quote']])
  let result = await run({
    script:
      'let quote = await tools.mcp.Books_Print__quote({pages:32}); return quote.structuredContent.result[0].output.value',
  })
  let out =
    (result[0].output as { value: { error?: string; value: unknown } }).value
  equal(out.error, undefined)
  equal(out.value, { total: 12 })
  equal(calls, [{ pages: 32 }])
  // Its caller's object goes on answering while it computes (T-12900).
  equal(aparts, [true])
})

test('a tool a host keeps out of scripts is listed for a direct call and found by no script', async () => {
  let { env } = platform('mcp-code-unscripted', {
    CODE_MODE: evaluate,
    ESBUILD: compiler(),
  })
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'quiet', 'Quiet', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let ctx = await operatorContext(
    env,
    { person },
    (await dir.at(eid))!,
    () => dir,
  )
  let store = operatorMemory(), ran = 0
  let mint_: Tool = {
    name: 'quiet_mint',
    description: 'Mint a token',
    inputSchema: { type: 'object' },
    run: () => (ran++, []),
  }
  let opts = { graph: store.g, core: false as const, tools: [mint_] }
  let connected = coded(
    { ...opts, unscripted: new Set(['quiet_mint']) },
    ctx,
    { graph: store.g, person, space: eid },
  )
  let names = listing(connected).map((t) => t.name)
  equal(names.includes('quiet_mint'), true)
  let code = listing(connected).find((t) => t.name == 'code_mode')!
  let [said] = await code.run({
    entity: { eid: mint() },
    call: { args: { script: 'return await tools.yaks.quiet_mint({})' } },
  }, store.g)
  equal(
    (said.output as { value: { error?: string } }).value.error != null,
    true,
  )
  equal(ran, 0)
})

test('a billed script reads its reach again only after a routing write', async () => {
  let { env } = runtimePlatform('mcp-code-billed')
  env.LOADER = {} as NonNullable<typeof env.LOADER>
  env.ESBUILD = compiler()
  env.CODE_MODE = async (modules, bridge, signal, { bill } = {}) => {
    if (!bill) throw new Error('Expected a billed script')
    let hold = await reserveScript(env, bill)
    try {
      return await evaluate(modules, bridge, signal)
    } finally {
      await hold.release()
    }
  }
  let person = mint(), dir = directoryOf(env.STORE)
  let space = await dir.mint(person, 'books', 'Books', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let ctx = await operatorContext(
    env,
    { person },
    (await dir.at(space))!,
    () => dir,
  )
  let reopen = ctx.reopen!, refreshes = 0
  ctx.reopen = (fresh) => {
    if (fresh) refreshes++
    return reopen(fresh)
  }
  let store = operatorMemory(), seen: number[] = []
  let read: Tool = {
    name: 'check_reach',
    description: 'Check the reach refreshes',
    inputSchema: { type: 'object' },
    readOnly: true,
    run: () => (seen.push(refreshes), []),
  }
  let write: Tool = {
    ...read,
    name: 'rename_space',
    description: 'Rename the space',
    readOnly: false,
    run: async () => {
      await stamp(env, {
        entities: [{ entity: { eid: space }, space: { slug: 'new-books' } }],
      })
      return []
    },
  }
  await tallying(new Map(), async () => {
    let graph = store.g
    let tools = coded({ graph, core: false, tools: [read, write] }, ctx)
    let [said] = await tools.registry.get('code_mode')!.run({
      entity: { eid: mint() },
      call: {
        args: {
          script: `
        await tools.yaks.check_reach({})
        await tools.yaks.rename_space({})
        await tools.yaks.check_reach({})
        return true
      `,
        },
      },
    }, graph)
    equal(
      (said.output as { value: { error?: string; value: unknown } }).value
        .value,
      true,
    )
    equal(seen, [0, 1])
  })
})

test('a script naming an app in the reach its request read asks the directory nothing to admit it', async () => {
  let { env } = platform('mcp-code-held', {
    CODE_MODE: evaluate,
    ESBUILD: compiler(),
  })
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'held', 'Held', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(eid))!
  let ctx = await operatorContext(env, { person }, space, () => dir)
  let asked: string[] = []
  let watched = (d: typeof ctx.dir) => ({
    ...d,
    page: (
      ...a: Parameters<typeof d.page>
    ) => (asked.push('page'), d.page(...a)),
    holding: (...a: Parameters<typeof d.holding>) => (
      asked.push('holding'), d.holding(...a)
    ),
  })
  let reopen = ctx.reopen!
  ctx.dir = watched(ctx.dir)
  ctx.reopen = (fresh) => watched(reopen(fresh))
  let app = { eid: mint(), slug: 'notes', space: eid, trashed: null }
  let reach = [{
    space,
    app,
    who: { person, role: 'owner' as const },
  }] as unknown as Parameters<typeof coded>[0]['reach']
  let store = operatorMemory()
  await tallying(new Map(), async () => {
    let tools = coded({ graph: store.g, core: false, reach }, ctx)
    let [said] = await tools.registry.get('code_mode')!.run({
      entity: { eid: mint() },
      call: { args: { app: 'notes', script: 'return 1' } },
    }, store.g)
    equal(
      (said.output as { value: { error?: string; value: unknown } }).value
        .value,
      1,
    )
  })
  equal(asked, [])
})
