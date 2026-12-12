import { assert, assertEquals } from '@std/assert'
import { isPromise } from '@yaks/fp'
import { whole } from '@yaks/query'
import { throws } from '@yaks/testing'
import { shop } from '../sqlite/testing.ts'
import { graph, Refused, Stale } from './mod.ts'
import { token } from './sha256.ts'
import { graphTests } from './testing.ts'

await graphTests(async ({ adapter, store, test }) => {
  let fresh = async () => graph({ storage: await store(shop), vocab: shop })

  test('an optional component keeps its name beside a property with that name', async () => {
    let g = await fresh()
    await g.apply([{ entity: { eid: 'p1' } }])
    await g.apply([
      {
        entity: { eid: 'r1' },
        doc: { body: 'large body' },
        review: { product: 'p1', stars: 5 },
        product: { price: 12 },
      },
      { entity: { eid: 'r2' }, review: { product: 'p1', stars: 4 } },
    ])
    let found = await g.read('.review&?product')
    assertEquals(found.map((b) => b.entity.eid).sort(), ['r1', 'r2'])
    assertEquals(
      (found.find((b) => b.entity.eid == 'r1')?.product as { price: number })
        .price,
      12,
    )
    assertEquals(found.find((b) => b.entity.eid == 'r2')?.product, undefined)
    assertEquals(found[0].doc, undefined)
  })

  test('apply lands a batch and stamps it', async () => {
    let g = await fresh()
    let out = g.apply(
      [{
        entity: { eid: 'p1' },
        doc: { title: 'Mug' },
        product: { price: 12 },
        $actor: { by: 'p1' },
      }],
      { now: '2026-03-01T00:00:00.000Z' },
    )
    assertEquals(isPromise(out), adapter == 'd1')
    assertEquals((await out)[0].entity.num, adapter == 'd1' ? null : 1)
    let [p] = await g.read(whole('.kind=product'))
    assertEquals(
      (p.created as { at: string }).at,
      '2026-03-01T00:00:00.000Z',
    )
  })

  test('an unresolved word reference refuses the whole write', async () => {
    let g = await fresh()
    let patch = { entity: { eid: 'p1' }, product: { price: 1, maker: 'm1' } }
    assert(
      await throws(() => g.apply([patch]), 'm1 names nothing') instanceof
        Refused,
    )
    assertEquals(await g.get(['p1', 'm1']), [])
    await g.apply([{ entity: { eid: 'm1' } }])
    await g.apply([patch])
    let [p] = await g.read(whole('.product'))
    assertEquals((p.product as { maker: string }).maker, 'm1')
  })

  test('admission refuses an unknown property through the whole stack', async () => {
    let g = await fresh()
    await throws(
      () => g.apply([{ entity: { eid: 'p1' }, product: { pricee: 1 } }]),
      'product.pricee',
    )
  })

  test('a $was guard reads through the transaction', async () => {
    let g = await fresh()
    await g.apply([{ entity: { eid: 'p1' }, doc: { title: 'Mug' } }])
    let guard = { doc: { title: token('Mug') } }
    await g.apply([{
      entity: { eid: 'p1' },
      doc: { title: 'Cup' },
      $was: guard,
    }])
    let [p] = await g.read(whole('.kind=doc'))
    assertEquals((p.doc as { title: string }).title, 'Cup')
    assert(
      await throws(() =>
        g.apply([{
          entity: { eid: 'p1' },
          doc: { title: 'Mug again' },
          $was: guard,
        }])
      ) instanceof Stale,
    )
  })

  test('a cascade reference pulls its owner into the grave', async () => {
    let g = await fresh()
    await g.apply([
      { entity: { eid: 'p1' }, product: { price: 12 } },
      { entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } },
    ])
    assertEquals((await g.read('.kind=review&*')).length, 1)
    let out = await g.apply([{ entity: { eid: 'p1' }, $delete: true }])
    assert(out.some((b) => b.entity.eid == 'r1' && b.tombstone))
    assertEquals(await g.read('.kind=review&*'), [])
    assertEquals(await g.read('.kind=product&*'), [])
  })

  let mourned = await fresh()
  await mourned.apply([{ entity: { eid: 'p9' }, product: { price: 3 } }])
  await mourned.apply([{ entity: { eid: 'p9' }, $delete: true }])
  test('a read asking for graves selects the deleted as their tombstones', async () => {
    let empty = { entity: '!review' }
    for (let q of ['.entity.eid=p9', '.entity.eid=p9&.order=entity.eid']) {
      let query = whole(q)
      assertEquals(await mourned.read(query), [])
      let rows = await mourned.read(query, { graves: true })
      assertEquals(rows.map((b) => [b.entity.eid, !!b.tombstone]), [[
        'p9',
        true,
      ]])
      // Within a scope, a grave is visible only through retained history.
      assertEquals(
        await mourned.read(query, { graves: true, visibility: empty }),
        [],
      )
    }
    assertEquals(
      await mourned.get(['p9'], undefined, { visibility: empty }),
      [],
    )
  })

  test('a detach reference is nulled when its target dies', async () => {
    let g = await fresh()
    await g.apply([
      { entity: { eid: 'm1' }, doc: { title: 'Acme' } },
      { entity: { eid: 'p1' }, product: { price: 12, maker: 'm1' } },
    ])
    let out = await g.apply([{ entity: { eid: 'm1' }, $delete: true }])
    assertEquals(
      out.find((b) => b.entity.eid == 'p1')!.product,
      { maker: null },
    )
    let [p] = await g.read(whole('.kind=product'))
    assertEquals((p.product as { maker?: string }).maker, undefined)
  })

  test('a release reference drops its row and its owner lives', async () => {
    let g = await fresh()
    await g.apply([
      { entity: { eid: 'u1' }, doc: { title: 'Reader' } },
      { entity: { eid: 'd1' }, doc: { title: 'Manual' } },
      { entity: { eid: 'u1' }, bookmark: { of: 'd1' } },
    ])
    await g.apply([{ entity: { eid: 'd1' }, $delete: true }])
    let [u] = await g.read(whole('.doc.title~=reader'))
    assert(u)
    assertEquals(u.bookmark, undefined)
  })

  test('a refused batch leaves the database as it was', async () => {
    let g = await fresh()
    await g.apply([{ entity: { eid: 'p1' }, product: { price: 12 } }])
    await throws(() =>
      g.apply([
        { entity: { eid: 'p2' }, product: { price: 1 } },
        {
          entity: { eid: 'p1' },
          product: { price: 2 },
          $was: { product: { price: token(999) } },
        },
      ])
    )
    let products = await g.read('.kind=product&*')
    assertEquals(products, await g.read('.product.price=12&*'))
    assertEquals(products.length, 1)
  })
})
