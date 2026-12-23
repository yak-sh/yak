// Only values passed to a builder are inputs; adopting their fingerprint keeps
// existing attempts and outputs without asking the tool again.
import { equal, test } from '@yaks/testing'
import { type Binding, type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolEid } from '@yaks/tools'
import { plugins } from './graph.ts'
import { code } from './code.ts'
import { ids, shop, workshop } from './testing.ts'
import { build } from './tools.ts'
import { definitionKey, inputKey, type Overrides } from './key.ts'

test('unread bound-entity changes preserve an attempt, including fingerprint cutover', async () => {
  let vocab = workshop()
  let g = graph({ storage: ram(vocab), vocab, plugins: plugins() })
  await g.apply([
    { entity: { eid: toolEid('code') }, tool: { name: 'code' } },
    { entity: { eid: 'source' }, doc: { title: 'Source', body: 'a turtle' } },
    {
      entity: { eid: 'builder' },
      builder: {
        query: '$s .doc.title=Source, doc.body=$description',
        to: toolEid('code'),
        immediate: true,
      },
      content: { body: 'Design $description for $s' },
    },
  ])
  let [run] = await build(g, vocab, { builder: 'builder' }, null)
  let [before] = await g.get([run])
  let attempt = before.build as Comp
  // An existing build from the whole-entity fingerprint implementation.
  await g.apply([{
    entity: { eid: run },
    build: { inputs: 'old-whole-entity-hash' },
  }], { trusted: true })
  await g.apply([{
    entity: { eid: 'source' },
    project: { name: 'position changed' },
    doc: { title: 'Source' },
  }])
  await build(g, vocab, { builder: 'builder' }, null)
  let [kept] = await g.get([run])
  equal((kept.build as Comp).key, attempt.key)
  equal((kept.build as Comp).call, attempt.call)
  equal((await g.read('.call')).length, 1)
  await g.apply([{ entity: { eid: 'source' }, doc: { body: 'a sheep' } }])
  equal((await g.read('.call')).length, 2)
})

test('legacy frozen bracket arrays have the same fingerprint as self-described collections', () => {
  let member = { entities: ['point'], vars: { title: 'A turtle' } }
  let modern: Binding = {
    entities: ['subject'],
    vars: { subject: 'subject' },
    collections: [{
      vars: ['title'],
      entityVars: ['point'],
      members: [{
        ...member,
        collections: [{ vars: [], entityVars: [], members: [] }],
      }],
    }],
  }
  let legacy = {
    entities: ['subject'],
    vars: { subject: 'subject' },
    collections: [[{ ...member, collections: [[]] }]],
  } as unknown as Binding
  equal(inputKey(legacy), inputKey(modern))
  equal(
    inputKey({ ...legacy, collections: [] }),
    inputKey({ ...modern, collections: [] }),
  )
})

test('reconciliation adopts an old frozen bracket call without generating another take', async () => {
  let vocab = workshop()
  let g = graph({ storage: ram(vocab), vocab, plugins: plugins() })
  await g.apply([
    { entity: { eid: toolEid('code') }, tool: { name: 'code' } },
    { entity: { eid: 'source' }, doc: { title: 'Source' } },
    { entity: { eid: 'point' }, project: { name: 'A turtle' } },
    {
      entity: { eid: 'builder' },
      builder: {
        query: '$s .doc.title=Source; [$p .project, project.name=$title]',
        to: toolEid('code'),
        immediate: true,
      },
      content: { body: 'Build $p for $s' },
    },
  ])
  let [run] = await build(g, vocab, { builder: 'builder' }, null)
  let [before] = await g.get([run])
  let attempt = before.build as Comp
  let [call] = await g.get([String(attempt.call)])
  let args = (call.call as Comp).args as Comp
  let old = (binding: Binding): unknown => ({
    ...binding,
    collections: binding.collections?.map((group) => group.members.map(old)),
  })
  await g.apply([
    { entity: { eid: run }, build: { inputs: 'legacy-whole-entity-hash' } },
    {
      entity: call.entity,
      call: { args: { ...args, binding: old(args.binding as Binding) } },
    },
    { entity: { eid: 'point' }, doc: { body: 'Unread gameplay write' } },
  ], { trusted: true })
  await build(g, vocab, { builder: 'builder' }, null)
  let [kept] = await g.get([run])
  equal((kept.build as Comp).key, attempt.key)
  equal((kept.build as Comp).call, attempt.call)
  equal((kept.build as Comp).inputs, attempt.inputs)
  equal((await g.read('.call')).length, 1)
})

// A shell job is what its sandbox runs, so it is part of its builder's
// definition, along with the image its host runs it in.
let shellTool: Bundle = {
  entity: { eid: 'builder-shell' },
  tool: { name: 'builder_shell', revision: '1' },
}
let job = {
  command: 'elm make src/Main.elm --output=main.js',
  setup: 'fetch elm 0.19.1, then check its hash',
  files: { 'src/Main.elm': '$source' },
  timeout: 60,
  bytes: 1048576,
}
let plain: Bundle = {
  entity: { eid: ids.builder },
  builder: { query: '.doc.title=Source', to: 'builder-shell' },
}
let withJob = (changes: Comp = {}): Bundle => ({
  ...plain,
  shell_job: { ...job, ...changes },
})
let defined = (b: Bundle, o?: Overrides) => definitionKey(b, shellTool, o)

test('a shell job is part of its builder definition, with the image its host names', () => {
  equal(defined(plain, { image: 'sandbox:2' }), defined(plain))
  equal(defined(withJob()) == defined(plain), false)
  for (
    let change of [
      { command: 'elm make' },
      { setup: 'fetch elm 0.19.2, then check its hash' },
      { files: { 'src/Main.elm': '$other' } },
      { timeout: 120 },
      { bytes: 2048 },
    ]
  ) {
    equal(defined(withJob(change)) == defined(withJob()), false)
  }
  equal(
    defined(withJob(), { image: 'sandbox:2' }) ==
      defined(withJob(), { image: 'sandbox:1' }),
    false,
  )
  equal(
    defined(withJob({ files: { a: '$x', b: '$y' } })),
    defined(withJob({ files: { b: '$y', a: '$x' } })),
  )
})

test('editing a shell job changes its builder definition, and its current outputs stay current', async () => {
  let answered = 0
  let stand = code({
    name: 'shell',
    description: 'Answers for builder_shell in this test',
    answer: ({ binding }) => {
      answered++
      return {
        outputs: [{
          slot: 'main',
          inputs: binding.entities.map(String),
          components: { doc: { body: 'Built' } },
        }],
      }
    },
  })
  let { g, fx, failed } = await shop({ tools: [stand] }, [], [stand])
  await g.apply([
    { entity: { eid: ids.source }, doc: { title: 'Source' } },
    {
      entity: { eid: ids.builder },
      builder: { query: '.doc.title=Source', to: toolEid('shell') },
      shell_job: { command: 'elm make', setup: 'v1' },
    },
  ])
  await fx.idle()
  equal(answered, 1)
  let [before] = await g.get([ids.builder])
  await g.apply([{ entity: { eid: ids.builder }, shell_job: { setup: 'v2' } }])
  await fx.idle()
  let [after] = await g.get([ids.builder])
  equal(
    (after.builder as Comp).definition == (before.builder as Comp).definition,
    false,
  )
  equal(answered, 1)
  equal((await g.read('.build.outdated=true')).length, 1)
  equal((await g.read('.built.current=true')).length, 1)
  equal(failed, [])
})
