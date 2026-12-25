// The edge as a graph plugin: a link states itself, is named by what it says,
// dies with either end, and cannot be half-said.

import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { type Bundle, graph, mint } from '@yaks/graph'
import { linked, runs } from '@yaks/graph/tools'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { edges } from './plugin.ts'
import { isPromise } from '@yaks/fp'
import { edgeEid, relationIn } from './eid.ts'
import { edgeDoc } from './comp.ts'
import { edgeKeywords } from './keywords.ts'
import { link, unlink } from './say.ts'
import { blog, blogGraph } from './testing.ts'

let sync = (out: Bundle[] | Promise<Bundle[]>): Bundle[] => {
  assert(!isPromise(out), 'apply() went async over an embedded database')
  return out
}

// Two posts to link together.
let posts = (g: ReturnType<typeof blogGraph>) => {
  sync(g.apply([
    { entity: { eid: 'p1' }, post: { title: 'One' } },
    { entity: { eid: 'p2' }, post: { title: 'Two' } },
  ]))
  return g
}

let read = (g: ReturnType<typeof blogGraph>, q: string) =>
  (g.read(whole(q)) as Bundle[]).map((b) => b.entity.eid).sort()

test('a link states itself and is stored', () => {
  let g = posts(blogGraph())
  sync(g.apply([link('p1', 'cites', 'p2')]))
  assertEquals(read(g, '.cites'), [edgeEid('p1', 'cites', 'p2')])
  assertEquals(read(g, '.edge.from=p1'), [edgeEid('p1', 'cites', 'p2')])
})

let mixed = () => {
  let g = blogGraph()
  let run = runs().graph_apply
  let args = {
    bundles: [{ entity: { eid: '$from' }, post: { body: 'Start' } }],
    q: '$to .post.title=Target',
    edits: [{ id: '$from', text: [{ path: 'post.body', append: ' here' }] }],
    id: '$to',
    path: 'post.body',
    text: 'End',
    links: [{ from: '$from', to: '$to', relation: 'cites' }],
  }
  let apply = async (relation = 'cites', check = false) =>
    g.apply(
      await run({
        entity: { eid: mint() },
        call: { args: { ...args, links: [{ ...args.links[0], relation }] } },
      }, g),
      { check },
    )
  return { g, apply }
}

let committed = mixed()
test('graph_apply shares aliases across bundles, q, edits, text and links', async () => {
  let { g, apply } = committed
  let out = await apply()
  let from = out.find((b) => b.$alias == '$from')!.entity.eid
  let to = out.find((b) => b.$alias == '$to')!.entity.eid
  assertEquals((await g.get([from]))[0].post, { body: 'Start here' })
  assertEquals((await g.get([to]))[0].post, { title: 'Target', body: 'End' })
  assertEquals((await g.get([edgeEid(from, 'cites', to)]))[0].edge, {
    from,
    to,
  })
})

let previewed = mixed()
test('a preview or refusal of a mixed graph_apply batch leaves it unwritten', async () => {
  let { g, apply } = previewed
  assertEquals((await apply('cites', true)).length, 3)
  assertEquals(read(g, '.post|.edge'), [])
  await assertRejects(() => apply('post'), Error, 'declares no relation')
  assertEquals(read(g, '.post|.edge'), [])
})

let CITES = mint()
let relationDoc = (label: string, ns = '@test/blog', id = CITES): VocabDoc => ({
  label: ns,
  $defs: {
    [label]: {
      component: true,
      type: 'object',
      edge: true,
      $id: `urn:uuid:${id}`,
    },
  },
})
let linking = (...docs: VocabDoc[]) => {
  let post: VocabDoc = { $defs: { post: blog.def('post')! } }
  let vocab = loadVocab([edgeDoc, post, ...docs], [edgeKeywords])
  return posts(graph({ vocab, storage: ram(vocab), plugins: [edges(vocab)] }))
}

test('renaming a relation keeps its edge eid', async () => {
  let id = edgeEid('p1', CITES, 'p2')
  for (let name of ['cites', 'mentions']) {
    let g = linking(relationDoc(name))
    let [row] = await g.apply(
      await linked(g, [{ from: 'p1', relation: name, to: 'p2' }]),
    )
    assertEquals(row.entity.eid, id)
  }
})

