import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import type { Bundle, Comp, Graph, Tool } from '@yaks/graph'
import { Refused } from '@yaks/graph'
import { keyed } from '@yaks/key'
import type { Vocab } from '@yaks/vocab'
import { edgeEid } from '@yaks/edge'
import { CallError, type Runner, runner, toolEid } from '@yaks/tools'
import { marksDoc } from '@yaks/kernel/vocab'
import { ids, noon, ramShop, shop } from './testing.ts'
import { buildFor, current, outputFor, selected } from './build.ts'
import { sync } from './deps.ts'
import { answer as answerWrites } from './answer.ts'
import { BUILD_OF, buildOf, key, OUTPUT_OF, outputOf } from './key.ts'
import { adapted, lengthened, modelTool, render, shortened } from './model.ts'
import { build, runs } from './tools.ts'
import { builderDoc } from './vocab.ts'
import { code as coded } from './code.ts'
import { loadTools } from '@yaks/graph/tools'
import { AGAIN, ASKS, CUTS } from './effects.ts'

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined
let rows = async (g: Graph, q: string) => await g.read(whole(`${q}&*`))
let one = async (g: Graph, eid: string) => (await g.get([eid]))[0]
// `build.cost` walks whole transcripts, so only a read that names it has it.
let costOf = async (g: Graph, eid: string) =>
  comp(
    (await g.read(whole(`.entity.eid=${eid} .fields=build.cost`)))[0],
    'build',
  )
    ?.cost
// A build and an output, found by their keys.
let runOf = async (
  g: Graph,
  entities: (string | null)[],
  variant = 'main',
  builder = ids.builder,
) => (await buildFor(g, builder, entities, variant))!
let outOf = async (g: Graph, build: string, slot = 'main') =>
  (await outputFor(g, build, slot))!
let source = (eid: string, body = 'first'): Bundle => ({
  entity: { eid },
  doc: { title: 'Source', body },
})
let builder = (
  query = '.doc.title=Source, doc.body=$body',
  to = toolEid('code'),
): Bundle => ({
  entity: { eid: ids.builder },
  builder: { query, to, immediate: true },
  content: { body: 'Build $s' },
})
let answer = (call: Bundle, body = 'Made'): Bundle[] => [{
  entity: { eid: crypto.randomUUID() },
  output: {
    source: call.entity.eid,
    value: {
      outputs: [{
        slot: 'main',
        inputs: [String(
          (comp(call, 'call')?.args as {
            binding: { entities: string[] }
          }).binding.entities[0],
        )],
        components: { doc: { body } },
      }],
    },
  },
}]
// The code tool a runner answers calls with: one output citing the first
// entity of the binding.
let code = (revision = '1'): Tool =>
  coded({
    name: 'code',
    description: 'Build one source',
    revision,
    answer: ({ binding }) => ({
      outputs: [{
        slot: 'main',
        inputs: [String(binding.entities[0])],
        components: { doc: { body: 'Made' } },
      }],
    }),
  })
// A code tool whose answer is these outputs, or what a function says they are
// at the time it is asked.
let answering = (outputs: unknown[] | (() => unknown[])): Tool => ({
  ...code(),
  run: (call) => [{
    entity: { eid: crypto.randomUUID() },
    output: {
      source: call.entity.eid,
      value: { outputs: typeof outputs == 'function' ? outputs() : outputs },
    },
  }],
})
// A component with a reference of its own.
let notes = {
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: {
        parent: { type: 'string', ref: 'entity' },
        text: { type: 'string' },
      },
    },
  },
}
let calls = (g: Graph, build: string) => rows(g, `.call.source=${build}`)
// A model's ask in a transcript, and a reply to it.
let asked = (
  session: string,
  seq: number,
  eid: string,
  state: string,
): Bundle => ({
  entity: { eid },
  entry: { session, seq },
  ask: { to: ids.model },
  attempt: { by: state == 'inflight' ? session : null },
  interrupted: state == 'interrupted' ? {} : null,
  completed: state == 'completed' ? {} : null,
})
let replied = (
  session: string,
  seq: number,
  ask: string,
  body: string,
  eid: string = crypto.randomUUID(),
): Bundle => ({
  entity: { eid },
  entry: { session, seq },
  content: { body },
  output: { source: ask },
})
let drive = async (
  g: Graph,
  r: Awaited<ReturnType<typeof shop>>['runner'],
  build: string,
) => {
  let pending = await calls(g, build)
  await r.due(pending.at(-1)!.entity.eid)
}
// `builder build` on the test's builder, as a host loads the tool: through its
// declaration in the vocabulary.
let asking = (g: Graph, vocab: Vocab) => {
  let [tool] = loadTools(builderDoc, runs({ vocab }))
    .filter((t) => t.name == 'builder_build')
  return async (args: Comp = {}) =>
    await tool.run({
      entity: { eid: crypto.randomUUID() },
      call: { args: { builder: ids.builder, ...args } },
    }, g)
}
let ring: Bundle = {
  entity: { eid: 'ring' },
  wake: { target: ids.builder },
  fired: { at: noon() },
}
let match = (b: Bundle): string[] => JSON.parse(String(comp(b, 'build')?.match))
// The sources the test builder's main builds were made for, and one's build.
let built = async (g: Graph) =>
  (await rows(g, `.build.builder=${ids.builder}&.build.variant=main`))
    .map((b) => match(b)[0]).toSorted()
let mainOf = async (g: Graph, s: string) =>
  comp(await one(g, await runOf(g, [s])), 'build')
let keyOf = async (g: Graph, s: string) => (await mainOf(g, s))?.key
let staleOf = async (g: Graph, s: string) => (await mainOf(g, s))?.stale
let currentOf = async (g: Graph, s: string) =>
  current(
    (await mainOf(g, s))!,
    comp(await one(g, await outOf(g, await runOf(g, [s]))), 'built')!,
    true,
  )

test('reconciliation reuses keyed owners outside build history in a batch', async () => {
  let { g, vocab } = await ramShop({}, [], [code()])
  await g.apply([
    source('a'),
    source('b'),
    { ...builder(), staged: {} },
    ...['a', 'b'].flatMap((s): Bundle[] => [
      {
        entity: { eid: `owner-${s}` },
        build: { builder: ids.builder, match: '["old"]', variant: 'old' },
        doc: { body: 'Keep the owner' },
      },
      keyed(BUILD_OF, `owner-${s}`, buildOf(ids.builder, JSON.stringify([s]))),
      {
        entity: { eid: `history-${s}` },
        build: {
          builder: ids.builder,
          match: JSON.stringify([s]),
          variant: 'main',
        },
      },
    ]),
  ])
  let builds = await build(g, vocab, { builder: ids.builder }, null)
  assertEquals(builds.toSorted(), ['owner-a', 'owner-b'])
  for (let s of ['a', 'b']) {
    assertEquals(await runOf(g, [s]), `owner-${s}`)
    assertEquals(
      comp(await one(g, `owner-${s}`), 'build')?.match,
      JSON.stringify([s]),
    )
    assertEquals(
      comp(await one(g, `owner-${s}`), 'doc')?.body,
      'Keep the owner',
    )
    assertEquals((await calls(g, `owner-${s}`)).length, 1)
    assertEquals(comp(await one(g, `history-${s}`), 'build')?.stale, true)
    assertEquals((await calls(g, `history-${s}`)).length, 0)
  }
  assertEquals(await build(g, vocab, { builder: ids.builder }, null), builds)
  assertEquals((await calls(g, 'owner-a')).length, 1)
  assertEquals((await calls(g, 'owner-b')).length, 1)
})

test('a matching build without its key is history, not a reuse fallback', async () => {
  let { g, vocab } = await ramShop({}, [], [code()])
  await g.apply([
    source('a'),
    { ...builder(), staged: {} },
    {
      entity: { eid: 'history' },
      build: { builder: ids.builder, match: '["a"]', variant: 'main' },
    },
  ])
  let [made] = await build(g, vocab, { builder: ids.builder }, null)
  assertNotEquals(made, 'history')
  assertEquals(await runOf(g, ['a']), made)
  assertEquals(comp(await one(g, 'history'), 'build')?.stale, true)
  assertEquals((await calls(g, 'history')).length, 0)
})

