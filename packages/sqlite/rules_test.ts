// A rule's match, compiled and run: one statement, however many entities it
// is about, against committed rows and against a batch that has not landed.

import { cleanup, test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import { match } from '@yaks/graph'
import { open } from './db.ts'
import { mem, shop } from './testing.ts'
import { storage } from './mod.ts'
import { overlay } from './overlay.ts'
import { matched } from './rules.ts'
import { render, rule } from '@yaks/sql'
import { reads } from '@yaks/graph'

// A shop with a maker, two of their products, and one review. Its tables all
// stand, since `matched` runs a rule past the store.
let floor = () => {
  let driver = mem()
  let s = storage(driver, shop)
  s.install()
  s.raise()
  s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'm1' }, doc: { title: 'Herbert' } },
      {
        entity: { eid: 'p1' },
        doc: { title: 'Dune' },
        product: { price: 9, maker: 'm1' },
      },
      {
        entity: { eid: 'p2' },
        doc: { title: 'Ubik' },
        product: { price: 4, maker: 'm1' },
      },
      { entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } },
    ])
  )
  return { driver, s }
}

test('one pattern is the ordinary query it looks like', () => {
  let { driver } = floor()
  let hits = matched(driver, match('.product.price>5'), shop)
  assertEquals(hits.map((h) => h.entities), [['p1']])
})

test('a gate is a component the matched entity does not wear', () => {
  let { driver, s } = floor()
  // A gate is about the matched entity: `+!shelf` is a product that is not on
  // a shelf.
  let m = match('.product, +!shelf')
  assertEquals(matched(driver, m, shop).map((h) => h.entities[0]).sort(), [
    'p1',
    'p2',
  ])
  s.tx((tx) => tx.patch([{ entity: { eid: 'p1' }, shelf: { aisle: 'a' } }]))
  assertEquals(matched(driver, m, shop).map((h) => h.entities[0]), ['p2'])
})

test('a rule gate matches before the component has a table', () => {
  let driver = open(':memory:')
  cleanup(driver.close)
  let s = storage(driver, shop)
  s.install()
  s.tx((tx) => tx.patch([{ entity: { eid: 'p1' }, product: { price: 9 } }]))
  let m = match('.product, +!shelf')
  assertEquals(
    matched(driver, m, shop, { absent: ['shelf'] }).map((h) => h.entities),
    [['p1']],
  )
})

test('two patterns share a variable, and that is the join', () => {
  let { driver } = floor()
  // The review and the product it is about, in one statement: `$p` is an entity
  // in the first pattern and a reference property in the second, and both are
  // integer spine ids, so the compare is an integer compare.
  let m = match('$p .product; .review, review.product=$p')
  let hits = matched(driver, m, shop)
  assertEquals(hits.map((h) => h.entities), [['p1', 'r1']])
  assertEquals(hits[0].vars, { p: 'p1' })
  // One statement, not one per pattern.
  assertEquals(render(rule(m, shop)).sql.split('select').length - 1 > 0, true)
  assert(!render(rule(m, shop)).sql.includes(';'))
})

test('a variable reads through references from the entity its path reaches', () => {
  let { driver } = floor()
  // The review wears neither `product` nor the maker's `doc`: each path is
  // read from the entity it reaches, a value as itself and a reference as the
  // id it stores, which joins the maker's pattern.
  let m = match(
    '.review, review.product.product.price=$price, ' +
      'review.product.product.maker=$m; $m .doc',
  )
  let hits = matched(driver, m, shop)
  assertEquals(hits.map((h) => [h.entities, h.vars]), [
    [['r1', 'm1'], { price: 9, m: 'm1' }],
  ])
})

test('a collection keeps every correlated member under one outer binding', () => {
  let { driver } = floor()
  let found = matched(
    driver,
    match('$p .product; [$r .review, review.product=$p, review.stars=$stars]'),
    shop,
  )
  assertEquals(found.map((row) => [row.entities, row.collections]), [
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
  ])
})

