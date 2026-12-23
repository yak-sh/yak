// Which components a read answers with: the ones its query names, or with a
// `.fields` projection the properties it names and the entities they reach.

import { and, parse, present, through, whole } from '@yaks/query'
import { frozen } from '@yaks/fp'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { loadVocab, type PropSchema } from '@yaks/vocab'
import type { Bundle } from './bundle.ts'
import { graph } from './graph.ts'
import { named, projection } from './projection.ts'
import { books, graphTests } from './testing.ts'

let comp = (properties: Record<string, PropSchema> = {}) => ({
  component: true,
  type: 'object',
  properties,
})

// `module` is a component, and a property of `symbol` too.
let vocab = loadVocab([{
  $defs: {
    file: comp({ path: { type: 'string' } }),
    module: comp({ blob: { type: 'string' } }),
    symbol: comp({ module: { type: 'string' } }),
    doc: comp({ title: { type: 'string' } }),
  },
}])

let asks = (query: string) => [...named(vocab, query) ?? ['*']].sort()

test('a read answers the components its query names', () => {
  for (
    let [query, comps] of [
      ['.file', ['file']],
      ['.file&?doc', ['doc', 'file']],
      ['.file&?module', ['file', 'module']],
      ['.module&.symbol.module=m1', ['module', 'symbol']],
      ['.file&!doc', ['file']],
      ['(.file|.module)&?doc', ['doc', 'file', 'module']],
      ['id=f1', ['*']],
      // a projection carries the components its paths start from
      ['.file&.fields=doc.title', ['doc']],
      ['id=f1&.fields=entity.eid', []],
    ] as const
  ) assertEquals(asks(query), [...comps], query)
})

test('the components a query names follow its vocabulary, its nesting and its tree', () => {
  let line = '.file&.doc.title=a'
  let ast = structuredClone(parse(line))
  assertEquals([...named(vocab, ast)!].sort(), ['doc', 'file'])
  ast.clauses = parse('.module').clauses
  assertEquals([...named(vocab, ast)!], ['module'])
  // the same words where only one of them is declared
  let files = loadVocab([{ $defs: { file: comp() } }])
  assertEquals(asks(line), ['doc', 'file'])
  assertEquals([...named(files, line)!], ['file'])
  assertEquals(asks(line), ['doc', 'file'])
  // a reverse association's own test is named only when nested ones are asked
  let reviewed = frozen(
    and(present('book'), through('reviews', present('doc'))),
  )
  let names = (nested: boolean) => [...named(books, reviewed, nested)!].sort()
  let [flat, nested] = [names(false), names(true)]
  assertEquals(flat.includes('doc'), false)
  assertEquals(nested.includes('doc'), true)
  assertEquals([names(false), names(true)], [flat, nested])
})

await graphTests(async ({ test, store }) => {
  // A shelf: a publisher, two books, a review of each.
  let shelf = graph({
    storage: await store(books, { number: false }),
    vocab: books,
  })
  await shelf.apply([
    { entity: { eid: 'p1' }, doc: { title: 'Ace' } },
    {
      entity: { eid: 'b1' },
      doc: { title: 'Dune', body: 'sand' },
      book: { pages: 412, publisher: 'p1' },
    },
    { entity: { eid: 'b2' }, doc: { title: 'Emma' }, book: { pages: 300 } },
    { entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } },
    { entity: { eid: 'r2' }, review: { stars: 2, book: 'b2' } },
  ])
  let at = (eid: string, comps: Record<string, unknown> = {}) => ({
    entity: { eid },
    ...comps,
  })

  let markers = loadVocab({
    $defs: {
      doc: comp({ title: { type: 'string' }, body: { type: 'string' } }),
      native: comp(),
    },
  })
  let marked = graph({
    storage: await store(markers, { number: false }),
    vocab: markers,
  })
  await marked.apply([
    at('a', { doc: { title: 'A', body: 'large body' }, native: {} }),
    at('b', { doc: { title: 'B', body: 'large body' } }),
  ])
  let markerQuery = '.doc ?doc .fields=doc.title,native .order=doc.title'
  let markerCut = projection(markers, markerQuery)!

  test('property projections retain requested empty markers without widening other components', async () => {
    assertEquals(await marked.read(whole(markerQuery)), [
      at('a', { doc: { title: 'A' }, native: {} }),
      at('b', { doc: { title: 'B' } }),
    ])
    assertEquals(
      markerCut.cut(at('a', {
        doc: { title: 'A', body: 'not requested' },
        native: {},
      })),
      at('a', { doc: { title: 'A' }, native: {} }),
    )
    assertEquals(
      markerCut.cut(at('b', { doc: { title: 'B' } })),
      at('b', { doc: { title: 'B' } }),
    )
    assertEquals(markerCut.own, { doc: ['title'], native: [] })
  })

  test('a projection answers what it names, and what its paths reach', async () => {
    let reviews = '.review&.order=-review.stars&.fields='
    let cases: [string, Bundle[]][] = [
      // each selected entity narrowed to the properties named
      ['review.stars', [
        at('r1', { review: { stars: 5 } }),
        at('r2', { review: { stars: 2 } }),
      ]],
      // through a reference: the reference itself, and a bundle of its own
      // for what it reaches, carrying what was read off it
      ['review.stars,review.book.doc.title', [
        at('r1', { review: { stars: 5, book: 'b1' } }),
        at('r2', { review: { stars: 2, book: 'b2' } }),
        at('b1', { doc: { title: 'Dune' } }),
        at('b2', { doc: { title: 'Emma' } }),
      ]],
      // two hops, where one book names no publisher
      ['review.book.book.publisher.doc.title', [
        at('r1', { review: { book: 'b1' } }),
        at('r2', { review: { book: 'b2' } }),
        at('b1', { book: { publisher: 'p1' } }),
        at('p1', { doc: { title: 'Ace' } }),
        at('b2'),
      ]],
      // a whole component, here or where a path reaches, is all its properties
      ['review', [
        at('r1', { review: { stars: 5, book: 'b1' } }),
        at('r2', { review: { stars: 2, book: 'b2' } }),
      ]],
      ['review.stars,review.book.book', [
        at('r1', { review: { stars: 5, book: 'b1' } }),
        at('r2', { review: { stars: 2, book: 'b2' } }),
        at('b1', { book: { pages: 412, publisher: 'p1' } }),
        at('b2', { book: { pages: 300 } }),
      ]],
    ]
    for (let [fields, answer] of cases) {
      assertEquals(await shelf.read(whole(reviews + fields)), answer, fields)
    }
  })

  let files = graph({ storage: await store(vocab, { number: false }), vocab })
  await files.apply([
    at('f1', { file: { path: 'main.ts' }, doc: { title: 'Main' } }),
  ])
  test('a whole component with one property projects that property', async () => {
    assertEquals(await files.read(whole('.file&.fields=file')), [
      at('f1', { file: { path: 'main.ts' } }),
    ])
  })

  test('an entity both selected and reached is answered once', async () => {
    let docs =
      '.doc&.order=doc.title&.fields=doc.title,book.publisher.doc.title'
    assertEquals(await shelf.read(whole(docs)), [
      at('p1', { doc: { title: 'Ace' } }),
      at('b1', { doc: { title: 'Dune' }, book: { publisher: 'p1' } }),
      at('b2', { doc: { title: 'Emma' } }),
    ])
  })
})