test('an answer reuses keyed slot owners outside output history and resolves siblings', async () => {
  let tool = answering([
    { slot: 'main', inputs: ['a'], components: { doc: { body: 'Made' } } },
    {
      slot: 'note',
      inputs: [],
      components: { note: { parent: '$main', text: 'Sibling' } },
    },
  ])
  let { g, vocab, runner, failed } = await ramShop({}, [notes], [tool])
  await g.apply([source('a'), { ...builder(), staged: {} }])
  let [run] = await build(g, vocab, { builder: ids.builder }, null)
  let latestCall = String(comp(await one(g, run), 'build')?.call)
  await g.apply([
    { entity: { eid: 'older-build' }, build: { builder: ids.builder } },
    { entity: { eid: 'older-call' }, call: { to: toolEid('code') } },
  ], { trusted: true })
  await g.apply(
    ['main', 'note'].flatMap((slot): Bundle[] => [
      {
        entity: { eid: `owner-${slot}` },
        doc: { title: 'Keep me' },
        built: {
          build: 'older-build',
          slot: 'old',
          call: 'older-call',
          key: 'before',
        },
      },
      keyed(
        OUTPUT_OF,
        `owner-${slot}`,
        outputOf(run, slot, latestCall),
      ),
      {
        entity: { eid: `history-${slot}` },
        built: { build: run, slot, key: 'old' },
        doc: { body: 'History' },
      },
    ]),
    { trusted: true },
  )
  await drive(g, runner, run)
  assertEquals(failed, [])
  assertEquals(await outOf(g, run), 'owner-main')
  assertEquals(await outOf(g, run, 'note'), 'owner-note')
  assertEquals(comp(await one(g, 'owner-main'), 'doc'), {
    title: 'Keep me',
    body: 'Made',
  })
  assertEquals(comp(await one(g, 'owner-note'), 'note')?.parent, 'owner-main')
  for (let slot of ['main', 'note']) {
    assertEquals(comp(await one(g, `owner-${slot}`), 'built')?.build, run)
    assertEquals(comp(await one(g, `history-${slot}`), 'doc')?.body, 'History')
    assertEquals(comp(await one(g, `history-${slot}`), 'built')?.key, 'old')
  }
  assertEquals((await rows(g, '.edge.from=owner-main&.cites')).length, 1)
})

test('a matching output without its key is retained history, not a slot fallback', async () => {
  let { g, vocab, runner, failed } = await ramShop({}, [], [code()])
  await g.apply([source('a'), { ...builder(), staged: {} }])
  let [run] = await build(g, vocab, { builder: ids.builder }, null)
  await g.apply([{
    entity: { eid: 'history' },
    built: { build: run, slot: 'main', key: 'old' },
    doc: { body: 'History' },
  }], { trusted: true })
  await drive(g, runner, run)
  assertEquals(failed, [])
  let made = await outOf(g, run)
  assertNotEquals(made, 'history')
  assertEquals(comp(await one(g, made), 'doc')?.body, 'Made')
  assertEquals(comp(await one(g, 'history'), 'doc')?.body, 'History')
  assertEquals(comp(await one(g, 'history'), 'built')?.key, 'old')
})

test('outer query bindings make independent builds and tool calls', async () => {
  let { g, runner } = await ramShop({}, [], [code()])
  await g.apply([source('a'), source('b'), builder()])
  let a = await runOf(g, ['a'])
  let b = await runOf(g, ['b'])
  assertNotEquals(a, b)
  assertEquals((await rows(g, '.build')).length, 2)
  let [asked] = await calls(g, a)
  assertEquals(comp(asked, 'call')?.to, toolEid('code'))
  assertEquals(
    (comp(asked, 'call')?.args as { binding: { entities: string[] } })
      .binding.entities,
    ['a'],
  )
  await drive(g, runner, a)
  await drive(g, runner, b)
  assertEquals(comp(await one(g, await outOf(g, a)), 'doc')?.body, 'Made')
  assertEquals(comp(await one(g, await outOf(g, b)), 'built')?.build, b)
  let cited = await one(g, edgeEid(await outOf(g, a), 'cites', 'a'))
  assert(cited?.cites)
})

test('immediate builders matching one write each make their own build', async () => {
  let { g } = await ramShop({}, [], [code()])
  let others = ['second', 'third'].map((eid) => ({
    ...builder(),
    entity: { eid },
  }))
  await g.apply([builder(), ...others])
  await g.apply([source('a')])
  let made = await Promise.all(
    [ids.builder, 'second', 'third'].map((b) => runOf(g, ['a'], 'main', b)),
  )
  assertEquals(new Set(made).size, 3)
  assertEquals((await rows(g, '.build')).length, 3)
})

test('a builder naming a tool nothing has called yet stands its row up', async () => {
  // A host registers its plugins' tools, and a tool's row is written when
  // something first calls it (a local stack's plugin tool).
  let late: Runner | undefined
  let { g, failed } = await ramShop({ stand: () => late!.ensure(['code']) })
  late = runner(g, { tools: [code()] })
  await g.apply([source('a'), builder()])
  assertEquals(failed, [])
  assertEquals(comp(await one(g, toolEid('code')), 'tool')?.name, 'code')
  assert(await buildFor(g, ids.builder, ['a']))
})

test('nested collection changes the key, retains the build and adds a take', async () => {
  let { g, runner } = await ramShop({}, [notes], [code()])
  let query = '$s .doc.title=Source; [$n .note.parent=$s, note.text=$text]'
  await g.apply([source('a'), builder(query)])
  let build = await runOf(g, ['a'])
  let before = comp(await one(g, build), 'build')?.key
  await drive(g, runner, build)
  await g.apply([{
    entity: { eid: 'n1' },
    note: { parent: 'a', text: 'one' },
  }])
  assertEquals((await rows(g, '.build')).length, 1)
  assertNotEquals(comp(await one(g, build), 'build')?.key, before)
  assertEquals((await calls(g, build)).length, 2)
  await drive(g, runner, build)
  assertEquals((await rows(g, '.built')).length, 2)
  assertEquals(
    comp(await one(g, await outOf(g, build)), 'built')?.key,
    comp(await one(g, build), 'build')?.key,
  )
  let withNote = comp(await one(g, build), 'build')?.key
  await g.apply([{ entity: { eid: 'n1' }, $delete: true }])
  assertEquals((await rows(g, '.build')).length, 1)
  assertEquals(comp(await one(g, build), 'build')?.stale, false)
  assertNotEquals(comp(await one(g, build), 'build')?.key, withNote)
})

test('vanished bindings preserve history and returning bindings reuse it', async () => {
  let { g, runner } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let made = await outOf(g, build)
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Elsewhere' } }])
  assertEquals(comp(await one(g, build), 'build')?.stale, true)
  assert(await one(g, made))
  assertEquals(
    current(
      comp(await one(g, build), 'build')!,
      comp(await one(g, made), 'built')!,
      true,
    ),
    false,
  )
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Source' } }])
  assertEquals(comp(await one(g, build), 'build')?.stale, false)
  assertEquals((await calls(g, build)).length, 1)
  assertEquals(comp(await one(g, made), 'built')?.build, build)
  assert(current(
    comp(await one(g, build), 'build')!,
    comp(await one(g, made), 'built')!,
    true,
  ))
})

test('an answer that lands after its binding vanished is kept for its return', async () => {
  let { g, runner } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Elsewhere' } }])
  await drive(g, runner, build)
  let made = comp(await one(g, await outOf(g, build)), 'built')!
  assertEquals(current(comp(await one(g, build), 'build')!, made, true), false)
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Source' } }])
  assert(current(comp(await one(g, build), 'build')!, made, true))
  assertEquals((await calls(g, build)).length, 1)
})

test('an output names a sibling output of its answer by $slot', async () => {
  let kinded = answering([
    { slot: 'kind', inputs: ['a'], components: { doc: { body: '$cry' } } },
    { slot: 'cry', inputs: [], components: { note: { parent: '$kind' } } },
  ])
  let { g, runner, failed } = await ramShop({}, [notes], [kinded])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  assertEquals(failed, [])
  let cry = await one(g, await outOf(g, build, 'cry'))
  assertEquals(comp(cry, 'note')?.parent, await outOf(g, build, 'kind'))
  // Only a reference names an entity; text keeps what it says.
  assertEquals(
    comp(await one(g, await outOf(g, build, 'kind')), 'doc')?.body,
    '$cry',
  )

  let astray = answering([
    { slot: 'cry', inputs: [], components: { note: { parent: '$nowhere' } } },
  ])
  let lost = await ramShop({}, [notes], [astray])
  await lost.g.apply([source('a'), builder()])
  let astrayBuild = await runOf(lost.g, ['a'])
  await drive(lost.g, lost.runner, astrayBuild)
  assertEquals((await rows(lost.g, '.built')).length, 0)
  assertEquals(
    comp(await one(lost.g, astrayBuild), 'failed')?.reason,
    'cry names no sibling output $nowhere',
  )
  assert(String(lost.failed[0]).includes('names no sibling output $nowhere'))
})

