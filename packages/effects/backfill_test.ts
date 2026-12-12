import { type Bundle, graph } from '@yaks/graph'
import { and, eq, present } from '@yaks/query'
import { ram } from '@yaks/ram'
import { clock, equal, match, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { backfill, effectDoc, effects } from './mod.ts'

let text = { type: 'string' }
let vocab = loadVocab([effectDoc, {
  $defs: {
    reader: { component: true, properties: { name: text } },
    book: { component: true, properties: { by: text } },
    copy: { component: true, properties: { for: text } },
    ready: { component: true },
    retired: { component: true },
    deliver: { effect: true, created: ['reader'], removed: ['retired'] },
  },
}])

let entity = (eid: string) => ({ eid })
let ada = entity('ada')
let retired = { entity: ada, retired: {}, backfill: null }
let known = { entity: entity('one'), copy: { for: 'ada' } }
let setup = async (race?: Bundle) => {
  let time = clock()
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [effects(vocab, { owes: 'declared' })],
  })
  await g.apply([
    { entity: ada, reader: { name: 'ada' } },
    ...['one', 'two', 'three'].map((eid) => ({
      entity: entity(eid),
      book: { by: 'ada' },
    })),
    { entity: entity('other'), book: { by: 'other' } },
  ])
  let pages: string[][] = []
  let turn = async () => {
    let fx = effects(vocab, {
      clock: time,
      write: async (batch) => {
        if (race) {
          await g.apply([race])
          race = undefined
        }
        return g.apply(batch, { trusted: true })
      },
    })
    fx.handle({
      deliver: backfill<{ name: string }>({
        target: 'reader',
        retired: 'retired',
        source: ({ name }) => eq('book.by', name),
        busy: ({ name }) => and(eq('copy.for', name), present('ready')),
        output: 'copy',
        page: 2,
        plan: (rows, { name }) => {
          pages.push(rows.map((b) => b.entity.eid))
          return rows.map(({ entity }) => ({
            entity,
            copy: { for: name },
            ready: {},
          }))
        },
      }),
    })
    await time.advance(100)
    await fx.work(g, undefined, 1)
  }
  return { g, pages, turn }
}

let restart = await (async () => {
  let { g, turn, pages } = await setup()
  await g.apply([known])
  await turn()
  let first = await g.get(['ada', 'one', 'two', 'three'])
  await turn()
  let pending = await g.read('.effect')
  await g.apply([{ entity: entity('two'), ready: null }])
  await turn()
  return {
    first,
    pending,
    pages,
    reader: (await g.get(['ada']))[0],
    effects: await g.read('.effect'),
  }
})()
test('backfill resumes after the page drains, preserving existing outputs', () => {
  let { first, pending, pages, reader, effects } = restart
  match(first[0], { backfill: { after: 'two' } })
  equal(first[1].ready, undefined)
  match(first[2], { copy: { for: 'ada' }, ready: {} })
  equal(first[3].copy, undefined)
  match(pending[0], { effect: { attempts: 0 } })
  equal(pages, [['one', 'two'], ['three']])
  equal(reader.backfill, undefined)
  equal(effects, [])
})

for (let race of [known, retired]) {
  let { g, turn } = await setup(race)
  await turn()
  let [reader, one, two] = await g.get(['ada', 'one', 'two'])
  let [run] = await g.read('.effect')
  await turn()
  let final = await g.read('.copy')
  test(`backfill rechecks a concurrent ${race === known ? 'delivery' : 'retirement'} without advancing`, () => {
    equal(reader.backfill, undefined)
    equal(one.ready, undefined)
    equal(two.copy, undefined)
    match(run, { effect: { attempts: 0 } })
    equal(final.length, race === known ? 2 : 0)
  })
}

let stalled = await (async () => {
  let { g, turn } = await setup()
  await turn()
  await g.apply([{ entity: entity('bob'), reader: { name: 'other' } }])
  await turn()
  return await g.get(['ada', 'three', 'other'])
})()
test('a busy target leaves other backfills free to run', () => {
  let [reader, pending, other] = stalled
  match(reader, { backfill: { after: 'two' } })
  equal(pending.copy, undefined)
  match(other, { copy: { for: 'other' } })
})
