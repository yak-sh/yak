/// <reference lib="deno.ns" />
import { labelStored, loadVocab } from '@yaks/vocab'
import memberDoc from '../member/vocab.json' with { type: 'json' }
// What the parity script cannot see, because the reference adapter has no such
// boundary: the batch itself. These hold the promises this package makes about
// D1's grain — one atomic write batch, reads that see the transaction's own
// pending writes, and nothing sent at all when a transaction throws.

import { clock, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { graph } from '@yaks/graph'
import type { Bundle } from '@yaks/graph'
import { counted, d1, interceptAll, shop, store } from './testing.ts'
import { storage } from './store.ts'
import { prepare } from './d1.ts'
import { lit } from '@yaks/sql'
import { kitchen, PROJECTED, PROJECTED_ROW, RECIPE } from '../sqlite/testing.ts'

let titles = (bs: Bundle[]) =>
  bs.map((b) => (b.doc as { title?: string })?.title).sort()

test('a store reads back what it wrote', async () => {
  let s = await store()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
  )
  assertEquals(titles(await s.read('.kind=doc')), ['Dune'])
})

test('a graph read retries both its query and its D1 gather', async () => {
  let single = 0
  let batches = 0
  let armed = false
  let time = clock()
  let db = d1()
  let lost = Error('D1_ERROR: Network connection lost.')
  let s = storage(
    interceptAll({
      ...db,
      batch: (statements) => {
        if (armed && ++batches <= 2) throw lost
        return db.batch(statements)
      },
    }, () => {
      if (armed && ++single <= 2) throw lost
    }),
    shop,
    { clock: time },
  )
  await s.install()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
  )
  armed = true
  let answer = s.read('.kind=doc')
  for (let i = 0; i < 4; i++) await time.advance(200)
  assertEquals(titles(await answer), ['Dune'])
  assertEquals([single, batches], [3, 3])
})

test('a lost graph write reply recovers the mint without replaying over a later write', async () => {
  let time = clock()
  let db = d1()
  let other = storage(db, shop, { clock: time })
  let lose = false
  let attempts = 0
  let lost = Error('D1_ERROR: Network connection lost.')
  let patch = (title: string) => [{ entity: { eid: 'b1' }, doc: { title } }]
  let s = storage(
    {
      ...db,
      batch: async (statements) => {
        if (!lose || !statements.some((s) => s.params.includes('Dune'))) {
          return db.batch(statements)
        }
        if (++attempts == 1) throw lost
        let answer = await db.batch(statements)
        if (attempts == 2) {
          await other.tx((tx) => tx.patch(patch('Emma')))
          throw lost
        }
        return answer
      },
    },
    shop,
    { clock: time },
  )
  await s.install()
  lose = true
  let patches = 0
  let result = Promise.resolve(s.tx((tx) => {
    patches++
    return tx.patch(patch('Dune'))
  })).catch((e) => e)
  for (let i = 0; i < 2; i++) await time.advance(200)
  assertEquals([patches, attempts], [1, 3])
  assertEquals(await result, [{ eid: 'b1', num: null }])
  assertEquals(await other.get(['b1']).then(titles), ['Emma'])
})

test('a batch delete clears its components and keeps tombstones', async () => {
  let s = await store()
  let g = graph({ storage: s, vocab: shop })
  let ids = Array.from({ length: 25 }, (_, i) => `book-${i}`)
  await g.apply(ids.map((eid) => ({
    entity: { eid },
    doc: { title: eid },
  })))
  await g.apply(ids.map((eid) => ({ entity: { eid }, $delete: true })))
  assertEquals(await s.read('.doc'), [])
  let dead = await s.tx((tx) => tx.get(ids))
  assertEquals(dead.filter((b) => b.tombstone != null).length, ids.length)
})

test('an object and an array come back as the values written', async () => {
  let s = await store(kitchen)
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  let [read] = await s.read('.recipe')
  let [got] = await s.tx((tx) => tx.get(['r1']))
  let [whole] = await s.tx((tx) => tx.whole!('.recipe')) as Bundle[]
  assertEquals([read.recipe, got.recipe, whole.recipe], [
    RECIPE,
    RECIPE,
    RECIPE,
  ])
})

test('a projected boolean reads back as true or false', async () => {
  let s = await store(kitchen)
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  assertEquals(await s.rows(PROJECTED), [PROJECTED_ROW])
})

test('a transaction that throws sends nothing', async () => {
  let s = await store()
  await assertRejects(() =>
    s.tx(async (tx) => {
      await tx.patch([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
      throw new Error('no')
    })
  )
  assertEquals(await s.read('.kind=doc'), [])
})

test('a transaction reads its own pending writes', async () => {
  let s = await store()
  let seen = await s.tx(async (tx) => {
    await tx.patch([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
    return await tx.read('.kind=doc')
  })
  assertEquals(titles(seen as Bundle[]), ['Dune'])
  // …and only once the transaction returned did anything land.
  assertEquals(titles(await s.read('.kind=doc')), ['Dune'])
})

test('a pending write that no longer matches drops out of a read', async () => {
  let s = await store()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'p1' }, product: { status: 'live' } }])
  )
  let seen = await s.tx(async (tx) => {
    await tx.patch([{ entity: { eid: 'p1' }, product: { status: 'draft' } }])
    return await tx.read('.product.status=live')
  })
  assertEquals(seen as Bundle[], [])
})

