import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { outputView } from '@yaks/context'
import { keepResult, keptValue, readResult } from '@yaks/context/kept-result'
import { wordsOf } from '@yaks/session'
import { toolEid } from '@yaks/tools'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { operating, operatorContext, operatorRoster } from './operator-lent.ts'
import { chatted } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { compiler } from '../../packages/esbuild/testing.ts'
import { evaluate } from '../../packages/code-mode/testing.ts'

let operatorMemory = await hostedOperatorMemory()

// Exercise the Operator's tools through the same presentation boundary a
// session uses: the complete rows remain available after its small answer.
test('Operator narrows a kept query with jq and reads it inside code mode', async () => {
  let { env } = platform('operator-results', {
    CODE_MODE: evaluate,
    ESBUILD: compiler(),
  })
  let person = mint()
  let dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'results', 'Results', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(eid))!
  let store = operatorMemory()
  await store.g.apply(
    Array.from({ length: 30 }, (_, i) => ({
      entity: { eid: mint() },
      doc: { title: `Row ${i}`, body: String(i).padEnd(10_000, 'x') },
    })),
    { trusted: true },
  )
  let ctx = await operatorContext(env, { person }, space, () => dir)
  let tools = await operatorRoster(ctx, store, { space: eid })
  let run = async (name: string, args: Record<string, unknown>) => {
    let call = {
      entity: { eid: mint() },
      call: { to: toolEid(name), args },
    }
    let out = await tools.find((t) => t.name == name)!.run(args, {
      session: mint(),
      call,
      entries: () => Promise.resolve([]),
    })
    let entry = {
      entity: call.entity,
      content: { body: wordsOf(out) },
      ...typeof out == 'string' ? {} : out.with,
    }
    return JSON.parse(
      await outputView(
        store.g,
        entry,
        undefined,
        (value, source) => keepResult(store.g, value, source, person),
      ),
    )
  }
  let kept = await run('graph_query', { self: true, q: '.doc' })
  ok(kept.bytes > 256 * 1024)
  equal(kept.shape.rows, 30)
  ok(kept.id)
  let selected = await run('result_query', {
    id: kept.id,
    query: '.result | map(.doc.title) | length',
  })
  equal(selected.values, [30])
  let read = await run('code_mode', {
    script: `let value = await results.read(${
      JSON.stringify(kept.id)
    }); return {rows:value.result.length, last:value.result.at(-1).doc.body.length}`,
  })
  equal(read.error, undefined)
  equal(read.value, { rows: 30, last: 10_000 })
  let unknown = mint()
  let missed = await run('code_mode', {
    script: `return await results.read(${JSON.stringify(unknown)})`,
  })
  ok(missed.error.includes(unknown), missed.error)
})

test('a script reads and writes its own store with self, as a direct call does, within what its person sees', async () => {
  let { env } = platform('operator-script-self', {
    CODE_MODE: evaluate,
    ESBUILD: compiler(),
  })
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'selves', 'Selves', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let store = operatorMemory()
  let mine = mint(), theirs = mint()
  await store.g.apply([
    { entity: { eid: mine }, doc: { title: 'Hall keys' } },
    {
      entity: { eid: theirs },
      memory: {},
      operator_memory: { person: mint() },
      content: { body: 'Hall keys are under the mat' },
    },
  ], { trusted: true })
  let ctx = await operatorContext(
    env,
    { person },
    (await dir.at(eid))!,
    () => dir,
  )
  let tools = await operatorRoster(ctx, store, { space: eid })
  let run = async (args: Record<string, unknown>) => {
    let out = await tools.find((t) => t.name == 'code_mode')!.run(args, {
      session: mint(),
      call: { entity: { eid: mint() }, call: { to: toolEid('code_mode') } },
      entries: () => Promise.resolve([]),
    })
    if (typeof out == 'string') throw new Error(out)
    return keptValue(out.with!.output!.value)!
  }
  let found = await run({ search: 'search', limit: 20 })
  let listed = (found.tools as {
    path: string[]
    inputSchema: { properties: object }
  }[]).find((t) => t.path[1] == 'search')!
  ok('self' in listed.inputSchema.properties)
  let ids = `(r) => r.structuredContent.result.map((b) => b.entity.eid)`
  let read = await run({
    script: `let ids = ${ids}
      return {
        own: ids(await tools.yaks.search({words:'hall keys', self:true})),
        apps: ids(await tools.yaks.search({words:'hall keys', self:false})),
        query: ids(await tools.yaks.graph_query({q:'.doc.title="Hall keys"', self:true, app:'any'})),
        show: ids(await tools.yaks.graph_show({id:'${mine}', self:true})),
      }`,
  })
  equal(read.error, undefined)
  equal(read.value, { own: [mine], apps: [], query: [mine], show: [mine] })
  let wrote = await run({
    script: `let said = async (eid, body) =>
        !!(await tools.yaks.graph_apply({self:true,
          bundles:[{entity:{eid}, content:{body}}]})).isError
      return [await said('${mine}', 'In the drawer'), await said('${theirs}', 'Gone')]`,
  })
  equal(wrote.error, undefined)
  equal(wrote.value, [false, true])
  let body = async (id: string) =>
    ((await store.g.get([id]))[0].content as { body: string }).body
  equal(await body(mine), 'In the drawer')
  equal(await body(theirs), 'Hall keys are under the mat')
})

