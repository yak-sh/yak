// Declared-rule behavior across the adapters that evaluate bindings.

import { throws } from '@yaks/testing'
import { graphTests } from './testing.ts'
import { assert, assertEquals } from '@std/assert'
import { effects } from '@yaks/effects'
import { type Declared, derivedEid, graph, mint } from '@yaks/graph'
import { invoked, match, reads } from '@yaks/graph/declared'
import type { Bundle } from '@yaks/graph'
import { shop } from '../sqlite/testing.ts'

let at = (out: Bundle[], eid: string, name: string) =>
  out.find((b) => b.entity.eid == eid)?.[name] as
    | Record<string, unknown>
    | undefined

await graphTests(async ({ adapter, store, test }) => {
  // Declared rules require the optional storage bindings operation.
  if (adapter == 'd1') return
  let fresh = () => store(shop)
  let g = async (declared: Declared[]) =>
    graph({
      storage: await fresh(),
      vocab: shop,
      plugins: [{ name: 'shop-rules', declared }],
    })

  // A shop with a maker, two of their products and one review, asked directly
  // through the transaction's `bindings`.
  let floor = async () => {
    let s = await fresh()
    await s.tx((tx) =>
      tx.patch([
        { entity: { eid: 'm1' }, doc: { title: 'Herbert' } },
        { entity: { eid: 'p1' }, product: { price: 9, maker: 'm1' } },
        { entity: { eid: 'p2' }, product: { price: 4, maker: 'm1' } },
        { entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } },
      ])
    )
    return async (source: string, bundles: Bundle[] = []) => {
      let m = match(source)
      let found = await s.tx((tx) => tx.bindings!([m], bundles, reads(m, shop)))
      return found[0]
    }
  }

  let maker = mint(), first = mint(), second = mint(), review = mint()
  let catalog = await g([{
    name: 'index',
    match:
      '$p .product.maker=$m; $m .doc.title=$author; [$r .review.product=$p]',
    emit: ({ vars, collections }) => [
      {
        entity: { eid: derivedEid(String(vars.author)) },
        shelf: { aisle: vars.author },
      },
      ...collections![0].members.map(({ vars }) => ({
        entity: { eid: derivedEid(String(vars.r)) },
        bookmark: { of: vars.r },
      })),
    ],
  }, { name: 'file', match: '.bookmark +!doc +doc.title=Filed' }])
  await catalog.apply([{ entity: { eid: maker }, doc: { title: 'Herbert' } }])

  test('a joined rule emits shared and per-member patches for other rules in this transaction', async () => {
    let rows = await catalog.apply([
      { entity: { eid: first }, product: { maker } },
      { entity: { eid: second }, product: { maker } },
      { entity: { eid: review }, review: { product: first } },
    ])
    assertEquals(at(rows, derivedEid('Herbert'), 'shelf'), { aisle: 'Herbert' })
    assertEquals(at(rows, derivedEid(review), 'bookmark'), { of: review })
    assertEquals(at(rows, derivedEid(review), 'doc'), { title: 'Filed' })
  })

  test('a gated rule fires once and writes what it said', async () => {
    // Every product that is not on a shelf goes in aisle Z. The gate is what
    // makes it fire once: after it writes, the product has a shelf.
    let one = await g([{
      name: 'unshelved',
      match: '.product, +!shelf, +shelf.aisle=Z',
    }])
    let out = await one.apply([
      { entity: { eid: 'p1' }, doc: { title: 'Dune' }, product: { price: 9 } },
    ])
    assertEquals(at(out, 'p1', 'shelf'), { aisle: 'Z' })
    // And a second batch that touches the product again does not shelve it
    // twice: the gate reads the committed row.
    let again = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 10 },
    }])
    assertEquals(at(again, 'p1', 'shelf'), undefined)
  })

  test('a rule fires on an entity the same batch created', async () => {
    let one = await g([{
      name: 'unshelved',
      match: '.product, +!shelf, +shelf.aisle=Z',
    }])
    let out = await one.apply([
      { entity: { eid: 'p1' }, product: { price: 9 } },
      { entity: { eid: 'p2' }, product: { price: 4 } },
    ])
    assertEquals(at(out, 'p1', 'shelf'), { aisle: 'Z' })
    assertEquals(at(out, 'p2', 'shelf'), { aisle: 'Z' })
  })

  test('a rule makes an entity, named from its firing', async () => {
    // A product with no review gets one, five stars, pointing back at it. The
    // second pattern matches nothing: every word in it writes, so it makes the
    // entity it writes to.
    let one = await g([{
      name: 'kind-word',
      match: '$p .product, !reviews; +review.product=$p, +review.stars=5',
    }])
    let out = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 9 },
    }])
    let made = out.find((b) => b.review)
    assert(made, 'a review was made')
    assertEquals(made.review, { product: 'p1', stars: 5 })
    // Named from the rule and what it bound, so the same rule on the same
    // binding never makes a second one — and the reverse gate holds anyway.
    let again = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 10 },
    }])
    assert(!again.find((b) => b.review), 'no second review')
  })

  test('a rule fires on what another rule wrote, in one batch', async () => {
    // Shelving is one rule; pricing a shelved product is another. The second
    // fires on the first's output because the batch settles to a fixpoint.
    let one = await g([
      { name: 'shelve', match: '.product, +!shelf, +shelf.aisle=Z' },
      {
        name: 'sticker',
        match: '.shelf.aisle=Z, !product.status, *product.status=live',
      },
    ])
    let out = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 9 },
    }])
    assertEquals(at(out, 'p1', 'shelf'), { aisle: 'Z' })
    assertEquals(at(out, 'p1', 'product')?.status, 'live')
  })

  test('a rule that does not gate itself is refused by name and binding', async () => {
    // No gate: the rule matches its own output forever. The second firing on
    // the same binding is a refusal, not a loop.
    let one = await g([{ name: 'runaway', match: '.product, +shelf.aisle=Z' }])
    await throws(
      () => one.apply([{ entity: { eid: 'p1' }, product: { price: 9 } }]),
      'runaway fired twice',
    )
    // And nothing landed: a refusal rolls the batch back.
    assertEquals(await one.get(['p1']), [])
  })

  test('a rule writes a resource it named', async () => {
    let one = await g([{
      name: 'dated',
      match: '.product, +!shelf, +shelf.aisle=#Now',
    }])
    let out = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 9 },
    }], {
      now: '2026-09-19T00:00:00.000Z',
    })
    assertEquals(at(out, 'p1', 'shelf'), { aisle: '2026-09-19T00:00:00.000Z' })
  })

  test('what a rule writes is stamped and stored like anything else', async () => {
    let one = await g([{
      name: 'unshelved',
      match: '.product, +!shelf, +shelf.aisle=Z',
    }])
    let out = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 9 },
    }])
    // The stamp phase runs after the rules phase, so a rule's own patch is a
    // touch like any other.
    assert(at(out, 'p1', 'created'), 'the entity was stamped')
    let [held] = await one.get(['p1'])
    assertEquals(at([held], 'p1', 'shelf')?.aisle, 'Z')
  })

  test('a rule declared in a vocabulary runs with no wiring at all', async () => {
    // No `declared` list, no code: the rule is a `$defs` entry the plugin ships
    // beside its components, exactly as an app's manifest would.
    let one = graph({
      storage: await fresh(),
      vocab: shop,
      plugins: [{
        name: 'shop',
        vocab: [{
          $defs: {
            unshelved: {
              rule: true,
              match: '.product, +!shelf, +shelf.aisle=Z',
            },
          },
        }],
      }],
    })
    let out = await one.apply([{
      entity: { eid: 'p1' },
      product: { price: 9 },
    }])
    assertEquals(at(out, 'p1', 'shelf'), { aisle: 'Z' })
  })

  // A template is the same object as a rule, and an invocation is that query
  // merged with the call's arguments as a bindings query (T-37570).

  test('a template invocation is the template merged with its arguments', async () => {
    let s = await fresh()
    let one = graph({ storage: s, vocab: shop })
    await one.apply([
      { entity: { eid: 'p1' }, doc: { title: 'Dune' }, product: { price: 9 } },
      { entity: { eid: 'p2' }, doc: { title: 'Ubik' }, product: { price: 4 } },
    ])
    // An app's command: "shelve this product in this aisle". `$p` names the
    // entity it is about, `$aisle` supplies a property — both plain variables,
    // and which is which is decided by where they are written.
    let shelve = '$p .product; +shelf.aisle=$aisle'
    let made = await s.tx((tx) =>
      invoked(tx, shop, shelve, { p: 'p1', aisle: 'B' })
    )
    // One firing, about the product the argument named, writing the property
    // the other argument supplied.
    assertEquals(made.length, 1)
    assertEquals(made[0].shelf, { aisle: 'B' })
    // …and the host lands it like anything else.
    let out = await one.apply(made)
    assertEquals(out.find((b) => b.shelf)?.shelf, { aisle: 'B' })
  })

  test('a template with no argument for a variable still joins on it', async () => {
    let s = await fresh()
    await graph({ storage: s, vocab: shop }).apply([
      { entity: { eid: 'p1' }, product: { price: 9 } },
      { entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } },
    ])
    // `$p` is unbound: it is the join it looks like, and the answer is one
    // firing per product that has a review.
    let made = await s.tx((tx) =>
      invoked(tx, shop, '$p .product; .review, review.product=$p, +shelf', {})
    )
    assertEquals(made.map((b) => b.entity.eid), ['r1'])
  })

  test('a collection keeps every correlated member under one outer binding', async () => {
    let ask = await floor()
    let found = await ask(
      '$p .product; [$r .review, review.product=$p, review.stars=$stars]',
    )
    assertEquals(
      found.map((row) => [row.entities, row.collections]).sort(),
      [
        [['p1'], [{
          vars: ['r', 'p', 'stars'],
          entityVars: ['r'],
          members: [{
            entities: ['r1'],
            vars: { p: 'p1', r: 'r1', stars: 5 },
          }],
        }]],
        [['p2'], [{
          vars: ['r', 'p', 'stars'],
          entityVars: ['r'],
          members: [],
        }]],
      ],
    )
  })

  test('a match over a batch is about the batch', async () => {
    let ask = await floor()
    // A review of Ubik, not written yet, joins the product it names; the
    // review already standing is about a product the batch did not touch.
    let review = { entity: { eid: 'r2' }, review: { stars: 3, product: 'p2' } }
    assertEquals(
      (await ask('$p .product; .review, review.product=$p', [review]))
        .map((h) => h.entities),
      [['p2', 'r2']],
    )
    // `-product` is what the batch took off; asked with no batch, nothing was.
    let gone = [{ entity: { eid: 'p1' }, product: null }]
    assertEquals((await ask('-product', gone)).map((h) => h.entities), [['p1']])
    assertEquals(await ask('-product'), [])
    // Taken off and written again in the same batch is not gone.
    let back = [...gone, { entity: { eid: 'p1' }, product: { price: 1 } }]
    assertEquals(await ask('-product', back), [])
    // A gate reads what the batch will add.
    let shelved = [{ entity: { eid: 'p1' }, shelf: { aisle: 'a', slot: 1 } }]
    assertEquals(await ask('.product, +!shelf', shelved), [])
  })

  test('an entity variable and a plain value are not the same slot', async () => {
    let ask = await floor()
    await throws(
      () => ask('$x .product; .doc.title=$x'),
      'entity in one place',
    )
  })

  // A pattern effect over the same store: a match is a query, and a storage
  // that answers bindings answers one that joins two entities.

  let joiningFx = effects(shop)
  let joining = graph({
    storage: await fresh(),
    vocab: shop,
    plugins: [joiningFx],
  })
  let joined: string[] = []
  // Every shelved product and its review, joined by the reference between them.
  joiningFx.on('$p .product, .shelf; .review, review.product=$p', (e) => {
    joined.push(`${e.entity.eid} ${e.vars?.p}`)
  })
  await joining.apply([{ entity: { eid: 'p1' }, product: { sku: 'A' } }])
  await joining.apply([{
    entity: { eid: 'r1' },
    review: { product: 'p1', stars: 5 },
  }])
  test('an effect on a joining pattern fires over a store', async () => {
    // Not yet: the product is on no shelf.
    assertEquals(joined, [])
    await joining.apply([{
      entity: { eid: 'p1' },
      shelf: { aisle: 'Z', slot: 1 },
    }])
    assertEquals(joined, ['p1 p1'])
  })

  test('an effect on a removal beside a filter reads the batch', async () => {
    let fx = effects(shop)
    let g = graph({ storage: await fresh(), vocab: shop, plugins: [fx] })
    let seen: string[] = []
    // A product taken off its shelf — a removal and a filter, so it is not the
    // event's to answer: the batch goes under the query, and what it took is
    // what `-shelf` reads.
    fx.on('.product, -shelf', (e) => seen.push(e.entity.eid))
    await g.apply([{
      entity: { eid: 'p1' },
      product: { sku: 'A' },
      shelf: { aisle: 'Z', slot: 1 },
    }])
    assertEquals(seen, [])
    await g.apply([{ entity: { eid: 'p1' }, shelf: null }])
    assertEquals(seen, ['p1'])
  })
})
