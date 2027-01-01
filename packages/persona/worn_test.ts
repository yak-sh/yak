// What a persona holds, gathered off the graph: which tier a doc lands in, the
// order they arrive in, how a carried persona folds in, and the tools it
// offers.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { isPromise } from '@yaks/fp'
import { type Bundle, type Graph } from '@yaks/graph'
import {
  edgeless,
  held,
  link,
  memory,
  said,
  says,
  thin,
  voiced,
  world,
} from './testing.ts'
import { fold, offer, wear } from './worn.ts'
import { voice, type Worn } from './voice.ts'

// Sync in, sync out: @yaks/ram answers immediately, so a test that had to
// await would be saying the gather went somewhere it should not have.
let now = (g: Graph, eid: string, vocab = said): Worn | undefined => {
  let worn = wear(held(g), vocab)(eid)
  assert(!isPromise(worn), 'the gather went async over a Map')
  return worn
}

let ids = (bundles: Bundle[]) => bundles.map((b) => b.entity.eid)

// One persona, its two tiers, and a second persona under it.
let graph = (...bundles: Bundle[]): Graph => {
  let g = world()
  g.apply([
    voiced('n1', 'Shep', 'the voice'),
    memory('m1', 'one', 'first'),
    memory('m2', 'two', 'second'),
    memory('m3', 'three', 'third'),
    ...bundles,
  ])
  return g
}

test('contains carries the doc, reads only names it', () => {
  let g = graph(link('n1', 'contains', 'm1'), link('n1', 'reads', 'm2'))
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.contains), ['m1'])
  assertEquals(ids(worn.names), ['m2'])
  assertEquals(worn.persona.entity.eid, 'n1')
})

test('the authored order is the order: ord first, then the end it points at', () => {
  let g = graph(
    link('n1', 'contains', 'm3', 1),
    link('n1', 'contains', 'm1', 9),
    link('n1', 'contains', 'm2', 2),
  )
  assertEquals(ids(now(g, 'n1')!.contains), ['m3', 'm2', 'm1'])
})

test('an unordered link sorts after the ordered ones, stably', () => {
  let g = graph(
    link('n1', 'contains', 'm3'),
    link('n1', 'contains', 'm2'),
    link('n1', 'contains', 'm1', 1),
  )
  assertEquals(ids(now(g, 'n1')!.contains), ['m1', 'm2', 'm3'])
})

test('a carried persona folds in: its voice is carried and its tiers join', () => {
  let g = graph(
    voiced('n2', 'base', 'the floor'),
    link('n1', 'contains', 'n2'),
    link('n2', 'contains', 'm1'),
    link('n2', 'reads', 'm2'),
  )
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.contains), ['n2', 'm1'])
  assertEquals(ids(worn.names), ['m2'])
})

test('a named persona is only named — what it holds stays where it is', () => {
  let g = graph(
    voiced('n2', 'base', 'the floor'),
    link('n1', 'reads', 'n2'),
    link('n2', 'contains', 'm1'),
  )
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.contains), [])
  assertEquals(ids(worn.names), ['n2'])
})

test('a doc carried and named is carried once', () => {
  let g = graph(
    voiced('n2', 'base', 'the floor'),
    link('n1', 'reads', 'm1'),
    link('n1', 'contains', 'n2'),
    link('n2', 'contains', 'm1'),
  )
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.contains), ['n2', 'm1'])
  assertEquals(ids(worn.names), [])
})

test('a ring of personas ends the gather rather than spinning', () => {
  let g = graph(
    voiced('n2', 'base', 'the floor'),
    link('n1', 'contains', 'n2'),
    link('n2', 'contains', 'n1'),
    link('n2', 'contains', 'm1'),
  )
  assertEquals(ids(now(g, 'n1')!.contains), ['n2', 'm1'])
})

// A space's persona n1 worn on a base kept in another store: the platform's
// b1, which contains m9 and is worn on b2.
let on = (base: string): Bundle => ({
  ...voiced('n1', 'Shep', 'the voice'),
  persona: { base },
})
let platform = world()
platform.apply([
  { ...voiced('b1', 'Operator', 'the platform'), persona: { base: 'b2' } },
  voiced('b2', 'floor', 'under it all'),
  memory('m9', 'nine', 'the guide'),
  link('b1', 'contains', 'm9'),
])
let layered = (g: Graph, eid = 'n1') => {
  let worn = wear(held(g), said, held(platform))(eid)
  assert(!isPromise(worn), 'the gather went async over a Map')
  return worn
}

test('a persona worn on a base kept elsewhere says the base first, then its own', () => {
  let worn = layered(graph(on('b1'), link('n1', 'contains', 'm1')))!
  assertEquals(worn.persona.entity.eid, 'b2')
  assertEquals(ids(worn.contains), ['b1', 'm9', 'n1', 'm1'])
})