test('equal triples for two namespaces with the same relation label derive distinct eids', async () => {
  let other = mint()
  let g = linking(
    relationDoc('cites'),
    relationDoc('cites', '@test/other', other),
  )
  let names = ['@test/blog:cites', '@test/other:cites']
  let out = await g.apply(
    await linked(
      g,
      names.map((relation) => ({ from: 'p1', relation, to: 'p2' })),
    ),
  )
  assertEquals(
    out.map((b) => b.entity.eid),
    [CITES, other].map((id) => edgeEid('p1', id, 'p2')),
  )
})

test('linking and unlinking find a legacy edge after the relation gains an identity', async () => {
  let g = linking(relationDoc('cites'))
  let legacy = link('p1', 'cites', 'p2')
  let current = relationIn(g.vocab, 'cites')
  let sentence = { from: 'p1', relation: 'cites', to: 'p2' }
  await g.apply([legacy])
  let [retry] = await g.apply(await linked(g, [{ ...sentence, ord: 3 }]))
  assertEquals(retry.entity.eid, legacy.entity.eid)
  let [placed] = await g.apply([link('p1', current, 'p2', 4)])
  assertEquals(placed.entity.eid, legacy.entity.eid)
  assertEquals(read(g, '.cites'), [legacy.entity.eid])
  await g.apply(await linked(g, [{ ...sentence, drop: true }]))
  assertEquals(read(g, '.cites'), [])
  await g.apply([link('p1', current, 'p2')])
  await g.apply([unlink('p1', current, 'p2')])
  assertEquals(read(g, '.cites'), [])
})

test('a label-based unlink removes a link stored at its UUID-derived eid', async () => {
  let g = linking(relationDoc('cites'))
  await g.apply([link('p1', relationIn(g.vocab, 'cites'), 'p2')])
  assertEquals(read(g, '.cites'), [edgeEid('p1', CITES, 'p2')])
  await g.apply([unlink('p1', 'cites', 'p2')])
  assertEquals(read(g, '.cites'), [])
})

test('unlinking removes a link stored under an eid of its own, and no other', async () => {
  let g = linking(
    relationDoc('cites'),
    relationDoc('shapes', '@test/b', mint()),
  )
  let own = mint()
  let edge = { from: 'p1', to: 'p2' }
  await g.apply([{ entity: { eid: own }, edge, cites: {} }])
  await g.apply([link('p1', relationIn(g.vocab, 'shapes'), 'p2')])
  await g.apply(
    await linked(g, [{ ...edge, relation: 'cites', drop: true }]),
  )
  assertEquals(read(g, '.cites'), [])
  assertEquals(read(g, '.shapes').length, 1)
})

test('the same link stated twice is one entity', () => {
  let g = posts(blogGraph())
  sync(g.apply([link('p1', 'cites', 'p2')]))
  sync(g.apply([link('p1', 'cites', 'p2', 3)]))
  assertEquals(read(g, '.cites').length, 1)
})

test('an aliased link mints at the sentence it states', () => {
  let g = posts(blogGraph())
  let out = sync(g.apply([{
    entity: { eid: '$l' },
    edge: { from: 'p1', to: 'p2' },
    cites: {},
  }]))
  let made = out.find((b) => b.$alias == '$l')!
  assertEquals(made.entity.eid, edgeEid('p1', 'cites', 'p2'))
})

let minting = graph({
  storage: ram(blog),
  vocab: blog,
  plugins: [edges(blog)],
})
test('a link to an entity the same batch mints resolves first', () => {
  let g = minting
  let out = sync(g.apply([
    { entity: { eid: 'p1' }, post: { title: 'One' } },
    { entity: { eid: '$new' }, post: { title: 'Fresh' } },
    { entity: { eid: '$l' }, edge: { from: 'p1', to: '$new' }, cites: {} },
  ]))
  let born = out.find((b) => b.$alias == '$new')!.entity.eid
  let made = out.find((b) => b.$alias == '$l')!
  assertEquals(made.entity.eid, edgeEid('p1', 'cites', born))
})

