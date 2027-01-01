// One word, one meaning: the ways a caller can say which run it means, and
// the actor that run writes as.

import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { graph, Refused } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { ids } from '@yaks/id/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { humanCaller, sessionFor, speaking, waitedOn } from './who.ts'
import { sessions } from './plugin.ts'

let spine: VocabDoc = {
  $defs: {
    person: { component: true, properties: {} },
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
  },
}

let vocab = loadVocab([sessionDoc, spine])

// Two runs: one the graph numbered (so a person can say `S-1`), one a harness
// named and nothing else knows about.
let runs = (() => {
  let s = ram(vocab, { number: true })
  let g = graph({ storage: s, vocab, plugins: [ids(vocab)] })
  g.apply([
    { entity: { eid: 's1' }, session: { id: 'abc', actor: 'p1', ended: true } },
    { entity: { eid: 's2' }, session: { id: 'def' } },
    { entity: { eid: 'p1' }, person: {} },
  ], { trusted: true })
  return g
})()

let presenceStorage = ram(vocab, {
  computed: {
    'session.status': () => {
      throw new Error('unneeded status')
    },
  },
})
let presence = graph({ storage: presenceStorage, vocab })
await presence.apply([
  { entity: { eid: 'empty-session' }, session: {} },
  { entity: { eid: 'null-session' }, session: { id: null } },
  { entity: { eid: 'human' }, person: {} },
], { trusted: true })

for (let id of ['empty-session', 'null-session']) {
  test(`caller presence does not summarize ${id}`, async () => {
    assertEquals(await humanCaller(presence, { via: id }), false)
    assertEquals(await humanCaller(presence, { via: id }, id), true)
  })
}
test('a human caller tolerates undeclared automation components', async () => {
  assertEquals(
    await humanCaller(presence, { by: 'human', via: 'missing' }),
    true,
  )
})

let found = async (said: string) => (await sessionFor(runs, said))?.entity.eid

test('a run is reached by its eid, its human id, or its own name', async () => {
  assertEquals(await found('s1'), 's1')
  assertEquals(await found('S-1'), 's1')
  assertEquals(await found('abc'), 's1')
  assertEquals(await found('def'), 's2')
})

test('a word no run answers to reaches nothing', async () => {
  assertEquals(await found('nothing-here'), undefined)
  assertEquals(await found(''), undefined)
})

test('caller identity distinguishes another agent from the transcript itself', async () => {
  assertEquals(await humanCaller(runs, { by: 'p1', via: 's1' }), false)
  assertEquals(await humanCaller(runs, { by: 'p1', via: 's1' }, 's1'), true)
  assertEquals(await humanCaller(runs, { by: 's2', via: 's1' }, 's1'), false)
})

test('an id that names no run is refused, never taken for a name', async () => {
  await assertRejects(() => found('S-404'), Refused, 'S-404 names nothing')
})

let waits = graph({ storage: ram(vocab), vocab })
await waits.apply([
  { entity: { eid: 'live' }, session: { operator: true } },
  ...[['urgent', true], ['plain', false]].flatMap(([eid, realtime]) => [
    { entity: { eid: String(eid) }, session: {} },
    {
      entity: { eid: `${eid}-asked` },
      entry: { session: String(eid), seq: 1 },
      using: { realtime },
    },
  ]),
], { trusted: true })

test('a person waits on what they or the operator force, and on what realtime work runs', async () => {
  let said = (force: boolean) =>
    Promise.all(
      [undefined, 'live', 'urgent', 'plain', 'unknown'].map((via) =>
        waitedOn(waits, via, force)
      ),
    )
  assertEquals(await said(true), [true, true, true, false, false])
  assertEquals(await said(false), [false, false, true, false, false])
})

