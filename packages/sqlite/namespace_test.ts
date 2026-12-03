import { graph, mint } from '@yaks/graph'
import { derivedIn } from '@yaks/sql'
import { col, fn, select, sub, table } from '@yaks/sql/core'
import { equal, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { storage } from './mod.ts'
import { mem } from './testing.ts'

let item = `urn:uuid:${mint()}`, title = `urn:uuid:${mint()}`
let words = (name: string, prop: string): VocabDoc => ({
  label: '@test/library',
  $defs: {
    [name]: {
      $id: item,
      component: true,
      properties: {
        [prop]: { $id: title, type: 'string' },
      },
    },
    board: {
      component: true,
      properties: { query: { type: 'string', format: 'query' } },
    },
  },
})
let vocab = loadVocab(words('book', 'title'))
let store = storage(mem(), vocab)
let g = graph({ vocab, storage: store, provenance: false })
let eid = mint()
await g.apply([{
  entity: { eid },
  book: { title: 'Dune' },
  board: { query: '.book.title=Dune' },
}])

test('a SQLite rename keeps saved queries and data over the same layout', async () => {
  let kept = (await store.get([eid]))[0].board
  equal(g.reload?.(loadVocab(words('volume', 'name'))), true)
  equal((await g.read('.volume.name=Dune ?board'))[0], {
    entity: { eid },
    volume: { name: 'Dune' },
    board: { query: '.volume.name=Dune' },
  })
  equal((await store.get([eid]))[0].board, kept)
})

let total = (label: string, field: string): VocabDoc => ({
  label,
  $defs: {
    score: {
      $id: `urn:uuid:${mint()}`,
      component: true,
      properties: {
        [field]: { type: 'number' },
        total: { type: 'number', computed: true },
      },
    },
  },
})
let scores = loadVocab([
  total('@test/rank', 'rank'),
  total('@test/tally', 'points'),
])
let tally = { label: '@test/tally' }
let points = storage(mem(), scores, {
  derived: derivedIn(
    {
      'score.total': {
        tag: 'number',
        expr: () =>
          sub(select({
            cols: [fn('sum', col('points', 'score'))],
            from: table('score'),
          })),
      },
    },
    scores.in(tally),
    scores,
  ),
})
let metering = graph({ vocab: scores, storage: points, provenance: false })
await metering.in(tally).apply([{
  entity: { eid: mint() },
  score: { points: 7 },
}])
await metering.in({ label: '@test/rank' }).apply([
  { entity: { eid: mint() }, score: { rank: 99 } },
])

test('a derived expression reads the table its package declares', async () => {
  equal(
    (await metering.in(tally).read('.score.total=7'))[0].score,
    { points: 7, total: 7 },
  )
})