// A link that names no entity, beside a post it points at: the ends make its
// eid.
let unnamed = posts(blogGraph())
let written = sync(unnamed.apply([
  { entity: { eid: '$new' }, post: { title: 'Fresh' } },
  { edge: { from: 'p1', to: '$new' }, cites: {} } as unknown as Bundle,
]))
test('a link that names no entity is written under the eid its ends make', () => {
  let born = written.find((b) => b.$alias == '$new')!.entity.eid
  let made = written.find((b) => b.edge)!
  assertEquals(made.entity.eid, edgeEid('p1', 'cites', born))
  assertEquals(made.$alias, undefined)
  assertEquals(read(unnamed, '.cites'), [made.entity.eid])
  let e = assertThrows(() =>
    sync(unnamed.apply([
      { entity: { eid: '$x' }, post: { title: 'X' } },
      { edge: { from: 'p1' }, cites: {} } as unknown as Bundle,
    ]))
  )
  assertEquals((e as Error).message, 'edge $bundle 2 has no `to` end')
})

let unlinked = () =>
  posts(graph({ storage: ram(blog), vocab: blog, plugins: [edges(blog)] }))
let removing = unlinked()
sync(removing.apply([{ ...link('p1', 'cites', 'p2'), pinned: {} }]))
test('unlinking removes the sentence and its attached facts', () => {
  sync(removing.apply([unlink('p1', 'cites', 'p2')]))
  assertEquals(read(removing, '.cites|.pinned'), [])
})

let relinking = unlinked()
sync(relinking.apply([{ ...link('p1', 'cites', 'p2'), pinned: {} }]))
sync(relinking.apply([unlink('p1', 'cites', 'p2')]))
test('a later link recreates the identity without old attached facts', () => {
  sync(relinking.apply([link('p1', 'cites', 'p2')]))
  let [back] = relinking.get([edgeEid('p1', 'cites', 'p2')]) as Bundle[]
  assertEquals(back.cites, {})
  assertEquals(back.pinned, undefined)
})

test('a link dies with either end', () => {
  let g = posts(blogGraph())
  sync(g.apply([link('p1', 'cites', 'p2'), link('p2', 'links', 'p1')]))
  assertEquals(read(g, '.edge').length, 2)
  sync(g.apply([{ entity: { eid: 'p2' }, $delete: true }]))
  assertEquals(read(g, '.edge'), [])
})

let refusing = posts(blogGraph())
test('an edge with no relation is refused, and says so', () => {
  let g = refusing
  let e = assertThrows(() =>
    sync(g.apply([{
      entity: { eid: '$l' },
      edge: { from: 'p1', to: 'p2' },
      pinned: {},
    }]))
  )
  assert(
    (e as Error).message.includes('declares no relation'),
    (e as Error).message,
  )
  // and it names the relations this vocabulary does declare
  assert((e as Error).message.includes('cites, linked'), (e as Error).message)
})

test('an edge missing an end is refused, naming the end', () => {
  let g = posts(blogGraph())
  let e = assertThrows(() =>
    sync(g.apply([{ entity: { eid: 'x1' }, edge: { from: 'p1' }, cites: {} }]))
  )
  assert((e as Error).message.includes('`to` end'), (e as Error).message)
})

test('a sentence spread over two bundles is one sentence', () => {
  let g = posts(blogGraph())
  let eid = edgeEid('p1', 'cites', 'p2')
  sync(g.apply([
    { entity: { eid }, edge: { from: 'p1', to: 'p2' } },
    { entity: { eid }, cites: {} },
  ]))
  assertEquals(read(g, '.cites'), [eid])
})

test('a patch that states no ends is left alone', () => {
  let g = posts(blogGraph())
  sync(g.apply([link('p1', 'cites', 'p2')]))
  sync(g.apply([{
    entity: { eid: edgeEid('p1', 'cites', 'p2') },
    edge: { ord: 2 },
  }]))
  let [edge] = g.read('.cites&?edge') as Bundle[]
  assertEquals((edge.edge as Record<string, unknown>).ord, 2)
})
