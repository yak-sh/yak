// The graph facet: the vector table a writing host adds to its database, and the
// `.near` compiler a host gets without wiring one up.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { parse } from '@yaks/query'
import {
  among,
  col,
  compile,
  render,
  select,
  table,
  tally,
  val,
} from '@yaks/sql'
import { add } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { extend, meaning, plugins, reply, schema } from './graph.ts'
import { TABLE } from './ddl.ts'
import { hashEmbedder } from './embedder.ts'
import { mem, none, shop, stocked } from './testing.ts'
import { record } from '@yaks/trace'

let hash = { embedder: { provider: 'hash' } }
// Databases are fixtures, built once: the tests below only read them. Raising
// the vector table is SQLite's own work and takes longer than the budget.
let db = await stocked()
let raised = open(':memory:')
add(raised, schema())

test('the schema raises the vectors, and plugins add no rule to apply()', () => {
  assertEquals(plugins(), [])
  assertEquals(tally(raised, TABLE), 0)
})

test('a host that lends its drains has them told of each committed write', () => {
  let told: unknown[] = []
  let sleeper = {
    wrote: <T>(bundles: T) => (told.push(bundles), bundles),
  }
  let [plugin] = plugins(undefined, { sleeper })
  let wrote = [{ entity: { eid: 'book-1' }, book: { title: 'Emma' } }]
  let effect = plugin.hooks!.effect as unknown as (
    b: typeof wrote,
  ) => unknown
  assertEquals(effect(wrote), wrote)
  assertEquals(told, [wrote])
})

test('a lender with no embedder yet ranks nothing, and is asked again', async () => {
  let lent: ReturnType<typeof hashEmbedder> | null = null
  let host = {
    storage: { statements: db },
    vocab: shop,
    graph: none,
    embedders: { later: () => lent },
  }
  let options = { embedder: { provider: 'later', model: 'later' } }
  let find = meaning(host, options), [near] = extend(host, options)
  assertEquals(await find('dragon'), [])
  lent = hashEmbedder()
  assert((await find('dragon')).length > 0)
  let q = compile(parse('.near=book-1&.order=similar'), shop, {
    extend: [near],
  })
  assertEquals(db.query(q).map((r) => String(r.eid))[0], 'book-2')
})

test('a config that turns the reply off answers a write with nothing', async () => {
  let made = { entity: { eid: 'book-1' }, book: {} }
  let answer = reply(
    { storage: {}, vocab: shop, graph: none as never },
    { ...hash, reply: false },
  )
  assertEquals(await answer(made, [], [made]), [])
})

test('adding the schema again changes nothing', () => {
  add(raised, schema())
  assertEquals(tally(raised, TABLE), 0)
})

test('the extension a config builds answers .near over these vectors', () => {
  let [near] = extend({ storage: { statements: db } }, hash)
  let q = compile(parse('.near=book-1&.order=similar'), shop, {
    extend: [near],
  })
  assertEquals(db.query(q).map((r) => String(r.eid))[0], 'book-2')
})

test('the neighbourhood the config bounded is the one it gets', () => {
  let [near] = extend({ storage: { statements: db } }, {
    ...hash,
    neighbours: 1,
  })
  assertEquals(
    db.query(compile(parse('.near=book-1'), shop, { extend: [near] })).length,
    1,
  )
  let [strict] = extend({ storage: { statements: db } }, {
    ...hash,
    floor: 0.99,
  })
  let tight = compile(parse('.near=book-1'), shop, { extend: [strict] })
  assertEquals(db.query(tight).length, 0)
})

test('no embedder named is no space to rank in, and no extension', () => {
  // The host still comes up: `.near` gets the compiler's own refusal, which is
  // the same answer a host that never composed this plugin gives.
  assertEquals(extend({ storage: { statements: mem() } }, {}), [])
  assertThrows(
    () => compile(parse('.near=book-1'), shop, { extend: [] }),
    Error,
  )
})

test('a key that has not arrived still names the space it will fill', () => {
  // Waiting for a key is the sweep's problem: what a query needs is the model
  // name, and the config says that whether or not the environment has a token.
  let [near] = extend({ storage: { statements: db } }, {
    embedder: { provider: 'gpu', model: 'hash-64', key: undefined },
  })
  let q = compile(parse('.near=book-1&.order=similar'), shop, {
    extend: [near],
  })
  assertEquals(db.query(q).map((r) => String(r.eid))[0], 'book-2')
})

test('a phrase search sees an embedder that arrives after composition', async () => {
  let options: { embedder?: { provider: string } } = {}
  let find = meaning(
    { storage: { statements: db }, vocab: shop, graph: none },
    options,
  )
  assertEquals(await find('dragon'), [])
  options.embedder = { provider: 'hash' }
  assert((await find('dragon')).length > 0)
})

test('a phrase search runs its steps and their statements under its span', async () => {
  let graph = { get: () => [] }
  let { spans } = await record(
    graph,
    () =>
      meaning({ storage: { statements: db }, vocab: shop, graph }, hash)(
        'dragon',
      ),
  )
  let span = (name: string) => spans.find((s) => s.name == name)!
  let steps = ['embed', 'rank', 'excerpts'].map((name) => span(name).parent)
  assertEquals(steps, steps.map(() => span('meaning').id))
  assert(spans.some((s) => s.kind == 'sql' && s.parent == span('rank').id))
})

test('words embedded once rank every search given their vector', async () => {
  let asked: string[] = [], counted = hashEmbedder()
  let embedders = {
    counted: () => ({
      model: counted.model,
      embed: (text: string) => (asked.push(text), counted.embed(text)),
    }),
  }
  let find = meaning(
    { storage: { statements: db }, vocab: shop, graph: none, embedders },
    { embedder: { provider: 'counted', model: 'asked' } },
  )
  let vector = await find.embed('dragon')
  let shared = await Promise.all([
    find('dragon', { vector }),
    find('dragon', { vector }),
  ])
  assertEquals(asked, ['dragon'])
  let alone = await find('dragon')
  assertEquals(shared, [alone, alone])
})

// A storage's filter line, here a list of entity names: what it admits is its
// own business, the search only ranks among it.
let screen = (line: string) =>
  render(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), line.split(',').map(val)),
  }))
let ranked = (words: string, within?: string, storage = {}) =>
  meaning(
    { storage: { statements: db, ...storage }, vocab: shop, graph: none },
    hash,
  )(words, { within }).then((hits) => hits.map((h) => h.entity))

test('a phrase search ranks only among what a filter line admits', async () => {
  assertEquals(
    await ranked('dragon burglar', 'book-3,review-4', {
      screen,
    }),
    ['book-3', 'review-4'],
  )
})

test('a filter line needs storage that can narrow a search', () =>
  assertRejects(() => ranked('dragon', '.book'), Error, 'cannot narrow'))

test('SQL facets reject storage without a statement capability', () => {
  assertThrows(() => extend({ storage: {} }, hash), Error, 'no SQL statements')
  assertThrows(
    () => meaning({ storage: {}, vocab: shop, graph: none }),
    Error,
    'no SQL statements',
  )
})