test('a variable binds through references to what they reach', () => {
  let { driver } = floor()
  // The review's product's maker, and its price: each read where the path
  // ends, on the product, never as a component of the review.
  let found = matched(
    driver,
    match(
      '$m .doc.title=Herbert; [$r .review, review.product.product.maker=$m, review.product.product.price=$price]',
    ),
    shop,
  )
  assertEquals(
    found.map((
      row,
    ) => [row.entities, row.collections?.[0].members.map((m) => m.vars)]),
    [[['m1'], [{ m: 'm1', r: 'r1', price: 9 }]]],
  )
  assertEquals(
    matched(driver, match('.review, review.product.doc.title=$title'), shop)
      .map((row) => row.vars),
    [{ title: 'Dune' }],
  )
})

test("an entity's eid binds as a plain value, as text that names it does", () => {
  let { driver, s } = floor()
  // A review names its product's eid as text in its title, and the product's
  // reference meets it through the eid it reaches.
  s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, doc: { title: 'p1' } }]))
  assertEquals(
    matched(
      driver,
      match('$r .review, doc.title=$p; .review, review.product.entity.eid=$p'),
      shop,
    ).map((row) => row.vars),
    [{ r: 'r1', p: 'p1' }],
  )
  assertEquals(
    matched(driver, match('.doc.title=$e; $p .product, entity.eid=$e'), shop)
      .map((row) => row.vars),
    [{ e: 'p1', p: 'p1' }],
  )
})

test('a top-level collection has one outer binding, even when empty', () => {
  let { driver } = floor()
  assertEquals(matched(driver, match('[.review.stars>10]'), shop), [{
    entities: [],
    vars: {},
    collections: [{ vars: [], entityVars: [], members: [] }],
  }])
  assertEquals(
    matched(driver, match('[$p .product]'), shop)[0]
      .collections?.[0].members.map((row) => row.entities),
    [['p1'], ['p2']],
  )
})

test('nested collections correlate to the member above them', () => {
  let { driver } = floor()
  let [outer] = matched(
    driver,
    match('[$p .product; [$r .review, review.product=$p]]'),
    shop,
  )
  assertEquals(
    outer.collections?.[0].members.map((row) => [
      row.entities,
      row.collections?.[0].members.map((member) => member.entities),
    ]),
    [[['p1'], [['r1']]], [['p2'], []]],
  )
})

// A maker's products, each as one binding's entities.
let held = (driver: ReturnType<typeof mem>, source: string) =>
  matched(driver, match(source), shop).map((row) => row.entities)

test('a none collection keeps only the bindings it has no member for', () => {
  let { driver, s } = floor()
  let unreviewed = '$p .product; ![$r .review, review.product=$p]'
  assertEquals(held(driver, unreviewed), [['p2']])
  // Every product reviewed: no product is without a review.
  let ready =
    '$m .doc.title=Herbert; ![$p .product.maker=$m; ![$r .review, review.product=$p]]'
  assertEquals(held(driver, ready), [])
  s.tx((tx) =>
    tx.patch([{ entity: { eid: 'r2' }, review: { stars: 2, product: 'p2' } }])
  )
  assertEquals(held(driver, unreviewed), [])
  assertEquals(held(driver, ready), [['m1']])
  // The kept binding still says every bracket, the none one empty.
  assertEquals(
    matched(driver, match(`${ready}; [$p .product.maker=$m]`), shop)[0]
      .collections?.map((c) => c.members.length),
    [0, 2],
  )
})

test('a collection reads unchanged members through a batch overlay', () => {
  let { driver } = floor()
  let m = match('$p .product; [$r .review, review.product=$p]')
  let over = overlay(driver, shop, [{
    entity: { eid: 'p1' },
    product: { price: 12 },
  }], reads(m, shop))
  assertEquals(
    matched(driver, m, shop, {}, {
      at: over.at,
      touched: [over.ids.get('p1')!],
    }, over.with)[0].collections?.[0].members.map((row) => row.entities),
    [['r1']],
  )
})