test('wiring is frozen with the call; editing it marks outputs outdated without spending', async () => {
  let { g, runner, failed } = await shop({}, [notes], [answering([
    { slot: 'kind', inputs: ['a'], components: {} },
    { slot: 'cry', inputs: [], components: { doc: { body: 'Cry' } } },
    { slot: 'step', inputs: [], components: { doc: { body: 'Step' } } },
  ])])
  let definition = builder()
  await g.apply([source('a'), {
    ...definition,
    builder: {
      ...comp(definition, 'builder'),
      wiring: { kind: { 'note.parent': 'cry' } },
    },
  }])
  let buildId = await runOf(g, ['a'])
  await g.apply([{
    entity: definition.entity,
    builder: { wiring: { kind: { 'note.parent': 'step' } } },
  }])
  await drive(g, runner, buildId)
  let kind = await one(g, await outOf(g, buildId, 'kind'))
  assertEquals(comp(kind, 'note')?.parent, await outOf(g, buildId, 'cry'))
  assertEquals((await calls(g, buildId)).length, 1)
  assertEquals((await g.read('.build.outdated=true')).length, 1)
  await build(g, g.vocab, { builder: ids.builder, outdated: true }, null)
  await drive(g, runner, buildId)
  kind = await one(g, await outOf(g, buildId, 'kind'))
  assertEquals(comp(kind, 'note')?.parent, await outOf(g, buildId, 'step'))
  assertEquals((await g.read('.build.outdated=true')).length, 0)
  assertEquals(failed, [])
})

test('store admission fails an answer atomically and a fresh call clears the failure', async () => {
  let value = [
    {
      slot: 'main',
      inputs: ['a'],
      components: { note: { parent: 'missing' } },
    },
    { slot: 'other', inputs: [], components: { doc: { body: 'Other' } } },
  ]
  let { g, runner, failed } = await ramShop({}, [notes], [
    answering(() => value),
  ])
  await g.apply([source('a'), builder()])
  let buildId = await runOf(g, ['a'])
  await drive(g, runner, buildId)
  let run = await one(g, buildId)
  assert(comp(run, 'build')?.key)
  assert(
    String(comp(run, 'failed')?.reason).includes('missing'),
    String(comp(run, 'failed')?.reason),
  )
  assertEquals(await rows(g, '.built'), [])
  assertEquals(failed, [])
  value[0].components = { note: { parent: 'a' } }
  await build(g, g.vocab, { builder: ids.builder }, null)
  assertEquals((await calls(g, buildId)).length, 1)
  await build(g, g.vocab, { builder: ids.builder, rebuild: true }, null)
  assertEquals(comp(await one(g, buildId), 'failed'), undefined)
  await drive(g, runner, buildId)
  assertEquals((await rows(g, '.built')).length, 2)
  assertEquals(
    comp(await one(g, await outOf(g, buildId)), 'note')?.parent,
    'a',
  )
})

test('a refused late answer leaves the newer successful build alone', async () => {
  let parent = 'a'
  let { g, runner, failed } = await ramShop({}, [notes], [answering(() => [{
    slot: 'main',
    inputs: ['a'],
    components: { note: { parent } },
  }])])
  await g.apply([source('a'), builder()])
  let buildId = await runOf(g, ['a'])
  let [first] = await calls(g, buildId)
  await g.apply([source('a', 'changed')])
  await drive(g, runner, buildId)
  let output = await outOf(g, buildId)
  let key = comp(await one(g, buildId), 'build')?.key
  parent = 'missing'
  await runner.due(first.entity.eid)
  assertEquals(comp(await one(g, buildId), 'failed'), undefined)
  assertEquals(comp(await one(g, buildId), 'build')?.key, key)
  assertEquals(await outOf(g, buildId), output)
  assertEquals((await rows(g, '.built')).length, 1)
  assertEquals(failed, [])
})

test('each answer retains its sibling links; dropping a link only clears its choice', async () => {
  let outputs: unknown[] = [{
    slot: 'kind',
    inputs: [],
    components: { doc: { title: 'Kind' } },
  }, {
    slot: 'link',
    inputs: [],
    components: {
      edge: { from: '$kind', to: 'a' },
      references: {},
    },
  }]
  let { g, runner, vocab, failed } = await shop({}, [], [
    answering(() => outputs),
  ])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let first = await outOf(g, id, 'kind')
  let link = await outOf(g, id, 'link')
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  await drive(g, runner, id)
  let second = await outOf(g, id, 'kind')
  assertNotEquals(first, second)
  assertEquals((await rows(g, '.built')).length, 4)
  assertEquals((await one(g, link)).chosen, undefined)
  assertEquals(comp(await one(g, link), 'edge')?.from, first)
  outputs = [outputs[0]]
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  await drive(g, runner, id)
  assertEquals((await rows(g, '.built')).length, 5)
  assertEquals((await rows(g, '.built.current=true')).length, 1)
  assertEquals(await outputFor(g, id, 'link'), undefined)
  assertEquals(failed, [])
})

test('rebuild keeps earlier content, citations and consumer fields as retained history', async () => {
  let outputs: unknown[] = [{
    slot: 'main',
    inputs: ['a'],
    components: { doc: { body: 'Before' }, note: { parent: 'a', text: 'Old' } },
  }, { slot: 'omitted', inputs: [], components: { doc: { body: 'Kept' } } }]
  let { g, runner, vocab, failed } = await ramShop({}, [notes], [
    answering(() => outputs),
  ])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let first = await outOf(g, id)
  let omitted = await outOf(g, id, 'omitted')
  await g.apply([{
    entity: { eid: first },
    doc: { title: 'Consumer' },
    project: { name: 'Kept' },
  }])
  let original = await one(g, first)
  let citations = await rows(g, `.edge.from=${first}&.cites`)
  outputs = [{
    slot: 'main',
    inputs: [],
    components: { note: { text: 'After' } },
  }]
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  await drive(g, runner, id)
  let next = await outOf(g, id)
  assertNotEquals(next, first)
  let kept = await one(g, first)
  for (let name of ['doc', 'note', 'project']) {
    assertEquals(comp(kept, name), comp(original, name))
  }
  let provenance = (row: Bundle) => {
    let { current: _current, ...stored } = comp(row, 'built')!
    return stored
  }
  assertEquals(provenance(kept), provenance(original))
  assertEquals(await rows(g, `.edge.from=${first}&.cites`), citations)
  assertEquals(comp(await one(g, omitted), 'doc')?.body, 'Kept')
  assertEquals((await one(g, omitted)).chosen, undefined)
  assertEquals(comp(await one(g, next), 'note')?.text, 'After')
  assertEquals((await rows(g, `.edge.from=${next}&.cites`)).length, 0)
  assertEquals((await rows(g, `.built.build=${id}`)).length, 3)
  assertEquals(failed, [])
})

test('a query reads what was built for an entity', async () => {
  let { g, runner } = await ramShop({}, [], [code()])
  await g.apply([source('a'), source('b'), builder()])
  for (let s of ['a', 'b']) await drive(g, runner, await runOf(g, [s]))
  let eids = async (q: string) => (await rows(g, q)).map((b) => b.entity.eid)
  assertEquals(await eids('.build.for=a'), [await runOf(g, ['a'])])
  assertEquals(await eids('.built.build.build.for=b'), [
    await outOf(g, await runOf(g, ['b'])),
  ])
})

test('a code tool can return an artifact output without owning built rows', async () => {
  let artifact = 'a-artifact'
  let media: Tool = {
    ...code(),
    run: (call) => [{
      entity: { eid: artifact },
      artifact: { address: 'sha256:abc', media_type: 'image/png', size: 3 },
    }, {
      entity: { eid: crypto.randomUUID() },
      output: {
        source: call.entity.eid,
        value: {
          outputs: [{
            slot: 'icon',
            inputs: ['a'],
            components: {},
            artifact,
          }],
        },
      },
    }],
  }
  let { g, runner } = await ramShop({}, [], [media])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let built = comp(await one(g, await outOf(g, build, 'icon')), 'built')
  assertEquals(built?.artifact, artifact)
  assertEquals(built?.media_type, undefined)
  assert(
    (await one(g, edgeEid(await outOf(g, build, 'icon'), 'cites', 'a')))?.cites,
  )
})

