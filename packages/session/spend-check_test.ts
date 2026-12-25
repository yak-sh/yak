// Spend alerts and hard limits over a worked pool: an alert knocks its setter
// once and leaves the tree running; a limit lets the step in flight finish,
// stops the tree and says where each session stopped.

import { system } from '@yaks/fp'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, type Comp, graph, identityEid } from '@yaks/graph'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { effectDoc, effects } from '@yaks/effects'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { signed } from '@yaks/graph/provenance'
import { docDoc } from '@yaks/doc/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { processDoc } from '@yaks/process'
import { type Model, modelDoc } from '@yaks/model'
import { taskDoc } from '@yaks/task/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { line } from '@yaks/query'
import { test, until } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { transcripts } from './testing.ts'
import { loadTools } from '@yaks/graph/tools'
import { answerOf, runner, toolEid } from '@yaks/tools'
import { mint } from '@yaks/graph'
import { runs } from './tools.ts'
import { sessions } from './plugin.ts'
import { answers } from './providers.ts'
import { sessionTools } from './children.ts'
import { running } from './run.ts'
import { checkSpend } from './spend-check.ts'
import { transcript } from './react.ts'

let stand: VocabDoc = {
  $defs: {
    stand: { component: true, type: 'object', properties: {} },
    // What says a run here may be started by `session spawn`.
    session_spawn: { tool: true },
  },
}
let docs = [
  {
    $defs: {
      interrupted: kernelDoc.$defs!.interrupted,
      failed: kernelDoc.$defs!.failed,
    },
  },
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  processDoc,
  provenanceDoc,
  notifyDoc,
  docDoc,
  stand,
]
let vocab = loadVocab(docs, [kernelKeywords])
let withTasks = loadVocab([
  ...docs,
  taskDoc,
  edgeDoc,
  {
    $defs: {
      completed: kernelDoc.$defs!.completed,
      cancelled: kernelDoc.$defs!.cancelled,
      decided: kernelDoc.$defs!.decided,
    },
  },
], [kernelKeywords, edgeKeywords])

let P = identityEid('provider', ['fake'])
let M = identityEid('model', ['fake-1'])