test('a variable can tie two plain properties together', () => {
  let { driver } = floor()
  // Both products were made by the same maker, said as a join rather than as
  // a literal: two `product` rows whose `maker` agrees, one of them Dune.
  let m = match(
    '.doc.title=Dune, product.maker=$m; .doc.title=Ubik, product.maker=$m',
  )
  assertEquals(matched(driver, m, shop).map((h) => h.entities), [['p1', 'p2']])
})

test('an entity variable and a plain value are not the same slot', () => {
  // The query is the caller's mistake, so it is refused, not a fault.
  let no = assertThrows(
    () => render(rule(match('$x .product; .doc.title=$x'), shop)),
    Error,
    'entity in one place',
  )
  assertEquals(no.name, 'Refused')
})

test('the same statement reads a batch that has not landed', () => {
  let { driver } = floor()
  let m = match('$p .product; .review, review.product=$p')
  let bundles = [
    // A review of Ubik, and a price change — neither written yet.
    { entity: { eid: 'r2' }, review: { stars: 3, product: 'p2' } },
    { entity: { eid: 'p1' }, product: { price: 99 } },
  ]
  let over = overlay(driver, shop, bundles, reads(m, shop))
  assertEquals(
    matched(driver, m, shop, {}, { at: over.at }, over.with)
      .map((h) => h.entities).sort(),
    [['p1', 'r1'], ['p2', 'r2']],
  )
  // And without the overlay, the same statement answers what is committed.
  assertEquals(matched(driver, m, shop).map((h) => h.entities), [['p1', 'r1']])
})

test('a gate over a batch sees what the batch will add', () => {
  let { driver } = floor()
  let m = match('.product, +!shelf')
  let over = overlay(
    driver,
    shop,
    [
      { entity: { eid: 'p1' }, shelf: { aisle: 'a' } },
      { entity: { eid: 'p2' }, shelf: { aisle: 'b' } },
    ],
    reads(m, shop),
  )
  // The batch shelves both, so the rule that fires on "a product not on a
  // shelf" has nothing left to fire on — which is exactly what makes a gated
  // rule fire once and no more.
  assertEquals(
    matched(driver, m, shop, {}, { at: over.at }, over.with).length,
    0,
  )
  // …and without it, both are still unshelved.
  assertEquals(matched(driver, m, shop).length, 2)
})

test('a removal is a clause, and only a batch answers it', () => {
  let { driver } = floor()
  // `-product`: the entities this batch took `product` off. p1 keeps its doc,
  // so the rest of the pattern is answered from the committed file as usual.
  let m = match('.doc, -product')
  let bundles = [{ entity: { eid: 'p1' }, product: null }]
  let over = overlay(driver, shop, bundles, reads(m, shop))
  assertEquals(
    matched(driver, m, shop, {}, { at: over.at, gone: over.gone }, over.with)
      .map((h) => h.entities),
    [['p1']],
  )
  // Asked of the file outright, nothing was removed: a match with no batch
  // under it is about what IS, never about what went.
  assertEquals(matched(driver, m, shop).length, 0)
  // And a batch that removed something else says nothing about `product`.
  let other = overlay(driver, shop, [{ entity: { eid: 'r1' }, review: null }], [
    ...reads(m, shop),
    'review',
  ])
  assertEquals(
    matched(driver, m, shop, {}, { at: other.at, gone: other.gone }, other.with)
      .length,
    0,
  )
})

test('a component removed and written again in one batch is not gone', () => {
  let { driver } = floor()
  let m = match('-product')
  let bundles = [
    { entity: { eid: 'p1' }, product: null },
    { entity: { eid: 'p1' }, product: { price: 12 } },
  ]
  let over = overlay(driver, shop, bundles, reads(m, shop))
  assertEquals(
    matched(driver, m, shop, {}, { at: over.at, gone: over.gone }, over.with)
      .length,
    0,
  )
})

test('the components a match reads are what an overlay must cover', () => {
  assertEquals(
    reads(match('$p .product, doc.title=$t; .review, review.product=$p'), shop)
      .sort(),
    ['doc', 'product', 'review'],
  )
})