// Runs of every kind, and the actor each works as.
let works = (() => {
  let words = loadVocab([sessionDoc, spine, {
    $defs: {
      project: { component: true, properties: {} },
      persona: {
        component: true,
        properties: { home: { type: 'string', ref: 'project' } },
      },
      filed: {
        component: true,
        properties: { project: { type: 'string', ref: 'project' } },
      },
    },
  }])
  let g = graph({ storage: ram(words), vocab: words })
  g.apply([
    { entity: { eid: 'p1' }, person: {} },
    { entity: { eid: 'tasks' }, project: {} },
    { entity: { eid: 'lab' }, project: {} },
    { entity: { eid: 'common' }, persona: { home: 'tasks' } },
    { entity: { eid: 'oracle' }, persona: {} },
    { entity: { eid: 'worn' }, session: { actor: 'p1', persona: 'common' } },
    { entity: { eid: 'worn' }, filed: { project: 'lab' } },
    { entity: { eid: 'homeless' }, session: { persona: 'oracle' } },
    { entity: { eid: 'named' }, session: { actor: 'p1' } },
    { entity: { eid: 'named' }, filed: { project: 'lab' } },
    { entity: { eid: 'filed' }, session: {}, filed: { project: 'lab' } },
    { entity: { eid: 'filed' }, spawned: { parent: 'worn' } },
    { entity: { eid: 'child' }, session: {}, spawned: { parent: 'worn' } },
    {
      entity: { eid: 'grandchild' },
      session: {},
      spawned: { parent: 'child' },
    },
    {
      entity: { eid: 'forked' },
      session: { persona: 'oracle' },
      spawned: { parent: 'worn' },
    },
    { entity: { eid: 'nobody' }, session: {} },
  ], { trusted: true })
  return g
})()

for (
  let [run, by] of [
    ['worn', 'common'],
    ['homeless', 'oracle'],
    ['named', 'p1'],
    ['filed', 'lab'],
    ['child', 'common'],
    ['grandchild', 'common'],
    ['forked', 'oracle'],
  ]
) {
  test(`${run} writes by ${by}, through itself`, async () => {
    let s = (await works.get([run]))[0]
    assertEquals(await speaking(works, s), { by, via: run })
  })
}

test('a run that works for nobody leaves by unsaid, never itself', async () => {
  let s = (await works.get(['nobody']))[0]
  assertEquals(await speaking(works, s), { via: 'nobody' })
})

test("a run's own name addresses it when a session is meant, and only then", async () => {
  let s = ram(vocab, { number: true })
  let g = graph({ storage: s, vocab, plugins: [ids(vocab), sessions()] })
  await g.apply([{ entity: { eid: 's1' }, session: { id: 'abc' } }])
  assertEquals(
    await g.address(['abc', 's1'], 'session'),
    new Map([['abc', 's1']]),
  )
  assertEquals(await g.address(['abc']), new Map())
})

test('session resolution can project identity without reading transcript history', async () => {
  for (let said of ['s1', 'abc']) {
    let row = await sessionFor(runs, said, ['session.id', 'session.actor'])
    assertEquals(row?.session, { id: 'abc', actor: 'p1' })
    assertEquals(await speaking(runs, row!), { by: 'p1', via: 's1' })
  }
})

let collision = graph({ storage: ram(vocab), vocab })
await collision.apply([
  { entity: { eid: 'same' }, session: { id: 'other' } },
  { entity: { eid: 'selected' }, session: { id: 'same', actor: 'person' } },
  { entity: { eid: 'person' }, person: {} },
  { entity: { eid: 'first' }, session: { id: 'duplicate' } },
  { entity: { eid: 'second' }, session: { id: 'duplicate' } },
])

test('an explicit session id selects its transcript even when an eid collides', async () => {
  assertEquals((await sessionFor(collision, 'same'))?.entity.eid, 'same')
  let row = await sessionFor(collision, { id: 'same' }, [
    'session.id',
    'session.actor',
  ])
  assertEquals(row?.entity.eid, 'selected')
  assertEquals(row?.session, { id: 'same', actor: 'person' })
  assertEquals(await sessionFor(collision, { id: 'selected' }), undefined)
})

test('an explicit session id keeps the same first match as an unresolved name', async () => {
  let named = await sessionFor(collision, 'duplicate', ['session.id'])
  assertEquals(named?.entity.eid, 'first')
  assertEquals(
    (await sessionFor(collision, { id: 'duplicate' }, ['session.id']))?.entity
      .eid,
    named?.entity.eid,
  )
})