test('input content changes the attempt, a tool revision does not', async () => {
  let { g } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  let first = comp(await one(g, build), 'build')?.key
  await g.apply([source('a')])
  assertEquals(comp(await one(g, build), 'build')?.key, first)
  await g.apply([source('a', 'second')])
  let second = comp(await one(g, build), 'build')?.key
  assertNotEquals(second, first)
  await g.apply([{
    entity: { eid: toolEid('code') },
    tool: { revision: '2' },
  }])
  assertEquals(comp(await one(g, build), 'build')?.key, second)
})

test('selected content, definition edits and removed matches reconcile', async () => {
  let { g } = await ramShop({}, [], [code()])
  await g.apply([source('a'), source('b'), builder()])
  let a = await runOf(g, ['a'])
  let first = comp(await one(g, a), 'build')?.key
  await g.apply([{ entity: { eid: 'a' }, project: { name: 'new content' } }])
  assertEquals(comp(await one(g, a), 'build')?.key, first)
  await g.apply([{
    entity: { eid: ids.builder },
    builder: {
      query: '.doc.title=Elsewhere',
    },
  }])
  assertEquals(comp(await one(g, a), 'build')?.stale, true)
  await g.apply([{ entity: { eid: 'b' }, doc: { title: 'Elsewhere' } }])
  assertEquals(
    comp(await one(g, await runOf(g, ['b'])), 'build')?.stale,
    false,
  )
  await g.apply([{ entity: { eid: 'b' }, doc: null }])
  assertEquals(
    comp(await one(g, await runOf(g, ['b'])), 'build')?.stale,
    true,
  )
})

test('unrelated changes read a bounded number of rows with many builders', async () => {
  let { g, failed } = await ramShop({}, [], [code()])
  let many = Array.from({ length: 32 }, (_, i): Bundle => ({
    entity: { eid: `builder-${i}` },
    builder: {
      query: `.doc.title=Target-${i}`,
      to: toolEid('code'),
      immediate: true,
    },
  }))
  await g.apply(many)
  let read = g.storage.read
  let count = 0
  g.storage.read = (query, opts, comps) =>
    Promise.resolve(read(query, opts, comps)).then((found) => {
      count += found.length
      return found
    })
  await g.apply([{ entity: { eid: 'unrelated' }, project: { name: 'Other' } }])
  assertEquals(failed, [])
  assert(count < 8, `${count} rows read for 32 unrelated builders`)
  console.log(`32 builders, unrelated graph batch: ${count} rows read`)
})

test('a builder whose stored query no longer reads fails only itself', async () => {
  let reported: unknown[] = []
  let { g } = await ramShop({ report: (err) => void reported.push(err) }, [], [
    code(),
  ])
  // Stored before a release took project.revision away: it still listens.
  await g.apply([{
    entity: { eid: 'stale' },
    builder: {
      query: '.doc.title=Source&.project.revision=1',
      to: toolEid('code'),
      immediate: true,
    },
  }, builder()], { trusted: true })
  await g.apply(
    await g.storage.tx((tx) => sync(tx, 'stale', ['component:doc'])),
    { trusted: true },
  )
  await g.apply([source('a')])
  await g.apply([source('b')])
  assertEquals((await one(g, 'b'))?.doc, { title: 'Source', body: 'first' })
  assert(await runOf(g, ['a']), 'the other builder still built')
  let told = reported.map(String).filter((r) => r.includes('builder stale'))
  assertEquals(told.length, 1)
  assertStringIncludes(told[0], 'project.revision')
})

test('an authored using value and its admitted form have one key', async () => {
  let { g, vocab } = await ramShop({}, [], [code()])
  let authored = { ...builder(), using: { model: ids.model } }
  await g.apply([source('a'), authored])
  let stored = await one(g, ids.builder)
  let [tool] = await g.get([toolEid('code')])
  let [{ binding }] = await g.storage.tx((tx) => selected(tx, stored, vocab))
  assertEquals(
    key(authored, tool, binding),
    key(stored, tool, binding),
  )
})

test('a malformed output fails without spending automatically again', async () => {
  let bad = coded({
    name: 'code',
    description: 'Cite what the build did not select',
    answer: () => ({
      outputs: [{ slot: 'bad', inputs: ['outside'], components: {} }],
    }),
  })
  // Answered by a runner, and answered in place where the builder reconciles.
  for (let here of [false, true]) {
    let reported: unknown[] = []
    let o = here
      ? { tools: [bad], report: (e: unknown) => reported.push(e) }
      : {}
    let { g, runner, failed } = await ramShop(o, [], here ? [] : [bad])
    await g.apply([source('a'), builder()])
    let build = await runOf(g, ['a'])
    if (!here) await drive(g, runner, build)
    assertEquals((await rows(g, '.built')).length, 0)
    assert(comp(await one(g, build), 'build')?.key)
    assert(comp(await one(g, build), 'failed')?.reason)
    assert([...failed, ...reported].length > 0)
    await asking(g, g.vocab)()
    assertEquals((await calls(g, build)).length, 1)
    await g.apply([source('a', 'second')])
    assertEquals((await calls(g, build)).length, 2)
  }
})

// A model's malformed answer is its build's failure, never a bug.
for (
  let [name, reply] of [
    ['cut short', '{"outputs": [{"slot": "main", "inputs": ["a"]'],
  ]
) {
  test(`a model reply ${name} fails without spending automatically again`, async () => {
    let { g, runner, failed } = await ramShop({}, [notes])
    await g.apply([source('a'), {
      ...builder('$s .doc.title=Source', toolEid('builder_model')),
      using: { model: ids.model },
    }])
    let build = await runOf(g, ['a'])
    await drive(g, runner, build)
    let [session] = await rows(g, '.session')
    let s = session.entity.eid
    await g.apply([
      asked(s, 2, 'ask-1', 'completed'),
      replied(s, 3, 'ask-1', reply),
    ])
    assertEquals((await rows(g, '.built')).length, 0)
    assert(comp(await one(g, build), 'build')?.key)
    assert(comp(await one(g, build), 'failed')?.reason)
    assertEquals(failed, [])
    await asking(g, g.vocab)()
    assertEquals((await calls(g, build)).length, 1)
  })
}

test('a model answer fenced as Markdown code is read as its JSON', async () => {
  let { g, runner, failed } = await ramShop({}, [notes])
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let answer = { slot: 'main', inputs: [], components: { doc: { body: 'M' } } }
  await g.apply([
    asked(session.entity.eid, 2, 'ask-1', 'completed'),
    replied(
      session.entity.eid,
      3,
      'ask-1',
      '```json\n' + JSON.stringify({ outputs: [answer] }) + '\n```',
    ),
  ])
  assertEquals(failed, [])
  assertEquals((await rows(g, '.built')).length, 1)
})

test("a model's reference to nothing is left out, and the rest of its answer kept", async () => {
  let { g, runner, failed } = await ramShop({}, [notes])
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let s = session.entity.eid
  await g.apply([
    asked(s, 2, 'ask-1', 'completed'),
    replied(
      s,
      3,
      'ask-1',
      JSON.stringify({
        outputs: [
          { slot: 'motion 1', inputs: [], components: { doc: { body: 'M' } } },
          {
            slot: 'vote 1',
            inputs: [],
            components: { note: { parent: '$part 1', text: 'yes' } },
          },
        ],
      }),
    ),
  ])
  assertEquals(failed, [])
  assertEquals(comp(await one(g, build), 'failed'), undefined)
  let vote = await one(g, await outOf(g, build, 'vote 1'))
  assertEquals(comp(vote, 'note'), { text: 'yes' })
  assertEquals(comp(vote, 'built')?.unresolved, { 'note.parent': '$part 1' })
  assertEquals((await rows(g, '.built')).length, 2)
})

test('a model ask that completes saying nothing fails its build', async () => {
  let { g, runner } = await ramShop()
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  await g.apply([asked(session.entity.eid, 2, 'ask-1', 'completed')])
  assertStringIncludes(
    String(comp(await one(g, build), 'failed')?.reason),
    'answered nothing',
  )
  assertEquals((await rows(g, '.built')).length, 0)
})

