import { equal, test } from '@yaks/testing'
import { type Comp, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { reachDoc } from './vocab.ts'
import { deliveryOf, wanting } from './wanted.ts'

let text = { type: 'string' as const }
let vocab = loadVocab([reachDoc, {
  $defs: {
    note: { component: true, type: 'object', properties: { text } },
    wake: { component: true, type: 'object', properties: { for: text } },
    watch: {
      component: true,
      type: 'object',
      properties: { query: text, carry: { type: 'boolean' } },
    },
  },
}])
let world = async (queries: [string, boolean][]) => {
  let told: string[] = []
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [wanting((_, eid) => told.push(eid), () => ({}))],
  })
  let subs = queries.map(() => mint())
  await g.apply(
    queries.map(([query, carry], i) => ({
      entity: { eid: subs[i] },
      wake: { for: 'ada' },
      watch: { query, ...carry ? { carry } : {} },
    })),
  )
  return { g, subs, told }
}

test('a row is owed once to each subscription that wants it, in its own commit', async () => {
  let { g, subs } = await world([
    ['.note.text=soup', true],
    ['.note', true],
    ['.note', false],
  ])
  let eid = mint()
  let first = await g.apply([{ entity: { eid }, note: { text: 'soup' } }])
  await g.apply([{ entity: { eid }, note: { text: 'soup' } }])
  await g.apply([{ entity: { eid: mint() }, wake: { for: 'bo' } }])
  let owed = await g.read('.carry')
  equal(first.filter((b) => b.carry).length, 2)
  equal(
    owed.map((b) => b.entity.eid).sort(),
    [deliveryOf(subs[0], eid), deliveryOf(subs[1], eid)].sort(),
  )
  equal(owed.map((b) => (b.carry as Comp).row), [eid, eid])
})

test('a subscription that cannot be asked is told of and refuses no write', async () => {
  let { g, subs, told } = await world([['.nowhere.at=$', true]])
  told.length = 0
  await g.apply([{ entity: { eid: mint() }, note: { text: 'soup' } }])
  equal([(await g.read('.note')).length, told], [1, subs])
})