let world = async (model: Model, schema = vocab, clock = system) => {
  let vocab = schema
  let s = transcripts(vocab)
  let fx = effects(vocab, {
    owner: 'w1',
    clock,
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g = graph({ storage: s, vocab, plugins: [sessions(), fx] })
  fx.handle(running(g, {
    holder: 'w1',
    model,
    tools: [],
    answers: answers(g, {}, model),
  }))
  await g.apply([
    { entity: { eid: 'w1' }, stand: {} },
    { entity: { eid: P }, provider: { name: 'fake' } },
    { entity: { eid: M }, model: { name: 'fake-1' } },
    { entity: { eid: 'boss' }, session: { id: 'boss' } },
    { entity: { eid: 'root' }, session: { id: 'root' } },
    {
      entity: { eid: 'kid' },
      session: { id: 'kid' },
      spawned: { parent: 'root' },
    },
  ], { trusted: true })
  // A run `session spawn` started from `kid`: no child of it, but under it.
  await g.apply(
    signed([
      { entity: { eid: 'start' }, entry: { session: 'kid' } },
      { entity: { eid: 'run' }, session: { id: 'run', source: 'start' } },
    ], { via: 'kid' }),
    { trusted: true },
  )
  return { g, fx }
}

// A request another session of the tree made, and what it cost.
let cost = (eid: string, session: string, dollars: number): Bundle => ({
  entity: { eid },
  entry: { session },
  ask: {},
  cost: { dollars },
})

let knocks = async (
  w: Awaited<ReturnType<typeof world>>,
): Promise<[unknown, string][]> =>
  (await w.g.read('.knock&*')).map((b) => [
    (b.knock as Comp).target,
    String((b.doc as Comp).body),
  ])

let alerting = (w: Awaited<ReturnType<typeof world>>) => async (args: object) =>
  String(
    await sessionTools(w.g).find((t) => t.name == 'session_alert')!.run(
      { session: 'root', ...args },
      {
        session: 'boss',
        call: { entity: { eid: 'call' } },
        entries: () => Promise.resolve([]),
      },
    ),
  )

let quiet: Model = (req) =>
  Promise.resolve({ id: 'r', model: req.model, items: [] })

test('each alert knocks its setter once, when the tree reaches it', async () => {
  let w = await world(quiet)
  let set = alerting(w)
  await set({ alert: ['$1', '$5'] })
  await w.g.apply([cost('a', 'kid', 0.6)], { trusted: true })
  await w.fx.work(w.g)
  assertEquals(await knocks(w), [])
  await w.g.apply([cost('b', 'root', 0.6)], { trusted: true })
  await w.g.apply([cost('c', 'run', 0.1)], { trusted: true })
  await w.fx.work(w.g)
  await w.fx.idle()
  let said = await knocks(w)
  assertEquals(said.map((k) => k[0]), ['boss'])
  assertStringIncludes(said[0][1], 'Spend alert $1.00 reached')
  assertStringIncludes(await set({}), 'tree (3 sessions) has spent $1.30')
  assertStringIncludes(await set({}), 'Alert $5.00')
  assertEquals(await w.g.read('.stop'), [])
  // A run started since the tree was last read is found.
  await w.g.apply(
    signed([{
      entity: { eid: 'later' },
      session: { id: 'later', source: 'start' },
    }], { via: 'run' }),
    { trusted: true },
  )
  assertStringIncludes(await set({}), 'tree (4 sessions)')
})

test('a hard limit lets the step in flight finish, then stops the tree', async () => {
  let gate = Promise.withResolvers<void>()
  let asked = 0, late = 0
  let model: Model = async (req) => {
    asked++
    await gate.promise
    req.signal?.throwIfAborted()
    return {
      id: 'r1',
      model: req.model,
      items: [{ kind: 'assistant', text: 'half way' }],
    }
  }
  let now = () => Date.now() + late
  let w = await world(model, vocab, { ...system, now })
  await alerting(w)({ limit: '$2' })
  await w.g.apply([{
    entity: { eid: 'go' },
    entry: { session: 'kid' },
    content: { body: 'go' },
    using: { provider: P, model: M },
  }])
  let working = w.fx.work(w.g)
  await until(() => asked == 1)
  await w.g.apply([cost('a', 'root', 3)], { trusted: true })
  await until(async () => (await w.g.read('.stop')).length > 0)
  gate.resolve()
  await working
  await w.fx.idle()
  // The knock that waited out the step is due a while later.
  late = 60_000
  await w.fx.work(w.g)
  await w.fx.idle()
  let [[to, body]] = await knocks(w)
  assertEquals(to, 'boss')
  assertStringIncludes(body, 'Hard limit $2.00 reached')
  assertStringIncludes(body, 'last said “half way”')
  let [kid] = await w.g.get(['kid'], ['session'])
  assertEquals((kid.session as Comp).status, 'stopped')
  assertEquals(asked, 1)
  assertEquals(
    (await transcript(w.g, 'kid')).some((b) => !!b.interrupted),
    false,
  )
})

test('a hard limit stops a settled native helper that still holds work', async () => {
  let w = await world(quiet, withTasks)
  await alerting(w)({ limit: '$2' })
  await w.g.apply([
    { entity: { eid: 'kid' }, native: {} },
    { entity: { eid: 'work' }, task: {}, claim: { session: 'kid' } },
    cost('last-ask', 'kid', 3),
    {
      entity: { eid: 'last-reply' },
      entry: { session: 'kid' },
      output: { source: 'last-ask' },
      content: { body: 'The work remains open.' },
    },
  ], { trusted: true })
  let status = async (s: string) =>
    ((await w.g.get([s], ['session']))[0].session as Comp).status
  assertEquals(await status('kid'), 'settled')
  await checkSpend(w.g, 'last-ask')
  await w.fx.work(w.g)
  await w.fx.idle()
  assertEquals(await w.g.read('.effect.error'), [])
  assertEquals(await status('kid'), 'stopped')
  assertEquals((await w.g.get(['work'], ['claim']))[0].claim, undefined)
  let [[to, body]] = await knocks(w)
  assertEquals(to, 'boss')
  assertStringIncludes(body, 'last said “The work remains open.”')
  assertEquals((await w.g.read('.stop')).length, 1)
})

test('session alert through the runner reads back what a tree has spent', async () => {
  let w = await world(quiet)
  await w.g.apply([cost('a', 'kid', 0.25)], { trusted: true })
  let r = runner(w.g, {
    tools: loadTools(sessionDoc, runs({ vocab })),
  })
  await r.ensure()
  let id = mint()
  let answer = answerOf(
    await r.call({
      entity: { eid: id },
      call: {
        to: toolEid('session_alert'),
        args: { session: 'root', alert: ['$1'], limit: ['2pt'] },
      },
    }),
    id,
  )
  let said = String((answer[0].content as Comp).body)
  assertStringIncludes(said, 'has spent $0.25')
  assertStringIncludes(said, 'Alert $1.00')
  assertStringIncludes(said, 'Hard limit 2 plan points')
})

test('a hard limit says nothing until a call still running has answered', async () => {
  let w = await world(quiet)
  await alerting(w)({ limit: '$2' })
  await w.g.apply([{
    entity: { eid: 'bg' },
    entry: { session: 'root' },
    call: { id: 'bg' },
    tool_async: {},
  }, cost('a', 'root', 3)], { trusted: true })
  let asked: number[] = []
  let later = (ms: number) => Promise.resolve(void asked.push(ms))
  await checkSpend(w.g, 'a', { later })
  assertEquals([asked.length, await knocks(w)], [1, []])
  await w.g.apply([{
    entity: { eid: 'bg-done' },
    entry: { session: 'root' },
    result: { call: 'bg' },
  }], { trusted: true })
  await checkSpend(w.g, 'a', { later })
  assertEquals([asked.length, (await knocks(w)).length], [1, 1])
})

test('a limit raised after it was reached holds the tree to the new amount', async () => {
  let w = await world(quiet)
  let set = alerting(w)
  await set({ limit: '$2' })
  await w.g.apply([cost('a', 'root', 3)], { trusted: true })
  await checkSpend(w.g, 'a')
  await set({ limit: '$5' })
  await checkSpend(w.g, 'a')
  assertEquals((await knocks(w)).length, 1)
  await w.g.apply([cost('b', 'root', 3)], { trusted: true })
  await checkSpend(w.g, 'b')
  assertEquals((await knocks(w)).length, 2)
})

test('spawn takes the same settings as session alert', async () => {
  let w = await world(quiet)
  await w.g.apply([{
    entity: { eid: 'go' },
    entry: { session: 'boss' },
    content: { body: 'go' },
    using: { provider: P, model: M },
  }, { entity: { eid: 'spawn-call' }, entry: { session: 'boss' } }], {
    trusted: true,
  })
  let child = String(
    await sessionTools(w.g).find((t) => t.name == 'spawn')!.run(
      { prompt: 'do it', alert: ['2pt'], limit: ['$4'] },
      {
        session: 'boss',
        call: { entity: { eid: 'spawn-call' } },
        entries: () => transcript(w.g, 'boss'),
      },
    ),
  )
  let rows = await w.g.read(line`.spend_alert.session=${child}&*`)
  assertEquals(
    rows.map((b) => {
      let a = b.spend_alert as Comp
      return [a.points ?? a.dollars, !!a.stop, (b.created as Comp).via]
    }).sort(),
    [[2, false, 'boss'], [4, true, 'boss']],
  )
})