test('a base that is not there leaves the persona as it is', () => {
  let worn = layered(graph(on('gone'), link('n1', 'contains', 'm1')))!
  assertEquals(worn.persona.entity.eid, 'n1')
  assertEquals(ids(worn.contains), ['m1'])
})

test('a ring of bases ends the stack rather than spinning', () => {
  let g = graph(
    { ...voiced('n2', 'ring', 'round'), persona: { base: 'n1' } },
    on('n2'),
  )
  let worn = wear(held(g), said)('n1')
  assert(!isPromise(worn))
  assertEquals(worn!.persona.entity.eid, 'n2')
  assertEquals(ids(worn!.contains), ['n1'])
})

test('a proposal is said only once somebody approves it', () => {
  let g = graph(
    { entity: { eid: 'm1' }, proposed: {} },
    { entity: { eid: 'm2' }, proposed: {}, decided: { verdict: 'declined' } },
    { entity: { eid: 'm3' }, proposed: {}, decided: { verdict: 'approved' } },
    link('n1', 'contains', 'm1'),
    link('n1', 'reads', 'm2'),
    link('n1', 'reads', 'm3'),
  )
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.contains), [])
  assertEquals(ids(worn.names), ['m3'])
})

test('an entity that is not a persona is nobody to wear', () => {
  let g = graph()
  assertEquals(now(g, 'm1'), undefined)
  assertEquals(now(g, 'nothing-at-all'), undefined)
})

test('a relation this vocabulary never declares contributes nothing', () => {
  // A host with no @yaks/task composed has no `contains`; the persona still
  // speaks, and still names what it reads.
  let g = world(thin)
  g.apply([
    voiced('n1', 'Shep', 'the voice'),
    memory('m1', 'one', 'first'),
    link('n1', 'reads', 'm1'),
  ])
  let worn = now(g, 'n1', thin)!
  assertEquals(ids(worn.contains), [])
  assertEquals(ids(worn.names), ['m1'])
})

test('a graph that keeps no links has its persona speak alone', () => {
  let g = world(edgeless)
  g.apply([voiced('n1', 'Shep', 'the voice'), memory('m1', 'one', 'x')])
  let worn = now(g, 'n1', edgeless)!
  assertEquals([worn.persona.entity.eid, worn.contains, worn.names], [
    'n1',
    [],
    [],
  ])
})

// n1 contains the tool topic_find and the persona n2, which contains search;
// n3 contains no tool.
let tooled = graph(
  voiced('n2', 'base', 'the floor'),
  voiced('n3', 'bare', 'no tools'),
  { entity: { eid: 't1' }, tool: { name: 'topic_find' } },
  { entity: { eid: 't2' }, tool: { name: 'search' } },
  link('n1', 'contains', 't1'),
  link('n1', 'contains', 'n2'),
  link('n2', 'contains', 't2'),
  link('n2', 'contains', 'm1'),
)
let toolsWorn = now(tooled, 'n1')!

test('a persona offers the tools it contains, and those a persona it carries contains', () => {
  assertEquals(offer(toolsWorn), ['topic_find', 'search'])
})

test('a contained tool is never carried or said', () => {
  assertEquals(ids(toolsWorn.contains), ['n2', 'm1'])
  assert(!voice(said)(toolsWorn).includes('topic_find'))
})

test('a persona containing no tool offers nothing, leaving the runner its own', () => {
  assertEquals(offer(now(tooled, 'n3')), undefined)
})

// n1 contains the saved query q1 and the persona n2, which contains q2.
let asking = graph(
  voiced('n2', 'base', 'the floor'),
  { entity: { eid: 'q1' }, doc: { title: 'open' }, board: { query: '.a' } },
  { entity: { eid: 'q2' }, doc: { title: 'answered' }, board: { query: '.b' } },
  link('n1', 'contains', 'q1'),
  link('n1', 'contains', 'n2'),
  link('n2', 'contains', 'q2'),
)

test('a contained saved query is run at delivery, never carried or said', () => {
  let worn = now(asking, 'n1')!
  assertEquals(ids(worn.queries), ['q1', 'q2'])
  assertEquals(ids(worn.contains), ['n2'])
  assert(!voice(said)(worn).includes('open'))
})

test('personas folded as one run every query once', () => {
  let one = now(asking, 'n1')!, two = now(asking, 'n2')!
  assertEquals(ids(fold(two, one).queries), ['q2', 'q1'])
})

// n1 works for p1, which s1 is filed under; n2 is p1's common persona. Goals
// hold for p1, s1, another project, everywhere, and one is put away and one
// only proposed.
let aims = (...bundles: Bundle[]) =>
  graph(
    { ...voiced('n1', 'Shep', 'the voice'), persona: { home: 'p1' } },
    { ...voiced('n2', 'common', 'for all'), persona: { home: 'p1' } },
    { entity: { eid: 'p1' }, project: {} },
    { entity: { eid: 's1' }, project: {}, filed: { project: 'p1' } },
    { entity: { eid: 'p2' }, project: {} },
    link('p1', 'contains', 'n2'),
    aim('g1', { scope: 'p1', measure: 'p95' }),
    aim('g2', {}),
    aim('g3', { scope: 's1' }),
    aim('g4', { scope: 'p2' }),
    { ...aim('g5', { scope: 'p1' }), archived: {} },
    { ...aim('g6', { scope: 'p1' }), proposed: {} },
    ...bundles,
  )
