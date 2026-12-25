// A day counted from what changed ends in the numbers a whole recount gives.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { counter, recompute } from './counting.ts'

let day = '2026-10-20'

// `b`, read again as twice the tokens.
let doubled = {
  entity: { eid: 'b' },
  usage: { input_tokens: 2e6 },
  context_parts: { parts: { fixed: [0, 0, 2e6, 0] } },
}

let box = async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/doc',
      '@yaks/task',
      '@yaks/session',
      '@yaks/model',
      '@yaks/spend',
    ],
  }, ['graph'])
  await graph.apply([
    { entity: { eid: 's' }, session: { id: 's' } },
    { entity: { eid: 't' }, task: {}, doc: { title: 'T' } },
  ])
  let [{ entity: model }] = await graph.apply([{
    entity: { eid: '$m' },
    model: { name: 'm' },
    price: { input: 4, output: 20 },
  }])
  let ask = (eid: string, hm: string, input = 1e6) =>
    graph.apply([{
      entity: { eid },
      entry: { session: 's' },
      ask: { to: model.eid },
      usage: { input_tokens: input, output_tokens: 0 },
      context_parts: { parts: { fixed: [0, 0, input, 0] } },
    }], { trusted: true, now: `${day}T${hm}:00.000Z` })
  await ask('a', '00:05')
  await ask('b', '12:00')
  await ask('c', '23:55')
  let counts = counter(graph)
  graph.use({
    name: 'hears',
    hooks: { effect: (bundles) => (counts.hear(bundles), bundles) },
  })
  await counts.tally(day)
  let same = async (dollars: number, requests: number) => {
    let mine = await counts.tally(day)
    equal(mine, await recompute(graph, day))
    equal([mine.dollars, mine.requests], [dollars, requests])
    return mine
  }
  return { graph, model, ask, counts, same }
}

let boxes = await Promise.all(Array.from({ length: 7 }, box))

test('a new request is added', async () => {
  let { ask, same } = boxes[0]
  await ask('d', '12:01')
  await same(16, 4)
})

test('a request corrected after it was counted counts as corrected', async () => {
  let { graph, same } = boxes[1]
  await graph.apply([doubled], { trusted: true })
  await graph.apply([{
    entity: { eid: 'c' },
    cost: { dollars: 1, reported: true },
  }])
  await same(13, 3)
})

test('a request deleted, or whose usage came off, is taken out', async () => {
  let { graph, same } = boxes[2]
  await graph.apply([{ entity: { eid: 'a' }, $delete: true }])
  await graph.apply([{ entity: { eid: 'b' }, usage: null }])
  await same(4, 1)
})

test('a changed price weighs every request again', async () => {
  let { graph, model, same } = boxes[3]
  await graph.apply([{ entity: model, price: { input: 8 } }])
  await same(24, 3)
})

test('a task claimed and a fixed part learned late move the split', async () => {
  let { graph, same } = boxes[4]
  await graph.apply([
    { entity: { eid: 't' }, claim: { session: 's' } },
    { entity: { eid: 's' }, fixed: { parts: { skills: 1, system: 3 } } },
  ], { trusted: true })
  let { tasks, parts } = await same(12, 3)
  equal([tasks, parts], [{ t: [3e6, 12] }, {
    skills: [0, 0, 750000, 0, 3],
    system: [0, 0, 2250000, 0, 9],
  }])
})

test('a change is owed until its day is tallied', async () => {
  let { ask, counts } = boxes[5]
  equal(await counts.owes(day), false)
  await ask('d', '12:01')
  equal(await counts.owes(day), true)
  await counts.tally(day)
  equal(await counts.owes(day), false)
})

test('commits that went unheard are counted once it is told of them', async () => {
  let { graph, counts } = boxes[6]
  counts.hear = () => {}
  await graph.apply([doubled], { trusted: true })
  equal((await counts.tally(day)).dollars, 12)
  counts.miss()
  equal((await counts.tally(day)).dollars, 16)
})