test('a model reads ids as short handles and answers through them', async () => {
  let { g, runner, failed } = await ramShop()
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    content: { body: 'Name $s' },
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let [prompt] = await rows(g, `.entry.session=${session.entity.eid}`)
  assertEquals(comp(prompt, 'content')?.body, 'Name @1\n\nInputs: @1\n')
  await g.apply([
    asked(session.entity.eid, 2, 'ask-1', 'completed'),
    replied(
      session.entity.eid,
      3,
      'ask-1',
      JSON.stringify({
        outputs: [{
          slot: 'main',
          inputs: ['@1'],
          components: { doc: { title: '@1', body: 'about @1' } },
        }],
      }),
    ),
  ])
  assertEquals(failed, [])
  let out = await one(g, await outOf(g, build))
  assertEquals(
    [comp(out, 'doc')?.title, comp(out, 'doc')?.body],
    ['a', 'about @1'],
  )
  assert(await one(g, edgeEid(out.entity.eid, 'cites', 'a')))
})

test('a handle stands for each id a binding holds, a reference it reads too', () => {
  let speaker = '8b0f1a52-3c1e-4d7a-9f00-1d2c3b4a5e6f'
  let binding = {
    entities: ['m'],
    vars: { m: 'm', title: 'Minutes' },
    collections: [{
      vars: ['t', 'voice', 'said'],
      entityVars: ['t'],
      members: [
        { entities: ['t1'], vars: { t: 't1', voice: speaker, said: 'aye' } },
        { entities: ['t2'], vars: { t: 't2', voice: speaker, said: 'm' } },
      ],
    }],
  }
  let short = shortened(binding)
  assertEquals(
    render('$m $title $t', short),
    [
      '@1 Minutes [',
      '{"t":"@2","voice":"@3","said":"aye"},',
      '{"t":"@4","voice":"@3","said":"@1"}',
      ']',
    ].join('\n'),
  )
  assertEquals(
    lengthened({ inputs: ['@2', 'x'], voice: '@3', n: 4 }, binding),
    { inputs: ['t1', 'x'], voice: speaker, n: 4 },
  )
})

test('shadow builds have distinct ids and cannot feed another builder', async () => {
  let { g, runner, vocab } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let primary = await runOf(g, ['a'])
  await drive(g, runner, primary)
  let [said] = await asking(g, vocab)({ template: 'alternate' })
  assert(said.content)
  let shadow = (await rows(g, '.build')).find((b) =>
    comp(b, 'build')?.variant != 'main'
  )!
  await drive(g, runner, shadow.entity.eid)
  assertNotEquals(await outOf(g, shadow.entity.eid), await outOf(g, primary))
  let downstream: Bundle = {
    entity: { eid: 'downstream' },
    builder: {
      query: '$s .doc.title=Source; [$x .built]',
      to: toolEid('code'),
      immediate: true,
    },
  }
  await g.apply([downstream])
  assertEquals((await rows(g, '.build.builder=downstream')).length, 1)
  let [asked] = await calls(g, await runOf(g, ['a'], 'main', 'downstream'))
  let binding = (comp(asked, 'call')?.args as {
    binding: { collections: { members: { entities: string[] }[] }[] }
  }).binding
  assertEquals(binding.collections[0].members.map((row) => row.entities[0]), [
    await outOf(g, primary),
  ])
})

test('an archived builder builds by no door until the mark is removed', async () => {
  let { g, vocab } = await ramShop({}, [marksDoc], [code()])
  let ask = asking(g, vocab)
  let built = async () => (await rows(g, '.build')).length
  await g.apply([source('a'), { ...builder(), archived: {} }])
  await g.apply([source('b')])
  await g.apply([ring])
  assertEquals(await built(), 0)
  await assertRejects(() => ask(), CallError, 'is archived')
  await g.apply([{ entity: { eid: ids.builder }, archived: null }])
  await ask()
  assertEquals(await built(), 2)
})

test('a staged builder is built on no create, edit, wake or input change', async () => {
  let { g, vocab } = await ramShop({}, [], [code()])
  let ask = asking(g, vocab)
  await g.apply([source('a'), { ...builder(), staged: {} }])
  await g.apply([{ entity: { eid: ids.builder }, content: { body: 'Again' } }])
  await g.apply([ring])
  assertEquals(await built(g), [])
  // `builder build` still builds it, and its inputs are then known, so a
  // change to one is a change the builder would otherwise answer.
  await ask()
  let key = await keyOf(g, 'a')
  await g.apply([source('a', 'second'), source('b')])
  assertEquals(await keyOf(g, 'a'), key)
  assertEquals(await built(g), ['a'])
})

test('a partial build makes the named bindings and leaves the others current', async () => {
  let { g, runner, vocab } = await ramShop({}, [], [code()])
  let ask = asking(g, vocab)
  await g.apply([source('a'), source('b'), source('c'), builder()])
  for (let s of ['a', 'b', 'c']) await drive(g, runner, await runOf(g, [s]))
  await g.apply([{ entity: { eid: ids.builder }, staged: {} }])
  await g.apply([{ entity: { eid: ids.builder }, content: { body: 'Again' } }])
  await ask({ only: ['a'], rebuild: true })
  await drive(g, runner, await runOf(g, ['a']))
  for (let s of ['a', 'b', 'c']) {
    assertEquals(await staleOf(g, s), false)
    assertEquals(await currentOf(g, s), true)
    assertEquals(
      (await calls(g, await runOf(g, [s]))).length,
      s == 'a' ? 2 : 1,
    )
  }
  // A shadow template tried on one binding leaves every main build alone.
  await ask({ only: ['b'], template: 'Shadow $s' })
  let shadows = (await rows(g, '.build&.build.variant!=main')).map(match)
  assertEquals(shadows, [['b']])
  assertEquals(await currentOf(g, 'a'), true)
  // A name in no binding is said, not quietly skipped.
  await g.apply([{ entity: { eid: 'x' }, doc: { title: 'Elsewhere' } }])
  await assertRejects(() => ask({ only: ['x'] }), CallError, 'in no binding')
})

test('removing the staged mark builds the rest and asks no sampled binding again', async () => {
  let { g, runner, vocab } = await ramShop({}, [], [code()])
  let ask = asking(g, vocab)
  await g.apply([source('a'), source('b'), source('c'), {
    ...builder(),
    staged: {},
  }])
  await ask({ limit: 2 })
  let [sampled] = await built(g)
  assertEquals((await built(g)).length, 2)
  await drive(g, runner, await runOf(g, [sampled]))
  await g.apply([{ entity: { eid: ids.builder }, staged: null }])
  assertEquals(await built(g), ['a', 'b', 'c'])
  for (let s of ['a', 'b', 'c']) {
    assertEquals((await calls(g, await runOf(g, [s]))).length, 1)
  }
  assertEquals(await currentOf(g, sampled), true)
})

test('refusal bookkeeping does not wake an immediate builder', async () => {
  let { g, failed } = await ramShop({}, [], [code()])
  await g.apply([builder()])
  await g.apply([{
    ...source('refused'),
    refusal: { code: 'invalid' },
  }])
  assertEquals(await rows(g, '.build'), [])
  assertEquals(await rows(g, '.call'), [])
  assertEquals(failed, [])
  // A normal input still wakes the same builder.
  await g.apply([source('a')])
  assertEquals((await calls(g, await runOf(g, ['a']))).length, 1)
})

for (let failure of ['interrupted', 'refusal']) {
  test(`a model turn ${failure} failed for good retains its attempt without spending again`, async () => {
    let { g, runner } = await ramShop()
    await g.apply([source('a'), {
      ...builder('$s .doc.title=Source', toolEid('builder_model')),
      using: { model: ids.model },
    }])
    let build = await runOf(g, ['a'])
    await drive(g, runner, build)
    let [session] = await rows(g, '.session')
    let failed = (seq: number, code: string, kind = failure): Bundle => ({
      entity: { eid: crypto.randomUUID() },
      entry: { session: session.entity.eid, seq },
      content: { body: 'Connection unavailable' },
      [kind]: { code },
    })
    // A request the runner asks again is not the end of the turn.
    await g.apply([{
      ...failed(2, 'connection', 'interrupted'),
      ask: { through: session.entity.eid },
      attempt: {},
    }])
    assert(comp(await one(g, build), 'build')?.key)
    await g.apply([{ ...failed(3, 'limit'), failed: { reason: 'At limit' } }])
    assert(comp(await one(g, build), 'build')?.key)
    await asking(g, g.vocab)()
    assertEquals((await calls(g, build)).length, 1)
  })
}

