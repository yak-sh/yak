// A day counted from what changed ends in the numbers a whole recount gives.
import { equal, test, throws } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { counter, recompute } from './counting.ts'
import { type Feed, hearing } from './service.ts'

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
      '@yaks/file',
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

let boxes = await Promise.all(Array.from({ length: 14 }, box))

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

test('a request is counted in the harness that ran it', async () => {
  let { graph, model, counts } = boxes[13]
  let [{ entity: provider }] = await graph.apply([{
    entity: { eid: '$p' },
    provider: { name: 'codex-cli', api: 'codex' },
  }])
  await graph.apply([
    { entity: { eid: 'f' }, file: { path: 'runs/s.out' } },
    {
      entity: { eid: 'go' },
      entry: { session: 's' },
      using: { provider: provider.eid },
    },
    {
      entity: { eid: 'd' },
      entry: { session: 's' },
      ask: { to: model.eid },
      usage: { input_tokens: 1e6, output_tokens: 0 },
      lines: { file: 'f', start: 1 },
    },
  ], { trusted: true, now: `${day}T12:01:00.000Z` })
  let { harnesses } = await counts.tally(day)
  equal(harnesses, {
    yaks: [0, 0, 3e6, 0, 12, 3],
    codex: [0, 0, 1e6, 0, 4, 1],
  })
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

test('a later counter takes up the slices kept, and hears only what came since', async () => {
  let { graph, counts } = boxes[7]
  await counts.save(5)
  let next = counter(graph)
  equal(await next.load(), 5)
  // Unheard, a correction shows that the kept slices are what it adds up.
  await graph.apply([doubled], { trusted: true })
  equal((await next.tally(day)).dollars, 12)
  next.hear([doubled])
  equal(await next.tally(day), await recompute(graph, day))
})

test('a slice that changed since is not kept, so a later counter owes its day', async () => {
  let { graph, counts } = boxes[8]
  await counts.save(5)
  await graph.apply([doubled], { trusted: true })
  await counts.save(6)
  let next = counter(graph)
  equal([await next.load(), await next.owes(day)], [6, true])
  equal((await next.tally(day)).dollars, 16)
  await next.save(7)
  let last = counter(graph)
  equal([await last.load(), await last.owes(day)], [7, false])
})

test('slices another version of the code kept are counted again', async () => {
  let { graph, counts } = boxes[9]
  await counts.save(5)
  let [{ entity }] = await graph.read('.spend_heard')
  await graph.book([{ entity, spend_heard: { version: 0 } }])
  let next = counter(graph)
  equal(await next.load(), undefined)
  equal(await graph.read('.spend_heard'), [])
  await next.tally(day)
  await next.save(6)
  equal(await counter(graph).load(), 6)
})

test('a save that meets rows another counter wrote writes over them the next time', async () => {
  let { graph, ask, counts } = boxes[10]
  let other = counter(graph)
  await other.tally(day)
  await other.save(5)
  await ask('d', '12:01')
  await counts.tally(day)
  await throws(() => counts.save(6))
  await counts.save(7)
  let next = counter(graph)
  equal([await next.load(), await next.owes(day)], [7, false])
  equal((await next.tally(day)).dollars, 16)
})

// What a process that starts on slices kept up to 5 counts, handed this news.
let resumed = async (i: number, missed: boolean) => {
  let { graph, counts } = boxes[i]
  await counts.save(5)
  await graph.apply([doubled], { trusted: true })
  let from: number | undefined
  let feed: Feed = (each, at) => {
    from = at
    each({ applied: missed ? [] : [[doubled]], missed, seq: 9 })
    return () => {}
  }
  let { counts: next, heard } = await hearing(
    { graph, feed },
    new AbortController().signal,
  )
  return [from, heard(), (await next.tally(day)).dollars]
}

test('a restarted duty hears from where the one before it stopped', async () => {
  equal(await resumed(11, false), [5, 9, 16])
})

test('a restarted duty the feed no longer reaches counts the day whole', async () => {
  equal(await resumed(12, true), [5, 9, 16])
})
