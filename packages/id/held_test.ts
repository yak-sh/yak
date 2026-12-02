import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, type Graph, graph, type Taken } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { idKeywords } from './keywords.ts'
import { idDoc } from './vocab.ts'
import { called, held } from './held.ts'

let doc: VocabDoc = {
  $defs: {
    entity: { component: true, type: 'object', wire: false, properties: {} },
    project: { component: true, type: 'object', kind: true, prefix: 'P' },
    task: { component: true, type: 'object', kind: true, prefix: 'T' },
  },
}
let vocab = loadVocab([doc, idDoc], [idKeywords])

/** A graph's reader that keeps each query it is asked, counts too. */
let asking = (g: Graph) => {
  let asked: string[] = []
  let ask =
    <R>(f: (q: Taken) => R) => (q: string) => (asked.push(q), f(q as Taken))
  return { asked, read: ask((q) => g.read(q)), rows: ask((q) => g.rows(q)) }
}

test('a store holds its small series and draws each by its id', async () => {
  let g = graph({ storage: ram(vocab, { number: true }), vocab })
  let made = (comp: string, ...eids: string[]) =>
    g.apply(eids.map((eid) => ({ entity: { eid }, [comp]: {} })) as Bundle[])
  made('project', 'p1')
  made('task', 't1', 't2', 't3')
  let t = 0
  let tx = asking(g)
  let ids = held(vocab, tx, { small: 3, fresh: 10, now: () => t })
  // Three tasks are not fewer than three: that series is too big to hold,
  // and is counted, never read.
  let known = await ids()
  assertEquals(['p1', 't1', 'gone'].map(known), ['P-1', undefined, undefined])
  assertEquals(tx.asked.filter((q) => q.startsWith('.task')), ['.task&.count'])
  // What is held is read again once it is older than `fresh`.
  made('project', 'p2')
  assertEquals((await ids())('p2'), undefined)
  t = 10
  assertEquals((await ids())('p2'), 'P-2')
})

// An id is drawn from the kind an entity wears first in kind order: of its
// series' components, or a kind before them with no prefix of its own. What
// comes after its series (here a note's body) is never read.
test('a held entity is drawn by the first series it is numbered in, and nothing but its number is read', async () => {
  let doc: VocabDoc = {
    $defs: {
      entity: { component: true, type: 'object', wire: false, properties: {} },
      app: { component: true, type: 'object', kind: true },
      project: { component: true, type: 'object', kind: true, prefix: 'P' },
      task: { component: true, type: 'object', kind: true, prefix: 'T' },
      zine: {
        component: true,
        type: 'object',
        kind: true,
        properties: { body: { type: 'string' } },
      },
    },
  }
  let vocab = loadVocab([doc, idDoc], [idKeywords])
  let g = graph({ storage: ram(vocab, { number: true }), vocab })
  await g.apply([
    { entity: { eid: 'a' }, app: {}, project: {} },
    { entity: { eid: 'pt' }, project: {}, task: {}, zine: { body: 'long' } },
    { entity: { eid: 't' }, task: {}, zine: { body: 'long' } },
  ] as Bundle[])
  let tx = asking(g)
  let ids = await held(vocab, tx)()
  // an app declares no letter, so the project it also is numbers it
  assertEquals(['a', 'pt', 't'].map(ids), ['P-1', 'P-2', 'T-1'])
  let reads = tx.asked.filter((q) => !q.endsWith('&.count'))
  assertEquals(reads.every((q) => q.includes('.fields=entity.')), true)
})

// A task a comment names is outside every small series; the door asks for it,
// and it is read by its number and letter alone.
test('an eid outside the small series is read when a door names it', async () => {
  let g = graph({ storage: ram(vocab, { number: true }), vocab })
  await g.apply([
    { entity: { eid: 'p1' }, project: {} },
    ...['t1', 't2', 't3'].map((eid) => ({ entity: { eid }, task: {} })),
  ] as Bundle[])
  let tx = asking(g)
  let ids = held(vocab, tx, { small: 3 })
  let known = await ids(['t2', 'p1', 'gone'])
  assertEquals(['t2', 'p1', 'gone', 't1'].map(known), [
    'T-2',
    'P-1',
    undefined,
    undefined,
  ])
  assertEquals(
    tx.asked.at(-1),
    '.entity.eid=t2,gone&.fields=entity.num,entity.prefix',
  )
  assertEquals(await called(g, []), new Map())
})

test('a numbered entity from before stored prefixes is read by its series', async () => {
  let legacy = { entity: { eid: 'legacy', num: 7 } }
  let modern = { entity: { eid: 'modern', num: 8, prefix: 'P' } }
  let read = ((q: string) => {
    if (q.startsWith('.entity.eid=')) return [legacy, modern]
    if (q.startsWith('.project&.entity.eid=legacy&')) return [legacy]
    throw Error(q)
  }) as import('@yaks/graph').Graph['read']
  let known = await called({ read }, ['legacy', 'modern'], vocab)
  assertEquals([...known], [['modern', 'P-8'], ['legacy', 'P-7']])
})
