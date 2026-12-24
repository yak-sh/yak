// Hosts can hold a graph to its explicit declarations and keyword vocabulary.
import { equal, test, throws } from '@yaks/testing'
import { type Taken, wordsOf } from './words.ts'
import type { VocabDoc } from '@yaks/vocab'
let facets: Taken<'vocab'> = [[
  {
    docs: [{
      $defs: {
        record: {
          component: true,
          type: 'object',
          prefix: 'R',
          by_name: true,
          properties: { value: { type: 'string' } },
        },
      },
    }],
  },
  {},
  'records',
]]
let exact = { implicit: false, keywords: [] }
test('explicit host words refuse paths outside their configured vocabulary', async () => {
  let v = wordsOf(facets, undefined, exact).vocab
  equal(v.aim('record.value')[0].prop, 'value')
  await throws(() => v.aim('commit.target'), 'commit')
  equal(wordsOf(facets).vocab.aim('commit.target')[0].prop, 'target')
  equal(v.comp('record')?.keywords.by_name, undefined)
  equal(wordsOf(facets).vocab.comp('record')?.keywords.by_name, true)
  equal(v.kind('record')?.prefix, 'R')
  equal(wordsOf(facets, undefined, exact).vocab, v)
})

test('decoded vocabularies share their compilation across different graph declarations', () => {
  let docs = (type = 'string'): VocabDoc[] => [{
    $defs: {
      note: { component: true, properties: { text: { type } } },
    },
  }]
  let first = wordsOf(facets, docs()).vocab
  let changed = wordsOf(facets, docs('integer')).vocab
  equal(wordsOf(facets, docs()).vocab, first)
  equal(changed.prop('note', 'text')?.scalar, 'number')
  equal(first.prop('note', 'text')?.affinity, 'text')
})

test('a facet revises the composed words by its options, each choice its own vocabulary', () => {
  let revise = (docs: VocabDoc[], options: Record<string, unknown>) =>
    docs.map((d) => ({
      ...d,
      $defs: Object.fromEntries(
        Object.entries(d.$defs ?? {}).map(([name, s]) => [
          name,
          name == options.quiet ? { ...s, journal: false } : s,
        ]),
      ),
    }))
  let facet = { revise }
  let of = (quiet?: string) =>
    wordsOf([...facets, [facet, { quiet }, 'quieter']], undefined, exact).vocab
  equal(of('record').comp('record')?.journal, false)
  equal(of().comp('record')?.journal, true)
  equal(of('record'), of('record'))
})
