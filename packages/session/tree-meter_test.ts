// A subtree's cost excludes inherited and sibling requests; plan points
// describe the current week on the selected account, not dollars.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, graph, identityEid } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { bounded, mem } from '../sqlite/testing.ts'
import { accountEid, modelDoc } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { sessionDoc } from './comp.ts'
import { treeLine } from './meter.ts'
import { measuredOf, treeMeter } from './tree-meter.ts'

let vocab = loadVocab([sessionDoc, modelDoc, toolsDoc, provenanceDoc])
let s = storage(mem(), vocab)
s.install()
let g = graph({ vocab, storage: s })
let claude = identityEid('provider', ['claude'])
let haiku = identityEid('model', ['claude-haiku-5-5'])
let fable = identityEid('model', ['fable'])
let provider = identityEid('provider', ['other'])
let plan = accountEid('/u/.claude-plan')
let elsewhere = accountEid('/u/elsewhere')
let at = '2026-12-21T00:00:00Z'
let session = (eid: string, parent?: string): Bundle => ({
  entity: { eid },
  session: {},
  ...parent ? { spawned: { parent } } : {},
})
let ask = (
  session: string,
  dollars: number,
  account = plan,
  when = at,
): Bundle => ({
  entity: { eid: `ask-${session}-${dollars}` },
  entry: { session, seq: 1 },
  ask: { to: haiku },
  using: { account },
  cost: { dollars },
  usage: { output_tokens: 3_000_000 },
  created: { at: when },
})
await g.apply([
  { entity: { eid: claude }, provider: { name: 'claude' } },
  { entity: { eid: provider }, provider: { name: 'other' } },
  { entity: { eid: haiku }, model: { name: 'claude-haiku-5-5' } },
  { entity: { eid: fable }, model: { name: 'fable' } },
  {
    entity: { eid: elsewhere },
    account: { home: '/u/elsewhere', provider: claude },
  },
  session('root'),
  { ...session('fork', 'root'), fork: { from: 'ask-root-8' } },
  session('sibling', 'root'),
  session('child', 'fork'),
  session('grandkid', 'child'),
  session('quiet', 'fork'),
  ask('root', 8),
  ask('sibling', 9),
  { ...ask('fork', 1), entry: { session: 'fork', seq: 2 } },
  ask('child', 2, elsewhere),
  ask('grandkid', 4),
  {
    ...ask('fork', 0.5, plan, '2026-12-01T00:00:00Z'),
    entry: { session: 'fork', seq: 1 },
  },
  {
    entity: { eid: plan },
    account: { home: '/u/.claude-plan', provider: claude },
  },
  {
    entity: { eid: 'week' },
    rate_limit: {
      account: plan,
      provider: claude,
      used: 32,
      window: 10080,
      resets: '2026-12-26T00:57:36Z',
    },
  },
  {
    entity: { eid: 'fable-cap' },
    rate_limit: {
      account: plan,
      provider: claude,
      model: fable,
      used: 9,
      window: 10080,
      resets: '2026-12-26T00:57:36Z',
    },
  },
  {
    entity: { eid: 'stale-provider' },
    rate_limit: {
      account: plan,
      provider,
      used: 91,
      window: 10080,
      at: '2026-12-21T01:00:00Z',
      resets: '2026-12-26T00:57:36Z',
    },
  },
], { trusted: true })

test('a fork sees its position and owned spend, including each child and its descendants', async () => {
  let t = await treeMeter(g, 'fork', plan, Date.parse(at))
  assertEquals([t.path, t.fork, t.descendants], [['#root', '#fork'], true, 3])
  assertEquals([t.own.dollars, t.own.latest, t.total.dollars], [1.5, 1, 7.5])
  assertEquals(t.children.map((c) => [c.id, c.own.dollars, c.spend.dollars]), [
    ['#child', 2, 6],
    ['#quiet', undefined, undefined],
  ])
  assertEquals(t.plan, {
    account: '.claude-plan',
    used: 32,
    paced: 28,
    points: 2,
    other: 0,
  })
  assertEquals(
    treeLine(t).includes('.claude-plan: 32 points used; weekly pace 28 points'),
    true,
  )
})

test('a meter says when the account holds a reset', async () => {
  let reset = '2026-12-25T07:59:00.000Z'
  let row = { entity: { eid: 'reset' } }
  await g.apply([{ ...row, plan_reset: { account: plan, expires: reset } }])
  let read = async () => (await treeMeter(g, 'fork', plan, Date.parse(at))).plan
  assertEquals((await read())?.reset, reset)
  await g.apply([{ ...row, plan_reset: { used_at: at } }])
  assertEquals((await read())?.reset, undefined)
})

test('a meter read again counts what each session appended since, and nothing twice', async () => {
  let before = await treeMeter(g, 'root', plan, Date.parse(at))
  await g.apply([
    { ...ask('child', 16), entry: { session: 'child', seq: 5 } },
    { ...ask('quiet', 32), entry: { session: 'quiet', seq: 1 } },
  ], { trusted: true })
  let after = await treeMeter(g, 'root', plan, Date.parse(at))
  assertEquals(after.total.dollars, before.total.dollars! + 48)
  assertEquals(
    (await treeMeter(g, 'fork', plan, Date.parse(at))).children
      .map((c) => [c.id, c.own.dollars, c.spend.dollars]),
    [
      ['#child', 18, 22],
      ['#quiet', 32, 32],
    ],
  )
})

// A tree of hundreds of sessions, on an engine that reads no longer a
// statement than workerd does.
let wide = storage(bounded({ sqlLength: 100_000 }), vocab)
wide.install()
let many = graph({ vocab, storage: wide })
let helpers = Array.from({ length: 300 }, (_, i) => `helper-${i}`)
await many.apply(
  helpers.flatMap((eid) => [session(eid), ask(eid, 1)]),
  { trusted: true },
)
await measuredOf(many, helpers[0], helpers)
await many.apply([
  { ...ask('helper-299', 2), entry: { session: 'helper-299', seq: 2 } },
], { trusted: true })

test('a tree of hundreds of sessions is metered again within what the engine reads', async () => {
  assertEquals((await measuredOf(many, helpers[0], helpers)).length, 301)
})
