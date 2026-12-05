// A page of the few asks an Operator has pending, behind its reader's screen,
// in a store that keeps no count (a Durable Object's): `.entry.session
// .operator_session.person=P&.ask&.provisional&.order=-created.at&.limit=16`
// drove from `ask`, the first component it names, and walked every moment of
// the index for a pending ask, 148,209 rows (bug 83eea668). Bounded looks
// find `provisional` the fewer, and the page reads its few owners.
import { graph } from '@yaks/graph'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { whole } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    person: { component: true },
    owner: {
      component: true,
      properties: { person: { type: 'string', ref: 'person', index: true } },
    },
    session: { component: true },
    operator_session: {
      component: true,
      properties: { person: { type: 'string', ref: 'person' } },
    },
    entry: {
      component: true,
      unique: [['session', 'seq']],
      properties: {
        session: { type: 'string', ref: 'session', index: true },
        seq: { type: 'number' },
      },
    },
    ask: { component: true },
    output: { component: true },
    provisional: { component: true, properties: { note: { type: 'string' } } },
    created: {
      component: true,
      properties: { at: { type: 'string', index: true } },
    },
  },
}])

let q = whole(
  `.entry.session.operator_session.person=ada&.ask&.provisional` +
    `&.order=-created.at&.limit=16&.fields=entry.session,created.at`,
)
let visibility = { entity: '(.owner.person=ada|!owner)' }
let SESSIONS = ['op', 'theirs', 'other']

// `n` moments across Ada's Operator, Bo's and a plain session, every other
// one an ask; Bo has three asks pending, and Ada one when `pending`.
let store = async (n: number, pending = false) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  let g = graph({ storage: s, vocab, plugins: [archetypes()] })
  await g.apply([
    { entity: { eid: 'ada' }, person: {} },
    { entity: { eid: 'bo' }, person: {} },
    { entity: { eid: 'op' }, session: {}, operator_session: { person: 'ada' } },
    {
      entity: { eid: 'theirs' },
      session: {},
      operator_session: { person: 'bo' },
      owner: { person: 'bo' },
    },
    { entity: { eid: 'other' }, session: {} },
  ])
  let at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
  await g.apply(Array.from({ length: n }, (_, i) => ({
    entity: { eid: `e${i}` },
    entry: { session: SESSIONS[i % 3], seq: i + 1 },
    ...i % 2 ? { ask: {} } : { output: {} },
    ...i % 2 && (i % 3 == 1 && i < 40 || pending && i == 9)
      ? { provisional: { note: 'waiting' } }
      : {},
    created: { at: at(i) },
  })))
  await g.read(q, { visibility })
  let before = steps()
  let rows = await g.read(q, { visibility })
  return { eids: rows.map((r) => r.entity.eid), steps: steps() - before }
}

let few = await store(400), many = await store(4000)

test('an Operator with no ask pending reads its pending asks in a few rows', () => {
  equal([few.eids, many.eids], [[], []])
  ok(many.steps < few.steps * 1.5, `${few.steps} then ${many.steps} steps`)
})

test('an Operator reads the ask it has pending', async () => {
  equal((await store(400, true)).eids, ['e9'])
})

test('a store that never held a pending ask reads none, its table never looked into', async () => {
  let s = storage(stepping().driver, vocab)
  s.install()
  let g = graph({ storage: s, vocab, plugins: [archetypes()] })
  await g.apply([
    { entity: { eid: 'ada' }, person: {} },
    { entity: { eid: 'op' }, session: {}, operator_session: { person: 'ada' } },
    ...Array.from({ length: 80 }, (_, i) => ({
      entity: { eid: `e${i}` },
      entry: { session: 'op', seq: i + 1 },
      ask: {},
    })),
  ])
  equal(await g.read(q, { visibility }), [])
})
