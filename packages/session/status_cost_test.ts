// A session's computed status costs its newest turn, however many turns its
// transcript holds: every get of a conversation's `session` component reads it.
import { line } from '@yaks/query'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model'
import { effectDoc } from '@yaks/effects'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { stepping } from '../sqlite/testing.ts'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  archetypeDoc,
], [kernelKeywords])

// A turn of the transcript `session`: the person's words, the model asked,
// and the prose it answered.
let turn = (session: string, n: number) => [
  {
    entity: { eid: `${session}-said-${n}` },
    entry: { session, seq: 3 * n + 1 },
    content: { body: `words ${n}` },
  },
  {
    entity: { eid: `${session}-ask-${n}` },
    entry: { session, seq: 3 * n + 2 },
    ask: { through: `${session}-said-${n}` },
  },
  {
    entity: { eid: `${session}-reply-${n}` },
    entry: { session, seq: 3 * n + 3 },
    content: { body: `reply ${n}` },
    output: { source: `${session}-ask-${n}` },
  },
]
let turns = (session: string, count: number) =>
  Array.from({ length: count }, (_, n) => turn(session, n)).flat()

// What reading `chat`, `long` turns long, costs, and reading a transcript
// holding only the person's words beside `apart` others a turn each, the way
// the Operator keeps a transcript a turn. 64 asks or fewer is a store small
// enough that a search for an unsequenced ask reads all of them.
let cost = async (long: number, apart: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
  s.install()
  s.raise()
  let g = graph({ storage: s, vocab })
  let others = Array.from({ length: apart }, (_, n) => `t${n}`)
  await g.apply([
    ...['chat', 'new', ...others].map((eid) => ({
      entity: { eid },
      session: {},
    })),
    ...turns('chat', long),
    ...others.flatMap((t) => turns(t, 1)),
    turn('new', 0)[0],
  ], { trusted: true })
  let read = async (eid: string, status: string) => {
    await g.get([eid], ['session'])
    let before = steps()
    let [row] = await g.get([eid], ['session'])
    equal((row.session as { status: string }).status, status)
    return steps() - before
  }
  let query = line`.entity.eid=chat .session.status=running .fields=entity.eid`
  await g.read(query)
  let before = steps()
  equal(await g.read(query), [])
  let filtered = steps() - before
  return [
    await read('chat', 'settled'),
    await read('new', 'running'),
    filtered,
  ]
}

test('reading a session costs its newest turn, not its transcript', async () => {
  let [few] = await cost(5, 0), [many] = await cost(60, 0)
  ok(many < few * 1.2, `${few} VM steps at 5 turns, ${many} at 60`)
})

test("reading a session costs its newest turn, not the store's asks", async () => {
  let [, few] = await cost(1, 4), [, many] = await cost(1, 59)
  ok(many < few * 1.2, `${few} VM steps beside 5 asks, ${many} beside 60`)
})

// Whether a background call is unanswered is sought in the session's own
// entries: a step or a few each, where the status rule costs far more.
test('filtering a session only passes over its earlier turns', async () => {
  let [, , few] = await cost(5, 0), [, , many] = await cost(60, 0)
  ok(many - few < 55 * 3 * 6, `${few} VM steps at 5 turns, ${many} at 60`)
})

let history = async (size: number, ended = false) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  await g.apply([
    { entity: { eid: 'chat' }, session: { ended } },
    {
      entity: { eid: 'input' },
      entry: { session: 'chat', seq: 1 },
      content: { body: 'hello' },
    },
    { entity: { eid: 'stop' }, entry: { session: 'chat', seq: 2 }, stop: {} },
    {
      entity: { eid: 'resume' },
      entry: { session: 'chat', seq: 3 },
      content: { body: 'continue' },
    },
    ...Array.from({ length: size }, (_, i) => ({
      entity: { eid: `output-${i}` },
      entry: { session: 'chat', seq: i + 4 },
      content: { body: 'prose' },
      output: { source: 'chat' },
    })),
    ...ended
      ? [{
        entity: { eid: 'ask' },
        entry: { session: 'chat', seq: size + 4 },
        ask: {},
      }]
      : [],
  ], { trusted: true })
  let query = line`.session.status=stopped .fields=entity.eid`
  await g.read(query)
  return async () => {
    let before = steps()
    equal(
      (await g.read(query)).map((b) => b.entity.eid),
      ended ? ['chat'] : [],
    )
    return steps() - before
  }
}
let brief = await history(10), long = await history(200)
let stoppedBrief = await history(10, true),
  stoppedLong = await history(200, true)

