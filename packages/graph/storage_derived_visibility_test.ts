import { assertEquals } from '@std/assert'
import { type Bundle, graph, type Storage } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import type { Index } from '@yaks/match'
import { parse } from '@yaks/query'
import { col, eq, select, sub, table } from '@yaks/sql'
import { graphTests } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    public: {
      component: true,
      properties: {
        value: { type: 'string', computed: true },
      },
    },
    private: {
      component: true,
      properties: { text: { type: 'string' } },
    },
    pointer: {
      component: true,
      properties: {
        to: { type: 'string', ref: 'entity' },
        neighbor: { type: 'string', ref: 'entity' },
      },
    },
  },
})
let derived = {
  'public.value': {
    tag: 'text' as const,
    expr: (owner: ReturnType<typeof col>) =>
      sub(select({
        cols: [col('text', 'p')],
        from: table('private', 'p'),
        where: eq(col('entity', 'p'), owner),
      })),
  },
}
let base = {
  number: false,
  derived,
  computed: {
    'public.value': (b: Bundle, among: Index) =>
      (among.of(b.entity.eid)?.private as Record<string, unknown>)?.text ??
        null,
  },
}
// A secret, an owner's own text and a pointer at the secret, each read
// through a graph of its own scope.
let seeded = async (storage: Storage) => {
  await storage.tx((tx) =>
    tx.patch([{
      entity: { eid: 'other' },
      public: {},
      private: { text: 'secret' },
    }])
  )
  let g = graph({
    vocab,
    storage,
    plugins: [{
      name: 'owner',
      scope: () => ({ components: { private: '.entity.eid=owner' } }),
    }],
  })
  await storage.tx((tx) =>
    tx.patch([{
      entity: { eid: 'owner-1' },
      private: { text: 'mine' },
    }])
  )
  let owner = graph({
    vocab,
    storage,
    plugins: [{
      name: 'owner',
      scope: () => ({ components: { private: '.entity.eid=owner-1' } }),
    }],
  })
  await storage.tx((tx) =>
    tx.patch([{
      entity: { eid: 'link' },
      pointer: { to: 'other', neighbor: 'owner-1' },
    }])
  )
  let refs = graph({
    vocab,
    storage,
    plugins: [{
      name: 'owner',
      scope: () => ({ entity: '!private|.entity.eid=owner-1' }),
    }],
  })
  return { g, owner, refs }
}
await graphTests(async ({ store, test }) => {
  let make = () => store(vocab, base)
  // Compile this store's scoped read before the timed cases, in a store of
  // its own, so no case reads an answer it kept. Asked twice: a shape's
  // second ask proves its kept statement (@yaks/sql kept.ts).
  let warm = (await seeded(await make())).refs
  for (let n = 0; n < 2; n++) await warm.rows('.pointer.to')
  let { g, owner, refs } = await seeded(await make())
  let value = (rows: Bundle[]) => rows[0].public
  test('reference presence excludes a hidden target', async () =>
    assertEquals(await refs.rows('.pointer.to'), []))
  test('reference presence counts exclude hidden targets', async () =>
    assertEquals(await refs.rows('.pointer.to .count'), [{ value: '', n: 0 }]))
  test('a hidden reference is absent on its public owner', async () =>
    assertEquals(await refs.rows('.pointer !pointer.to'), [{ eid: 'link' }]))
  test('a visible reference is not absent under an entity scope', async () =>
    assertEquals(await refs.rows('.pointer !pointer.neighbor'), []))
  test('conjoined reference presence excludes a hidden target', async () =>
    assertEquals(await refs.rows('.pointer.to .pointer.neighbor'), []))
  test('mixed reference presence reads visible target values', async () =>
    assertEquals(await refs.rows('!pointer.to .pointer.neighbor'), [{
      eid: 'link',
    }]))
  test('owner scopes compare canonical ids that resemble human ids', async () =>
    assertEquals((await owner.get(['owner-1']))[0].private, {
      text: 'mine',
    }))
  test('owner component selection keeps its private aspect', async () =>
    assertEquals(await owner.rows('.private'), [{ eid: 'owner-1' }]))
  test('computed getters use visible sources', async () =>
    assertEquals(value(await g.get(['other'])), {}))
  test('computed predicates use visible sources', async () =>
    assertEquals(await g.rows('.public.value=secret'), []))
  test('computed projections use visible sources', async () =>
    assertEquals(await g.rows('.public .fields=public.value'), [
      { eid: 'other', 'public.value': null },
    ]))
})

// A gathered value needs one public owner and its hidden source. The pointer
// and second owner above exercise other read shapes, not this gathering.
let gatherVocab = loadVocab({
  $defs: {
    public: vocab.def('public')!,
    private: vocab.def('private')!,
  },
})
await graphTests(async ({ store, test }) => {
  let storage = await store(gatherVocab, base)
  await storage.tx((tx) =>
    tx.patch([{
      entity: { eid: 'other' },
      public: {},
      private: { text: 'secret' },
    }])
  )
  let gathered = parse('.public')
  let hidden = parse('.entity.eid=owner')
  let g = graph({
    vocab: gatherVocab,
    storage,
    plugins: [{
      name: 'owner',
      scope: () => ({ components: { private: hidden } }),
    }],
  })
  test('gathered computed values use visible sources', async () =>
    assertEquals((await g.read(gathered))[0].public, {}))
})