for (
  let [kind, mark, words, reason] of [
    ['refusal', { code: 'limit' }, 'Budget spent', 'limit: Budget spent'],
    ['exception', {}, 'TypeError: no file', 'TypeError: no file'],
  ] as [string, Comp, string, string][]
) {
  test(`a build whose model turn ended in a ${kind} says its words`, async () => {
    let { g, runner } = await ramShop()
    await g.apply([source('a'), {
      ...builder('$s .doc.title=Source', toolEid('builder_model')),
      using: { model: ids.model },
    }])
    let build = await runOf(g, ['a'])
    await drive(g, runner, build)
    let [session] = await rows(g, '.session')
    let ask = crypto.randomUUID()
    await g.apply([
      asked(session.entity.eid, 2, ask, 'completed'),
      { ...replied(session.entity.eid, 3, ask, words), [kind]: mark },
    ], { trusted: true })
    assertEquals(comp(await one(g, build), 'failed')?.reason, reason)
  })
}

// A build of a model builder, and a way to cut off the ask its call makes.
let cutting = async () => {
  let { g, runner } = await ramShop({ now: noon })
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  let reason = 'Unfinished dispatched request; inspect before retry'
  let cut = async (code: string, sent = false) => {
    await drive(g, runner, build)
    let call = comp(await one(g, build), 'build')?.call
    let [session] = await rows(g, `.session.source=${call}`)
    let ask = crypto.randomUUID()
    await g.apply([{
      ...asked(session.entity.eid, 2, ask, 'interrupted'),
      interrupted: { code },
      failed: { reason },
      ...sent ? { submitted: { at: noon() } } : {},
    }, {
      ...replied(session.entity.eid, 3, ask, reason),
      refusal: { code },
    }], { trusted: true })
  }
  // The wake the build's newest call waits on.
  let waits = async () => {
    let now = comp(await one(g, build), 'build')?.call
    let again = (await calls(g, build)).find((c) => c.entity.eid == now)
    return Date.parse(String(comp(again, 'wake')?.at)) - Date.parse(noon())
  }
  return { g, build, cut, waits, reason }
}

test('a model request cut off asks again after a wait, up to ASKS calls', async () => {
  let { g, build, cut, waits, reason } = await cutting()
  for (let n = 1; n < ASKS; n++) {
    let before = comp(await one(g, build), 'build')?.call
    await cut('inference_interrupted')
    let b = await one(g, build)
    assertEquals(comp(b, 'failed'), undefined)
    let all = await calls(g, build)
    assertEquals(all.length, n + 1)
    let now = comp(b, 'build')?.call
    assert(now != before && all.some((c) => c.entity.eid == now))
    assertEquals(await waits(), AGAIN[n - 1])
    let keys = new Set(all.map((c) => (comp(c, 'call')?.args as Comp).key))
    assertEquals(keys.size, 1)
  }
  await cut('inference_interrupted')
  assertEquals(comp(await one(g, build), 'failed')?.reason, reason)
  await asking(g, g.vocab)()
  assertEquals((await calls(g, build)).length, ASKS)
})

test('a restart that cuts a request off unsent uses up none of its tries', async () => {
  let { g, build, cut, waits, reason } = await cutting()
  for (let n = 1; n <= ASKS; n++) {
    await cut('restart')
    assertEquals(await waits(), AGAIN[Math.min(n, AGAIN.length) - 1])
  }
  await cut('inference_interrupted')
  assertEquals(await waits(), AGAIN[0])
  for (let n = ASKS + 1; n < CUTS; n++) await cut('restart')
  assertEquals(comp(await one(g, build), 'failed'), undefined)
  await cut('restart')
  assertEquals(comp(await one(g, build), 'failed')?.reason, reason)
})

test('a restart that cuts off a sent request asks again as one of its tries', async () => {
  let { g, build, cut, waits, reason } = await cutting()
  await cut('restart')
  for (let n = 1; n < ASKS; n++) {
    await cut('restart', true)
    assertEquals(comp(await one(g, build), 'failed'), undefined)
    assertEquals(await waits(), AGAIN[n - 1])
  }
  await cut('restart', true)
  assertEquals(comp(await one(g, build), 'failed')?.reason, reason)
  assertEquals((await calls(g, build)).length, ASKS + 1)
})

test('model tool opens a session using content.body, then adapts its reply', async () => {
  let { g, runner, failed } = await ramShop()
  await g.apply([source('a'), {
    ...builder(
      '$s .doc.title=Source, doc.body=$description',
      toolEid('builder_model'),
    ),
    content: { body: 'Build $s: $description' },
    doc: { body: 'Documentation, not a request.' },
    using: { model: ids.model, effort: 'low' },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let [entry] = await rows(g, `.entry.session=${session.entity.eid}`)
  let prompt = String(comp(entry, 'content')?.body)
  assert(prompt.includes('Build @1: first'))
  assert(!prompt.includes('Documentation'))
  assertEquals(comp(entry, 'using')?.effort, 'low')
  let answer = JSON.stringify({
    outputs: [{
      slot: 'main',
      inputs: ['a'],
      components: { doc: { body: 'From model' } },
    }],
  })
  // A streamed reply is written as it arrives: half of it is no answer yet.
  await g.apply([
    asked(session.entity.eid, 2, 'model-answer', 'inflight'),
    replied(
      session.entity.eid,
      3,
      'model-answer',
      answer.slice(0, 20),
      'reply',
    ),
  ])
  assertEquals(await outputFor(g, build), undefined)
  await g.apply([
    asked(session.entity.eid, 2, 'model-answer', 'completed'),
    replied(session.entity.eid, 3, 'model-answer', answer, 'reply'),
  ])
  assertEquals(failed, [])
  assertEquals(
    comp(await one(g, await outOf(g, build)), 'doc')?.body,
    'From model',
  )
})

test('generated audio answers once instead of its companion prose', async () => {
  let { g, runner, failed } = await shop()
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }, {
    entity: { eid: 'audio' },
    artifact: { address: 'audio', media_type: 'audio/mpeg', size: 4260483 },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let s = session.entity.eid
  let prose = replied(
    s,
    3,
    'music-ask',
    '[[A0]]\n[[B1]]\n[[C2]]\n' +
      '[[D3]]\n[[E4]]\n[[D5]]\n[[F6]]',
    'prose',
  )
  let media = {
    ...replied(s, 4, 'music-ask', 'Generated media: audio', 'media'),
    attachment: { artifact: 'audio', call: 'original-paid-audio' },
  }
  await g.apply([
    asked(s, 2, 'music-ask', 'inflight'),
    prose,
    media,
  ])
  assertEquals(await outputFor(g, build), undefined)
  await g.apply([{
    ...asked(s, 2, 'music-ask', 'completed'),
    cost: { dollars: 0.08, reported: true },
  }])
  let [call] = await calls(g, build)
  let answers = await rows(g, `.output.source=${call.entity.eid}`)
  assertEquals(answers.length, 1)
  let output = await one(g, await outOf(g, build))
  assertEquals(comp(output, 'built')?.artifact, 'audio')
  assertEquals(comp(output, 'built')?.call, call.entity.eid)
  assert(
    current(
      comp(await one(g, build), 'build')!,
      comp(output, 'built')!,
      !!output.chosen,
    ),
  )
  assertEquals(await costOf(g, build), 0.08)
  assertEquals((await rows(g, '.cost')).length, 1)
  assertEquals(failed, [])
  // A copied failed build can recover the same paid call without reconciling.
  await g.apply([{ entity: { eid: build }, build: { key: null } }], {
    trusted: true,
  })
  let repaired = await answerWrites(
    g,
    call,
    comp(answers[0], 'output')?.value,
    g.vocab,
  )
  await g.apply(repaired, { trusted: true })
  assert(
    current(
      comp(await one(g, build), 'build')!,
      comp(await one(g, output!.entity.eid), 'built')!,
      true,
    ),
  )
  // Replaying the completed ask, in either reply order, names the same answer.
  let again = await adapted(g, [media, prose])
  assertEquals(again?.entity.eid, answers[0].entity.eid)
  await g.apply([again!])
  assertEquals((await rows(g, `.output.source=${call.entity.eid}`)).length, 1)
  assertEquals(await outOf(g, build), output!.entity.eid)
  assertEquals(await costOf(g, build), 0.08)
})

test('prose a model writes beside a tool call is not its answer', async () => {
  let { g, runner, failed } = await ramShop()
  await g.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let [session] = await rows(g, '.session')
  let s = session.entity.eid
  await g.apply([
    asked(s, 2, 'ask-1', 'completed'),
    replied(s, 3, 'ask-1', 'Let me read around it first.'),
    {
      entity: { eid: 'look' },
      entry: { session: s, seq: 4 },
      call: { to: toolEid('code'), source: 'ask-1' },
    },
  ])
  let answer = { slot: 'main', inputs: ['a'], components: { doc: {} } }
  await g.apply([
    asked(s, 5, 'ask-2', 'completed'),
    replied(s, 6, 'ask-2', JSON.stringify({ outputs: [answer] })),
  ])
  assertEquals(failed, [])
  assert(await one(g, await outOf(g, build)))
})

test("a build's cost sums what its calls said and its sessions spent", async () => {
  let paid: Tool = {
    ...code(),
    run: (call) => {
      let [said] = answer(call)
      let value = (said.output as Comp).value as Comp
      return [{
        ...said,
        output: { ...said.output as Comp, value: { ...value, cost: 0.25 } },
      }]
    },
  }
  let { g, runner } = await shop({}, [], [paid])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  assertEquals(await costOf(g, build), undefined)
  await drive(g, runner, build)
  let [asked] = await calls(g, build)
  assertEquals(comp(await one(g, asked.entity.eid), 'cost'), {
    dollars: 0.25,
    reported: true,
  })
  await g.apply([source('a', 'second')])
  await drive(g, runner, build)
  assertEquals(await costOf(g, build), 0.5)

  let { g: m, runner: r } = await shop()
  await m.apply([source('a'), {
    ...builder('$s .doc.title=Source', toolEid('builder_model')),
    using: { model: ids.model },
  }])
  let modeled = await runOf(m, ['a'])
  await drive(m, r, modeled)
  let [session] = await rows(m, '.session')
  await m.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session: session.entity.eid, seq: 2 },
    ask: { to: ids.model },
    usage: { input_tokens: 10 },
    cost: { dollars: 0.125, reported: true },
  }])
  assertEquals(await costOf(m, modeled), 0.125)
})