test('a whole read is one round trip, and the same answer', async () => {
  let { store: s, hops, reset } = await counted()
  let g = graph({ storage: s, vocab: shop })
  await g.apply([
    { entity: { eid: 'm1' }, doc: { title: 'Acme' } },
    { entity: { eid: 'p1' }, product: { sku: 'MUG', price: 12, maker: 'm1' } },
    { entity: { eid: 'p2' }, product: { sku: 'CUP', price: 9, maker: 'm1' } },
    { entity: { eid: 'p3' }, product: { sku: 'JUG', price: 4 } },
  ])
  let [slow, fast, trips] = await s.tx(async (tx) => {
    let slow = await tx.read('.product.maker=m1')
    reset()
    let fast = await tx.whole!('.product.maker=m1')
    return [slow, fast, hops().trips]
  })
  // Same entities, whole, in the same order — the door differs, not the answer.
  assertEquals(fast, slow)
  assertEquals(titles(slow as Bundle[]).length, 2)
  assertEquals(trips, 1)
})

test('a whole read sees pending writes too', async () => {
  let s = await store()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'm1' }, doc: { title: 'Acme' } }])
  )
  let seen = await s.tx(async (tx) => {
    await tx.patch([{ entity: { eid: 'p1' }, product: { maker: 'm1' } }])
    return await tx.whole!('.product.maker=m1')
  })
  assertEquals((seen as Bundle[]).map((b) => b.entity.eid), ['p1'])
})

test('the whole write goes as one batch', async () => {
  let db = d1()
  let sizes: number[] = []
  let batch = db.batch
  let watched = {
    prepare: db.prepare,
    batch: (stmts: Parameters<typeof batch>[0]) => {
      sizes.push(stmts.length)
      return batch(stmts)
    },
  }
  let s = storage(watched, shop)
  await s.install()
  sizes.length = 0
  let g = graph({ storage: s, vocab: shop })
  await g.apply([
    { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
    { entity: { eid: 'b2' }, doc: { title: 'Emma' } },
  ])
  // Reads gather in batches too, so what matters is that the write was one:
  // the last batch of the apply is the flush, and it carries every statement.
  assert(sizes.at(-1)! > 1, `the flush should carry the batch: ${sizes}`)
})

test('partial updates over D1 keep required columns and roll back late failures', async () => {
  let db = d1(), s = storage(db, shop)
  await s.install()
  await prepare(db, { t: 'drop', kind: 'table', name: 'doc' }).all()
  await prepare(db, {
    t: 'create table',
    name: 'doc',
    cols: [
      {
        name: 'entity',
        type: 'integer',
        pk: true,
        ref: { table: 'entity', cols: ['id'] },
      },
      { name: 'title', type: 'text', notNull: true, default: lit('untitled') },
      { name: 'body', type: 'text', notNull: true },
    ],
  }).all()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'a' }, doc: { body: 'body' } }])
  )
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'a' }, doc: { title: 'changed' } }])
  )
  await s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, doc: {} }]))
  let get = async () => (await s.tx((tx) => tx.get(['a'])))[0]
  assertEquals((await get()).doc, { title: 'changed', body: 'body' })
  await assertRejects(
    () =>
      s.tx((tx) =>
        tx.patch([
          { entity: { eid: 'a' }, doc: { title: 'rolled back' } },
          { entity: { eid: 'bad' }, doc: { title: 'missing body' } },
        ])
      ),
    Error,
    'NOT NULL',
  )
  assertEquals((await get()).doc, { title: 'changed', body: 'body' })
  assertEquals(await s.tx((tx) => tx.get(['bad'])), [])
})

test('D1 reopens both physical layouts through the same vocabulary', async () => {
  let v = loadVocab(memberDoc)
  for (let layout of [v, labelStored(v)]) {
    let db = d1()
    let before = storage(db, layout)
    await before.install()
    await before.tx((tx) =>
      tx.patch([{
        entity: { eid: 'p1' },
        member: { person: 'p1', space: 'space' },
      }])
    )
    let after = storage(db, v)
    await after.install()
    assertEquals((await after.read('.member.person=p1'))[0]?.member, {
      person: 'p1',
      space: 'space',
      role: 'member',
    })
    let cols = await prepare(db, {
      t: 'pragma',
      name: 'table_info',
      arg: layout.stored('member'),
    }).all<{ name: string }>()
    assert(
      cols.results.some((r) => r.name == layout.stored('member', 'person')),
    )
  }
})
