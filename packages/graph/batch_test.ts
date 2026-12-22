// A batch over a graph: one answer per bundle, and the same answers where the
// join is made at the door because no one store holds every bundle.

import { assertEquals, assertRejects } from '@std/assert'
import { batch } from '@yaks/query'
import { ram } from '@yaks/ram'
import { test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { answers, type Bundle, graph } from './mod.ts'

let ref = { type: 'string', ref: 'entity' } as const
let text = { type: 'string' } as const
let vocab = loadVocab({
  $defs: {
    app: { component: true, properties: { slug: text } },
    deploy: { component: true, properties: { app: ref, by: ref, tag: text } },
    person: { component: true, properties: { name: text } },
  },
})
let rows: Bundle[] = [
  { entity: { eid: 'ada' }, person: { name: 'Ada' } },
  { entity: { eid: 'bo' }, person: { name: 'Bo' } },
  { entity: { eid: 'a1' }, app: { slug: 'one' } },
  { entity: { eid: 'a2' }, app: { slug: 'two' } },
  { entity: { eid: 'd1' }, deploy: { app: 'a1', by: 'ada', tag: 'one' } },
  { entity: { eid: 'd2' }, deploy: { app: 'a1', by: 'ada', tag: 'x' } },
  { entity: { eid: 'd3' }, deploy: { app: 'gone', by: 'bo', tag: 'two' } },
]
let opened = async (apart: boolean) => {
  let storage = ram(vocab)
  await storage.tx((tx) => tx.patch(rows))
  let reads: string[] = []
  let g = graph({ storage: Object.assign(storage, { apart }), vocab })
  let read = g.read
  g.read = ((q, o) => {
    reads.push(JSON.stringify(q))
    return read(q, o)
  }) as typeof read
  return { g, reads }
}
let said = (all: Awaited<ReturnType<typeof answers>>) =>
  all.map((one) =>
    Array.isArray(one) ? one.map((b) => b.entity.eid).sort() : one
  )

let CASES: [string, unknown[]][] = [
  ['$a .app; .deploy.app=$a', [['a1'], ['d1', 'd2']]],
  ['$a .app; .deploy.app=$a .deploy.by=$p; $p .person', [
    ['a1'],
    ['d1', 'd2'],
    ['ada'],
  ]],
  ['.deploy.by=$p; $p', [['d1', 'd2', 'd3'], ['ada', 'bo']]],
  ['.app.slug=$s; .deploy.tag=$s', [['a1', 'a2'], ['d1', 'd3']]],
  ['$a .app; .deploy.app=$a .count; .person', [
    ['a1'],
    { count: 2 },
    ['ada', 'bo'],
  ]],
  ['$a .app.slug=none; .deploy.app=$a .count', [[], { count: 0 }]],
  ['.app; .person', [['a1', 'a2'], ['ada', 'bo']]],
]

for (let apart of [false, true]) {
  test(`a batch answers each bundle${apart ? ', joined at the door' : ''}`, async () => {
    let { g } = await opened(apart)
    for (let [line, expected] of CASES) {
      assertEquals(said(await answers(g, batch(line))), expected, line)
    }
  })
}

test('a bundle carries its own components, not those it is joined to', async () => {
  let { g, reads } = await opened(false)
  let [apps] = await answers(g, batch('$a .app; .deploy.app=$a')) as Bundle[][]
  assertEquals(apps.map((b) => Object.keys(b).sort()), [['app', 'entity']])
  assertEquals(reads.length, 2)
})

test('a join at the door refuses a path through a reference', async () => {
  let { g } = await opened(true)
  await assertRejects(
    () => answers(g, batch('.deploy.by.person.name=$n; .person.name=$n')),
    Error,
    'a bundle of its own',
  )
})