test('a model builder renders an empty selected collection in its prompt', async () => {
  let { g, runner, failed } = await ramShop()
  await g.apply([source('a'), {
    ...builder(
      '$s .doc.title=Source; [$p .doc.title=Point, .doc.body=$body]',
      toolEid('builder_model'),
    ),
    content: { body: 'Subject $s:\n$p\nBodies $body' },
    using: { model: ids.model },
  }])
  await drive(g, runner, await runOf(g, ['a']))
  let [session] = await rows(g, '.session')
  assertEquals(failed, [])
  assert(session)
  let [entry] = await rows(g, `.entry.session=${session.entity.eid}`)
  assert(
    String(comp(entry, 'content')?.body).startsWith(
      'Subject @1:\n[]\nBodies []\n\nInputs: @1\n',
    ),
  )
})

test('template substitution reads variables in nested bindings', () => {
  assertEquals(
    render('$s: $n and $$', {
      entities: ['a'],
      vars: { s: 'a' },
      collections: [{
        vars: ['n'],
        entityVars: ['n'],
        members: [{ entities: ['n1'], vars: { n: 'note' } }],
      }],
    }),
    'a: note and $',
  )
})

test('a bracket member variable says each member whole', () => {
  let note = (eid: string, body: string) => ({
    entities: [eid],
    vars: { s: 'a', n: eid, body },
  })
  assertEquals(
    JSON.parse(render('$n', {
      entities: ['a'],
      vars: { s: 'a' },
      collections: [{
        vars: ['n', 'body'],
        entityVars: ['n'],
        members: [note('n1', 'same'), note('n2', 'same')],
      }],
    })),
    [{ n: 'n1', body: 'same' }, { n: 'n2', body: 'same' }],
  )
})

test('an empty bracket member variable renders as an empty list', () => {
  assertEquals(
    render('$p', {
      entities: ['a'],
      vars: { s: 'a' },
      collections: [{ vars: ['p'], entityVars: ['p'], members: [] }],
    }),
    '[]',
  )
  assertThrows(
    () =>
      render('$missing', {
        entities: ['a'],
        vars: { s: 'a' },
        collections: [{ vars: ['p'], entityVars: ['p'], members: [] }],
      }),
    Error,
    'builder template has no $missing binding',
  )
})

test('a downstream builder selects only current outputs', async () => {
  let { g, runner, vocab } = await shop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let build = await runOf(g, ['a'])
  await drive(g, runner, build)
  let now = async () =>
    (await g.storage.tx((tx) =>
      selected(tx, {
        entity: { eid: 'downstream' },
        builder: { query: '$o .built.current=true' },
      }, vocab)
    )).map(({ binding }) => binding.entities[0])
  assertEquals(await now(), [await outOf(g, build)])
  let playing = await outOf(g, build)
  await asking(g, vocab)({ rebuild: true })
  assertEquals(await now(), [playing])
  await g.apply([source('a', 'second')])
  assertEquals(await now(), [])
  await drive(g, runner, build)
  assertEquals(await now(), [await outOf(g, build)])
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Elsewhere' } }])
  assertEquals(await now(), [])
})

test('a chosen take is current only while its frozen inputs match, regardless of attempt key', async () => {
  let { g, runner, vocab } = await shop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let first = await outOf(g, id)
  await g.apply([source('a', 'changed')])
  await drive(g, runner, id)
  await runs({ vocab }).builder_choose({
    entity: { eid: 'choose' },
    call: { args: { output: first } },
  }, g)
  let matches = async () =>
    (await g.read('.built.current=true')).map((row) => row.entity.eid)
  assertEquals(await matches(), [])
  assertEquals(await currentOf(g, 'a'), false)
  await g.apply([source('a')])
  let firstTake = comp(await one(g, first), 'built')!
  let latest = comp(await one(g, id), 'build')!
  assertNotEquals(firstTake.key, latest.key)
  assertEquals(await matches(), [first])
  assertEquals(await currentOf(g, 'a'), true)
  assertEquals((await calls(g, id)).length, 3)
})

test('model builder instruction prefix is shared across bindings and appended once', async () => {
  let { g } = await ramShop()
  let tool = modelTool()
  let invoke = async (id: string, using: Comp, sending?: Comp) => {
    let call: Bundle = {
      entity: { eid: 'call-' + id },
      call: {
        args: {
          binding: { entities: [id], vars: { source: id } },
          template: 'Summarize $source',
          using,
          sending,
        },
      },
    }
    let rows = await tool.run(call, g)
    assert(Array.isArray(rows))
    return rows.find((b) => b.entry)!
  }
  let using = {
    model: ids.model,
    effort: 'low',
  }
  let sending = { instructions: 'Base instruction' }
  let a = await invoke('a', using, sending),
    b = await invoke('b', using, sending)
  assertEquals(a.using, b.using)
  let fixed = String(comp(a, 'sending')?.instructions)
  assert(fixed.startsWith('Base instruction\n\n'))
  assert(fixed.includes('Answer with JSON:'))
  assert(fixed.includes('Cite only selected input ids.'))
  assertEquals(comp(a, 'content')?.body, 'Summarize @1\n\nInputs: @1\n')
  assertEquals(comp(b, 'content')?.body, 'Summarize @1\n\nInputs: @1\n')
  assertEquals(comp(await invoke('c', comp(a, 'using')!), 'using'), a.using)
  let none = await invoke('d', { model: ids.model })
  assert(
    String(comp(none, 'sending')?.instructions).startsWith('Answer with JSON:'),
  )
  assertEquals(sending.instructions, 'Base instruction')
})

test('definition edits never spend; explicit outdated and rebuild select work', async () => {
  let { g, runner, vocab } = await shop({}, [], [code()])
  await g.apply([source('a'), source('b'), builder()])
  let a = await runOf(g, ['a'])
  let b = await runOf(g, ['b'])
  for (let id of [a, b]) await drive(g, runner, id)
  let old = await one(g, a)
  let output = await one(g, await outOf(g, a))
  await g.apply([{
    entity: { eid: ids.builder },
    content: { body: 'New $s' },
  }])
  await build(g, vocab, { builder: ids.builder }, null)
  assertEquals((await calls(g, a)).length, 1)
  assertEquals((await calls(g, b)).length, 1)
  assertEquals(await currentOf(g, 'a'), true)
  assertEquals(comp(await one(g, a), 'build')?.key, comp(old, 'build')?.key)
  assertEquals(
    comp(await one(g, await outOf(g, a)), 'built')?.definition,
    comp(output, 'built')?.definition,
  )
  assertEquals((await g.read('.build.outdated=true')).length, 2)
  await g.apply([source('c')])
  let c = await runOf(g, ['c'])
  let [call] = await calls(g, c)
  assertEquals((comp(call, 'call')?.args as Comp).template, 'New $s')
  await build(g, vocab, {
    builder: ids.builder,
    outdated: true,
    only: ['a', 'b'],
    limit: 1,
  }, null)
  assertEquals((await calls(g, a)).length, 2)
  assertEquals((await calls(g, b)).length, 1)
  await drive(g, runner, a)
  await build(
    g,
    vocab,
    { builder: ids.builder, outdated: true, only: ['a'] },
    null,
  )
  assertEquals((await calls(g, a)).length, 2)
  let key = comp(await one(g, a), 'build')?.key
  await build(
    g,
    vocab,
    { builder: ids.builder, rebuild: true, only: ['a'] },
    null,
  )
  assertEquals((await calls(g, a)).length, 3)
  assertNotEquals(comp(await one(g, a), 'build')?.key, key)
  await drive(g, runner, a)
  await g.apply([source('a', 'edited')])
  assertEquals((await calls(g, a)).length, 4)
  assertEquals((await calls(g, b)).length, 1)
})

