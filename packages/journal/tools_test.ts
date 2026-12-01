/// <reference lib="deno.ns" />
// What `history` answers: one bundle per committed batch, newest first,
// shaped like the write that made it and stamped with who made it. Plus the
// two things only a log can say — a death comes back as `$delete`, and an
// entity nothing ever touched has no history rather than an error.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { derived, NOW, sync, wiki, wikiGraph } from './testing.ts'
import { journalDoc } from './vocab.ts'
import { runs } from './tools.ts'

let fixture = () => {
  let { g, j, storage } = wikiGraph()
  return {
    g,
    j,
    tools: runs({ storage, vocab: wiki, derived }),
    apply: (bundles: Bundle[]) => sync(g.apply(bundles)),
  }
}

// What a host hands a run: the call, its entity already the eid it names (the
// runner resolves what a person typed, @yaks/tools), and the graph.
let history = async (
  tools: ReturnType<typeof runs>,
  args: Record<string, unknown>,
) =>
  await tools.history!(
    { entity: { eid: 'c1' }, call: { args } },
    {} as Graph,
  ) as Bundle[]

let comp = (b: Bundle, name: string) => b[name] as Comp

test('the journal declares its tools and implements them', () => {
  assertEquals(
    loadTools(journalDoc, runs({ storage: wikiGraph().storage, vocab: wiki }))
      .map((t) => [
        t.name,
        t.noun,
        t.verb,
      ]),
    [
      ['history', 'history', undefined],
      ['branch_new', 'branch', 'new'],
      ['branch_list', 'branch', 'list'],
      ['branch_delete', 'branch', 'delete'],
      ['branch_restore', 'branch', 'restore'],
      ['branch_merge', 'branch', 'merge'],
    ],
  )
})

test('a history is the batches that touched it, newest first', async () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' } }])
  f.apply([{
    entity: { eid: 'p1' },
    page: { title: 'Retro' },
    $actor: { by: 'ada', via: 'cli' },
  }])
  let said = await history(f.tools, { entity: 'p1' })
  assertEquals(said.map((b) => comp(b, 'page')), [
    { title: 'Retro' },
    { title: 'Kickoff' },
  ])
  assertEquals(said.map((b) => b.entity.eid), ['p1', 'p1'])
  // Who wrote it, when, and through what — the unowned batch says the moment
  // alone rather than an actor nobody was.
  assertEquals(comp(said[0], '_tx'), { seq: 2, at: NOW, by: 'ada', via: 'cli' })
  assertEquals(comp(said[1], '_tx'), { seq: 1, at: NOW })
})

test('a limit counts back from the newest', async () => {
  let f = fixture()
  for (let title of ['one', 'two', 'three']) {
    f.apply([{ entity: { eid: 'p1' }, page: { title } }])
  }
  let said = await history(f.tools, { entity: 'p1', limit: 2 })
  assertEquals(said.map((b) => comp(b, 'page').title), ['three', 'two'])
})

test('history uses the committed reader when the host lends one', async () => {
  let { storage, g } = wikiGraph()
  let local = { storage, vocab: wiki, derived }
  await g.apply([{
    entity: { eid: 'p1' },
    page: { title: 'From the journal' },
  }])
  let reader = runs(local)
  let invoked: string[] = []
  let tools = runs({
    ...local,
    reader: {
      tool: async (name, call) => {
        invoked.push(name)
        return await reader[name]!(call, g)
      },
    },
  })
  let [said] = await history(tools, { entity: 'p1', limit: 1 })
  assertEquals(comp(said, 'page'), { title: 'From the journal' })
  assertEquals(invoked, ['history'])
})

test('a death answers as the death it was', async () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' } }])
  f.apply([{ entity: { eid: 'p1' }, $delete: true }])
  let [said] = await history(f.tools, { entity: 'p1' })
  assertEquals(said.$delete, true)
  assert(!said.page, 'a death carries no properties forward')
})

test('nothing ever written about has no history, and no entity is a refusal', async () => {
  let f = fixture()
  assertEquals(await history(f.tools, { entity: 'nobody' }), [])
  let refused = await history(f.tools, { entity: '  ' }).catch((e) => e)
  assertEquals((refused as Error).name, 'Refused')
})