test('a stopped filter skips resumed transcripts without reading their history', async () => {
  let few = await brief(), many = await long()
  ok(many < few * 1.2, `${few} VM steps at 10 outputs, ${many} at 200`)
})

test('an ended unanswered ask stops without reading its history', async () => {
  let few = await stoppedBrief(), many = await stoppedLong()
  ok(many < few * 1.2, `${few} VM steps at 10 outputs, ${many} at 200`)
})

// A harness's transcript with no ask, 60 turns of the person's words, two
// entries of work and a reply: the work is a call and its result, or prose.
let recorded = async (calls: boolean) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  let prose = { content: { body: 'prose' }, output: { source: 'chat' } }
  await g.apply([
    { entity: { eid: 'chat' }, session: {} },
    ...Array.from({ length: 60 }, (_, n) =>
      [
        { content: { body: `words ${n}` } },
        calls ? { call: {} } : prose,
        calls ? { result: { call: `e${4 * n + 2}` } } : prose,
        prose,
      ].map((row, i) => ({
        entity: { eid: `e${4 * n + i + 1}` },
        entry: { session: 'chat', seq: 4 * n + i + 1 },
        ...row,
      }))).flat(),
  ], { trusted: true })
  await g.get(['chat'], ['session'])
  return async () => {
    let before = steps()
    let [row] = await g.get(['chat'], ['session'])
    equal((row.session as { status: string }).status, 'settled')
    return steps() - before
  }
}
let prosed = await recorded(false), called = await recorded(true)

test('a transcript with no ask does not pay for its earlier calls', async () => {
  let plain = await prosed(), worked = await called()
  ok(worked < plain * 1.2, `${plain} VM steps of prose, ${worked} of calls`)
})

// Open sessions at rest whose entries begin before, and end after, `calls`
// background calls of a session that has ended.
let around = async (calls: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  let open = Array.from({ length: 10 }, (_, n) => `open${n}`)
  let trusted = { trusted: true }
  await g.apply([
    ...open.map((eid) => ({ entity: { eid }, session: {} })),
    { entity: { eid: 'busy' }, session: { ended: true } },
    ...open.flatMap((t) => turn(t, 0).slice(0, 2)),
  ], trusted)
  await g.apply(
    Array.from({ length: calls }, (_, i) => ({
      entity: { eid: `call-${i}` },
      entry: { session: 'busy', seq: i + 1 },
      call: {},
      tool_async: {},
    })),
    trusted,
  )
  await g.apply(open.map((t) => turn(t, 0)[2]), trusted)
  let cost = async (query: ReturnType<typeof line>) => {
    await g.read(query)
    let before = steps()
    equal(await g.read(query), [])
    return steps() - before
  }
  return {
    all: () => cost(line`.session.status=running .fields=entity.eid`),
    one: () =>
      cost(line`.entity.eid=open0 .session.status=running .fields=entity.eid`),
  }
}
let quiet = await around(10), crowded = await around(200)

test("filtering open sessions does not read other sessions' background calls", async () => {
  let few = await quiet.all(), many = await crowded.all()
  ok(many < few * 1.2, `${few} VM steps beside 10 calls, ${many} beside 200`)
})

test("filtering one session does not read other sessions' background calls", async () => {
  let few = await quiet.one(), many = await crowded.one()
  ok(many < few * 1.2, `${few} VM steps beside 10 calls, ${many} beside 200`)
})