// The store numbers them in the order they are written: g1 is V-1.
let aim = (eid: string, goal: Record<string, string>): Bundle =>
  says(eid, eid, 'why', { goal })

test('a persona running a project carries the open goals of it, its sub-projects and everywhere', () => {
  assertEquals(ids(now(aims(), 'n1')!.goals), ['g1', 'g2', 'g3'])
})

test('sub-projects are run at any depth, less an archived one', () => {
  let g = aims(
    { entity: { eid: 's2' }, project: {}, filed: { project: 's1' } },
    {
      entity: { eid: 's3' },
      project: {},
      filed: { project: 'p1' },
      archived: {},
    },
    { entity: { eid: 's4' }, project: {}, filed: { project: 'p2' } },
    aim('g7', { scope: 's2' }),
    aim('g8', { scope: 's3' }),
    aim('g9', { scope: 's4' }),
  )
  assertEquals(ids(now(g, 'n1')!.goals), ['g1', 'g2', 'g3', 'g7'])
})

test("the project's common persona carries no goals, and neither does a homeless one", () => {
  let g = aims(voiced('n3', 'base', 'nowhere'))
  assertEquals(ids(now(g, 'n2')!.goals), [])
  assertEquals(ids(now(g, 'n3')!.goals), [])
})

test('a goal is said a line apiece, its title and its measure', () => {
  let text = voice(said)(now(aims(), 'n1')!)
  assert(text.includes('- V-1 g1 — measure: p95\n- V-2 g2\n- V-3 g3\n'), text)
  assert(!text.includes('why'))
})

test('a goal the persona also reads is said once, as a goal', () => {
  let worn = now(aims(link('n1', 'reads', 'g1')), 'n1')!
  assertEquals([ids(worn.goals), ids(worn.names)], [['g1', 'g2', 'g3'], []])
})

// A glossary: n1 contains the topics space and app; space requires app and
// operator, and operator requires space back.
let topic = (eid: string, title: string, cover: string): Bundle =>
  says(eid, title, cover, { topic: { name: title.toLowerCase() } })
let glossed = (...more: Bundle[]) =>
  graph(
    topic('q1', 'Space', 'a place'),
    topic('q2', 'App', 'a thing a *Space* made'),
    topic('q3', 'Operator', 'the agent of a *Space*'),
    link('n1', 'contains', 'q1', 1),
    link('q1', 'requires', 'q3', 1),
    link('q3', 'requires', 'q1'),
    ...more,
  )
let shape = (ts: Worn['topics']): unknown[] =>
  ts.map((t) =>
    t.needs.length ? [t.b.entity.eid, shape(t.needs)] : t.b.entity.eid
  )

test('a topic a persona contains is a line of its glossary, never a document', () => {
  let worn = now(glossed(), 'n1')!
  assertEquals(ids(worn.contains), [])
  assertEquals(shape(worn.topics), [['q1', ['q3']]])
  let text = voice(said)(worn)
  assert(text.includes('## Topics'), text)
  assert(
    text.includes(
      '- [Space](#q1): a place\n  - [Operator](#q3): the agent of a *Space*',
    ),
    text,
  )
})

test('a topic is drawn once: a ring ends, and one the persona lists stays at the top', () => {
  let worn = now(
    glossed(
      link('n1', 'contains', 'q2', 2),
      link('q1', 'requires', 'q2', 2),
      link('q3', 'requires', 'q2'),
    ),
    'n1',
  )!
  assertEquals(shape(worn.topics), [['q1', ['q3']], 'q2'])
})

test('a topic in the glossary is not also a Read, and folds in once', () => {
  let g = glossed(
    voiced('n2', 'base', 'the floor'),
    link('n1', 'reads', 'q3'),
    link('n1', 'contains', 'n2'),
    link('n2', 'contains', 'q3'),
    link('n2', 'contains', 'q2'),
  )
  let worn = now(g, 'n1')!
  assertEquals(ids(worn.names), [])
  // n2 lists q3 itself, so it stays at the top rather than under q1.
  assertEquals(shape(worn.topics), ['q1', 'q2', 'q3'])
  let base = now(g, 'n2')!
  assertEquals(shape(fold(base, now(glossed(), 'n1')!).topics), ['q2', ['q3', [
    'q1',
  ]]])
})

test('a project that is a topic is listed, its board not delivered', () => {
  let g = graph(
    { ...topic('p9', 'Site', 'a project'), board: { query: '.task' } },
    link('n1', 'contains', 'p9'),
  )
  let worn = now(g, 'n1')!
  assertEquals([shape(worn.topics), ids(worn.queries)], [['p9'], []])
})
