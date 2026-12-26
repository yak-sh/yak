import { equal, test, throws } from '@yaks/testing'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { preparedDriver, snapshot } from '../sqlite/testing.ts'
import { storage } from '../sqlite/mod.ts'
import { compile, screen, sourceScreen } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    link: {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    },
  },
})
let driver = preparedDriver(snapshot(vocab))
let store = storage(driver, vocab, { schemaReady: () => true })
store.tx((tx) =>
  tx.patch([
    { entity: { eid: 'target' } },
    { entity: { eid: 'one' }, link: { to: 'target' } },
    { entity: { eid: 'two' }, link: { to: 'one' } },
  ])
)
let query = parse('.link.to=target')
let opts = { references: { target: null } }

test('an unresolved reference selector answers its known empty rows', () => {
  let compiled = compile(query, vocab, opts)
  equal(compiled.answer, [])
  equal(driver.query(compiled), [])
})
test('an empty reference selection still answers its aggregate', () => {
  equal(store.rows('.link.to=target .count', opts), [{ value: '', n: 0 }])
})
test('an empty reference arm leaves the other disjunct selected', () => {
  equal(store.rows('.link.to=target|.entity.eid=two', opts), [{ eid: 'two' }])
})
test('an empty reference selector remains a valid identity screen', () => {
  equal(driver.query(screen(query, vocab, opts)!), [])
})
test('an empty reference policy remains a valid source screen', () => {
  equal(
    driver.query(
      sourceScreen(vocab, {
        ...opts,
        visibility: { entity: query },
      })!,
    ),
    [],
  )
})
test('a value of a component no table holds yet selects nothing', () => {
  let absent = { absent: ['link'] }
  equal(compile(parse('.link.to=target'), vocab, absent).answer, [])
  equal(
    compile(parse('.link.to=target|.entity.eid=two'), vocab, absent).answer,
    undefined,
  )
  equal(compile(parse('!link.to'), vocab, absent).answer, undefined)
})

// A new store's rule asks for rows of words it has never written, a page at a
// time: it finds none without lowering a statement, as an extension told of
// each query it begins counts them. An aggregate still answers its row, and
// an order is lowered, to be refused where the vocabulary cannot read it.
let lowered = (query: string): [unknown, number] => {
  let begun = 0
  let extend = [{ name: 'counting', compile: {}, begin: () => void begun++ }]
  let { answer } = compile(parse(query), vocab, { absent: ['link'], extend })
  return [answer, begun]
}
let unworn: [string, [unknown, number]][] = [
  ['.link', [[], 0]],
  ['.link.to', [[], 0]],
  ['.link&!entity.eid .fields=* .limit=50 .after=one', [[], 0]],
  ['(.link&.entity.eid=two)|.link.to .limit=3', [[], 0]],
  ['.link .order=link.to', [[], 1]],
  ['.link.to<a|.link.to>a|.link.to~=a', [[], 0]],
  ['.link.to!=a', [undefined, 1]],
  ['.link|.entity.eid=two', [undefined, 1]],
  ['!link', [undefined, 1]],
  ['.link .count', [undefined, 1]],
]
for (let [query, answer] of unworn) {
  test(`a component no table holds yet is worn by nobody: ${query}`, () => {
    equal(lowered(query), answer)
  })
}

// A word the vocabulary refuses is refused beside an arm that selects nothing,
// as the lowering refuses it in a store that holds the arm's component.
let refused: [string, string][] = [
  ['.link&.group', 'no component called group'],
  ['.link&.link.nope', 'unknown property: link.nope'],
  ['.link&.to', '.to is a property, not a component'],
  ['.link&.link="x"', 'compares a component'],
]
for (let [query, said] of refused) {
  test(`a word refused beside an unworn one is refused: ${query}`, () =>
    throws(() => lowered(query), said))
}
