// Reads recorded beside a store and answered from the record: each once, never
// after a write, and never for another reader's question.
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { type Ahead, answering, readAhead, recording } from './ahead.ts'
import { pooledBlog } from './testing.ts'

let post = (eid: string, title: string) => ({
  entity: { eid },
  post: { title },
})
let titles = (rows: Bundle[]) => rows.map((b) => (b.post as Comp)?.title)

// A graph that counts what reaches it, and a record of it made by `reads`.
let made = async (reads: (g: ReturnType<typeof graph>) => Promise<unknown>) => {
  let g = graph({ storage: ram(pooledBlog), vocab: pooledBlog })
  await g.apply([post('p1', 'One'), post('p2', 'Two')])
  let { graph: watched, ahead } = recording(g)
  await reads(watched)
  let asked = 0
  let counted = {
    ...g,
    read: ((q, o) => (asked++, g.read(q, o))) as typeof g.read,
    get: ((e, c, o) => (asked++, g.get(e, c, o))) as typeof g.get,
  }
  // As it crosses a wire.
  let wire = JSON.parse(JSON.stringify(ahead())) as Ahead
  return { g, over: readAhead(counted, wire).graph, asked: () => asked }
}

let once = await made((g) => Promise.resolve(g.get(['p1'])))
test('a recorded read is answered once, then asked of the store', async () => {
  await once.g.apply([post('p1', 'Moved')])
  equal(titles(await once.over.get(['p1'])), ['One'])
  equal(once.asked(), 0)
  equal(titles(await once.over.get(['p1'])), ['Moved'])
  equal(once.asked(), 1)
})

let written = await made((g) => Promise.resolve(g.read('.post')))
test('a write drops what was read ahead of it', async () => {
  await written.over.apply([post('p3', 'Three')])
  equal(titles(await written.over.read('.post')).length, 3)
  equal(written.asked(), 1)
})

let screened = await made((g) => Promise.resolve(g.read('.post')))
test('a read under a screen is never answered by one made without it', async () => {
  let visibility = { entity: '.post.title=One' }
  equal(titles(await screened.over.read('.post', { visibility })), ['One'])
  equal(screened.asked(), 1)
  // Its own abort signal changes no answer.
  let signal = new AbortController().signal
  equal((await screened.over.read('.post', { signal })).length, 2)
  equal(screened.asked(), 1)
})

test("a run's questions are answered afresh for the next, as often as it asked", async () => {
  let g = graph({ storage: ram(pooledBlog), vocab: pooledBlog })
  await g.apply([post('p1', 'One')])
  let visibility = { entity: '.post.title=Two' }
  let first = readAhead(g)
  await first.graph.get(['p1'])
  await first.graph.get(['p1'])
  await first.graph.read('.post', { visibility })
  first.drop()
  await first.graph.read('.post')
  await g.apply([post('p1', 'Two')])
  let ahead = await answering(g, first.asked())
  await g.apply([post('p1', 'Three')])
  let next = readAhead(g, JSON.parse(JSON.stringify(ahead)) as Ahead).graph
  equal(titles(await next.read('.post', { visibility })), ['Two'])
  equal(titles(await next.get(['p1'])), ['Two'])
  equal(titles(await next.get(['p1'])), ['Two'])
  equal(titles(await next.get(['p1'])), ['Three'])
  // Asked only after the drop, so not kept.
  equal(titles(await next.read('.post')), ['Three'])
})

test("a handler's own reads are recorded apart from the graph's", async () => {
  let g = graph({ storage: ram(pooledBlog), vocab: pooledBlog })
  await g.apply([post('p1', 'One')])
  let first = readAhead(g)
  await first.graph.outside.read('.post', undefined, ['post'])
  await first.graph.outside.get(['p1'])
  let ahead = await answering(g, first.asked())
  await g.apply([post('p1', 'Two')])
  let next = readAhead(g, JSON.parse(JSON.stringify(ahead)) as Ahead).graph
  equal(titles(await next.get(['p1'])), ['Two'])
  equal(titles(await next.outside.get(['p1'])), ['One'])
  equal(titles(await next.outside.read('.post')), ['Two'])
  equal(titles(await next.outside.read('.post', undefined, ['post'])), ['One'])
  equal(titles(await next.outside.get(['p1'])), ['Two'])
})