test('cutover preserves legacy opaque keys and all current outputs without a call', async () => {
  let { g, runner, vocab } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let out = await outOf(g, id)
  await g.apply([
    {
      entity: { eid: id },
      build: { key: 'legacy', inputs: null, definition: null },
    },
    { entity: { eid: out }, built: { key: 'legacy', definition: null } },
  ], { trusted: true })
  await g.apply([{
    entity: { eid: ids.builder },
    content: { body: 'Typo fixed' },
  }])
  await build(g, vocab, { builder: ids.builder }, null)
  assertEquals(comp(await one(g, id), 'build')?.key, 'legacy')
  assertEquals(await currentOf(g, 'a'), true)
  assertEquals((await calls(g, id)).length, 1)
  await g.apply([source('a', 'now changed')])
  assertEquals((await calls(g, id)).length, 2)
})

test('a pending legacy call answers with its frozen binding fingerprint without being asked again', async () => {
  let { g, runner, vocab, failed } = await shop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  let [call] = await calls(g, id)
  let args = comp(call, 'call')!.args as Comp
  await g.apply([
    { entity: { eid: id }, build: { inputs: 'legacy-whole-entity-hash' } },
    {
      entity: call.entity,
      call: { args: { ...args, inputs: 'legacy-whole-entity-hash' } },
    },
  ], { trusted: true })
  await build(g, vocab, { builder: ids.builder }, null)
  assertEquals((await calls(g, id)).length, 1)
  await drive(g, runner, id)
  assertEquals(await currentOf(g, 'a'), true)
  assertEquals((await g.read('.built.current=true')).length, 1)
  assertEquals(failed, [])
})

test('a pending legacy bracket answer retains its take and citations through the same call', async () => {
  let { g, runner, vocab, failed } = await ramShop({}, [notes], [code()])
  await g.apply([
    source('a'),
    { entity: { eid: 'n' }, note: { parent: 'a', text: 'A turtle' } },
    builder('$s .doc.title=Source; [$n .note.parent=$s, note.text=$text]'),
  ])
  let id = await runOf(g, ['a'])
  let [call] = await calls(g, id)
  let args = comp(call, 'call')!.args as Comp
  let binding = args.binding as { collections: { members: unknown[] }[] }
  await g.apply([
    { entity: { eid: id }, build: { inputs: 'legacy-whole-entity-hash' } },
    {
      entity: call.entity,
      call: {
        args: {
          ...args,
          inputs: 'legacy-whole-entity-hash',
          binding: {
            ...binding,
            collections: binding.collections.map((group) => group.members),
          },
        },
      },
    },
  ], { trusted: true })
  await build(g, vocab, { builder: ids.builder }, null)
  await drive(g, runner, id)
  assertEquals((await calls(g, id)).length, 1)
  assertEquals(await currentOf(g, 'a'), true)
  assertEquals(
    (await rows(g, `.edge.from=${await outOf(g, id)}&.cites`)).length,
    1,
  )
  assertEquals(failed, [])
})

test('legacy failed builds adopt the attempted work without a new call', async () => {
  let { g, runner, vocab } = await ramShop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let [call] = await calls(g, id)
  let attempted = (comp(call, 'call')?.args as Comp).key
  await g.apply([{
    entity: { eid: id },
    build: { key: null, inputs: null, definition: null },
    failed: { reason: 'An earlier terminal failure' },
  }], { trusted: true })
  await build(g, vocab, { builder: ids.builder }, null)
  assertEquals((await calls(g, id)).length, 1)
  assertEquals(comp(await one(g, id), 'build')?.key, attempted)
  assert(comp(await one(g, id), 'build')?.inputs)
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  assertEquals((await calls(g, id)).length, 2)
})

test('rerolls retain takes, choose newest, allow earlier choice and survive replay', async () => {
  let { g, vocab, runner } = await shop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  await drive(g, runner, id)
  let first = await outOf(g, id)
  let original = await one(g, first)
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  assertEquals((await g.read('.built.current=true')).map((r) => r.entity.eid), [
    first,
  ])
  await drive(g, runner, id)
  let next = await outOf(g, id)
  assertNotEquals(next, first)
  assertEquals((await rows(g, '.built')).length, 2)
  assertEquals(
    comp(await one(g, first), 'built')?.artifact,
    comp(original, 'built')?.artifact,
  )
  assertEquals(
    comp(await one(g, first), 'built')?.call,
    comp(original, 'built')?.call,
  )
  assertEquals(
    await outputFor(g, id, 'main', String(comp(original, 'built')?.call)),
    first,
  )
  let beforeChoice = await calls(g, id)
  await runs({ vocab }).builder_choose({
    entity: { eid: 'choose' },
    call: { args: { output: first } },
  }, g)
  assertEquals((await g.read('.built.current=true')).map((r) => r.entity.eid), [
    first,
  ])
  assertEquals(await calls(g, id), beforeChoice)
  let saved = await one(g, next)
  let [run] = await g.get([id])
  let [call] = await g.get([String(comp(run, 'build')?.call)])
  let writes = await g.storage.tx((tx) =>
    answerWrites(tx, call, {
      outputs: [{
        slot: 'main',
        inputs: ['a'],
        components: { doc: { body: 'replay' } },
      }],
    }, vocab)
  )
  await g.apply(writes, { trusted: true })
  assertEquals((await g.read('.built.current=true')).map((r) => r.entity.eid), [
    first,
  ])
  assertEquals((await rows(g, '.built')).length, 2)
  assertEquals(comp(await one(g, next), 'doc'), comp(saved, 'doc'))
  await assertRejects(
    async () =>
      await g.apply([
        { entity: { eid: first }, chosen: {} },
        { entity: { eid: next }, chosen: {} },
      ], { trusted: true }),
    Refused,
    'one take',
  )
})

test('late answers retain their takes without taking the current choice', async () => {
  let { g, vocab } = await shop({}, [], [code()])
  await g.apply([source('a'), builder()])
  let id = await runOf(g, ['a'])
  let [old] = await calls(g, id)
  await build(g, vocab, { builder: ids.builder, rebuild: true }, null)
  let latest = (await calls(g, id)).find((c) => c.entity.eid != old.entity.eid)!
  for (let call of [latest, old]) {
    await g.apply(
      await g.storage.tx((tx) =>
        answerWrites(tx, call, {
          outputs: [{
            slot: 'main',
            inputs: [],
            components: {
              doc: { body: call.entity.eid },
            },
          }],
        }, vocab)
      ),
      { trusted: true },
    )
  }
  assertEquals((await g.read('.built')).length, 2)
  let [playing] = await g.read('.built.current=true')
  assertEquals(comp(playing, 'built')?.call, latest.entity.eid)
})

test('builder_build stands up the row of a tool nothing has called yet', async () => {
  // A store deployed before its host gained the tool holds no row for it.
  let { g, vocab, failed } = await ramShop()
  let tools = [{ ...code(), name: 'code' }]
  let door = runs({ vocab, tools, runner: runner(g, { tools }) })
  await g.apply([source('a'), { ...builder(), staged: {} }])
  await door.builder_build({
    entity: { eid: 'asked' },
    call: { to: toolEid('builder_build'), args: { builder: ids.builder } },
  }, g)
  assertEquals(failed, [])
  assertEquals(comp(await one(g, toolEid('code')), 'tool')?.name, 'code')
  assert(await buildFor(g, ids.builder, ['a']))
})