test('Operator keeps extension tool results at its loop and realtime model boundaries', async () => {
  let { env } = platform('operator-extension-results')
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'external', 'External', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(eid))!
  let store = operatorMemory()
  let value = { rows: [{ title: 'Complete', body: 'x'.repeat(20_000) }] }
  let summary: { id: string; bytes: number } | undefined
  let queried = false
  let requests = 0
  let model = operatorModel((req) => {
    requests++
    for (let item of req.items) {
      let text = item.kind == 'result'
        ? item.output
        : item.kind == 'user'
        ? item.text
        : ''
      if (text.includes('"preview"')) {
        summary = JSON.parse(text.slice(text.indexOf('{')).split('\ntook ')[0])
      }
      if (text.includes('"values":["Complete"]')) queried = true
    }
    let item = requests == 1
      ? { kind: 'call' as const, id: 'external', name: 'external', args: '{}' }
      : summary && !queried
      ? {
        kind: 'call' as const,
        id: 'query',
        name: 'result_query',
        args: JSON.stringify({ id: summary.id, query: '.rows[0].title' }),
      }
      : { kind: 'assistant' as const, text: 'done' }
    return Promise.resolve({ id: mint(), model: req.model, items: [item] })
  })
  let operator = operating(store, env, {
    ...model,
    directory: () => dir,
    tools: () => [{
      name: 'external',
      description: 'External tool',
      parameters: { type: 'object' },
      run: () => JSON.stringify(value),
    }],
  })
  let finished = await chatted(operator, { person }, space, {
    say: 'Read the external rows.',
  })
  equal(finished.text, 'done')
  ok(summary)
  equal(queried, true)
  equal(await readResult(store.g, summary!.id, person), value)
  let realtime = await operator.tools({ person }, space)
  let kept = JSON.parse(await realtime.run('external', {}))
  ok(kept.bytes > 20_000)
  equal(await readResult(store.g, kept.id, person), value)
})

// The Operator reads its own store with `self`, and the space and app a read
// of the apps takes name nothing there, so carrying them along is answered.
test('Operator reads its own store with self beside a space and app', async () => {
  let { env } = platform('operator-self-scope')
  let person = mint(), dir = directoryOf(env.STORE)
  let eid = await dir.mint(person, 'mine', 'Mine', {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(eid))!
  let store = operatorMemory()
  let row = mint()
  let watch = mint(), other = mint()
  await store.g.apply([
    { entity: { eid: row }, doc: { title: 'Own row' } },
    {
      entity: { eid: watch },
      wake: { for: person, note: 'When Ron answers' },
      watch: { query: '.operator_approval', local: true },
    },
    { entity: { eid: other }, wake: { for: mint(), note: 'Another watch' } },
  ], { trusted: true })
  let connection = mint()
  await dir.apply({
    entities: [{
      entity: { eid: connection },
      connection: { owner: eid, integration: 'Weather' },
    }],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  let ctx = await operatorContext(env, { person }, space, () => dir)
  let tools = await operatorRoster(ctx, store, { space: eid })
  let said = async (
    name: string,
    args: Record<string, unknown>,
    self = true,
  ) => {
    let call = { entity: { eid: mint() }, call: { to: toolEid(name), args } }
    return wordsOf(
      await tools.find((t) => t.name == name)!.run(
        { self, space: 'mine', ...args },
        { session: mint(), call, entries: () => Promise.resolve([]) },
      ),
    )
  }
  for (
    let out of [
      await said('graph_show', { id: row, app: 'notes' }),
      await said('graph_query', { q: '.doc', app: 'notes' }),
      // An id the apps do not hold is its own store's to answer.
      await said('graph_show', { id: row }, false),
    ]
  ) ok(out.includes('Own row'), out)
  let unknown = mint()
  let missed = await said('graph_show', { id: unknown }, false)
  ok(missed.includes(unknown), missed)
  ok(missed.includes('With self: true it reads your own store'), missed)
  let ownMiss = await said('graph_show', { id: unknown }, true)
  ok(ownMiss.includes(unknown), ownMiss)
  ok(ownMiss.includes('Without self it reads the apps'), ownMiss)
  let selected = (id: string) =>
    said('graph_show', { id, selected: true }, false)
  let [seat] = (await dir.people([eid], person)).held
  equal(JSON.parse(await selected(seat.eid))[0].holder.role, 'owner')
  equal(
    JSON.parse(await selected(connection))[0].connection.integration,
    'Weather',
  )
  equal(JSON.parse(await selected(watch))[0].wake.note, 'When Ron answers')
  ok((await selected(other)).includes('name nothing'))
  equal(await selected(unknown), missed)
})
