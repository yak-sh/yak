// A batch's bundles joined on one name are each sought on their own. Joined to
// each other they were paired within every value of it: a session's asks with
// each of its texts, which held a read lane 772 s (bug 22f2aaed).
import { answers, type Bundle, graph } from '@yaks/graph'
import { batch } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { bounded, seed, stepping } from './testing.ts'

let ref = { type: 'string', ref: 'entity', index: true } as const
let vocab = loadVocab({
  $defs: {
    entity: { component: true },
    session: { component: true, properties: {} },
    entry: { component: true, properties: { session: ref, by: ref } },
    ask: { component: true, properties: {} },
    text: { component: true, properties: {} },
    person: { component: true, properties: {} },
    vouch: { component: true, properties: { of: ref, by: ref } },
  },
})
let entries = (n: number): Bundle[] => [
  { entity: { eid: 's' }, session: {} },
  { entity: { eid: 'bare' }, session: {} },
  { entity: { eid: 'bare-ask' }, entry: { session: 'bare' }, ask: {} },
  ...Array.from({ length: n }, (_, i) => ({
    entity: { eid: `e${i}` },
    entry: { session: 's' },
    ...i % 2 ? { ask: {} } : { text: {} },
  })),
]
let LINE = '$s .session; .entry.session=$s .ask; .entry.session=$s .text'

let cost = async (n: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  seed(store, entries(n))
  let g = graph({ storage: store, vocab })
  let before = steps()
  let [sessions] = await answers(g, batch(LINE)) as Bundle[][]
  equal(sessions.map((b) => b.entity.eid), ['s'])
  return steps() - before
}

test('bundles joined on one name cost their rows, not the pairs of them', async () => {
  let few = await cost(200), many = await cost(800)
  ok(many < few * 6, `${few} -> ${many} steps`)
})

let said = async (rows: Bundle[], line: string, driver = bounded({})) => {
  let store = storage(driver, vocab)
  store.install()
  seed(store, rows)
  let all = await answers(graph({ storage: store, vocab }), batch(line))
  return (all as Bundle[][]).map((a) => a.map((b) => b.entity.eid).sort())
}

test('names bundles share beside the row’s own still agree on one row', async () => {
  let rows: Bundle[] = [
    ...['ada', 'bo'].map((eid) => ({ entity: { eid }, person: {} })),
    ...['s1', 's2'].map((eid) => ({ entity: { eid }, session: {} })),
    { entity: { eid: 'e1' }, entry: { session: 's1', by: 'ada' }, ask: {} },
    { entity: { eid: 'e2' }, entry: { session: 's2', by: 'ada' }, ask: {} },
    { entity: { eid: 't1' }, entry: { session: 's1', by: 'ada' }, text: {} },
    { entity: { eid: 't2' }, entry: { session: 's2', by: 'bo' }, text: {} },
    { entity: { eid: 'v1' }, vouch: { of: 's1', by: 'ada' } },
    { entity: { eid: 'v2' }, vouch: { of: 's2', by: 'bo' } },
  ]
  // s2's ask and text are by different people.
  equal(
    await said(
      rows,
      '$s .session; .entry.session=$s .entry.by=$p .ask; ' +
        '.entry.session=$s .entry.by=$p .text; $p .person',
    ),
    [['s1'], ['e1'], ['t1'], ['ada']],
  )
  // No one bundle holds both of the vouch's names, and a third ties them.
  equal(
    await said(
      rows,
      '.vouch.of=$s .vouch.by=$p; $s .session; $p .person; ' +
        '.entry.session=$s .entry.by=$q .ask; .entry.by=$q .entry.by=$p .text',
    ),
    [['v1'], ['s1'], ['ada'], ['e1'], ['t1']],
  )
})

test('a batch of many bundles on one name fits an engine of five-arm compounds', async () => {
  let line = LINE + '; .entry.session=$s'.repeat(6)
  let [sessions] = await said(entries(4), line, bounded({ compoundSelect: 5 }))
  equal(sessions, ['s'])
})
