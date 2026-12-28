// A batch about a few entities costs what those few hold, however much history
// the store keeps beside them. A few forked sessions' asks and texts were read
// out of every ask and text of the graph: 47 s of a read lane for 36 rows (bug
// c2e729e7).
import { answers, type Bundle, graph } from '@yaks/graph'
import { batch } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let text = { type: 'string' } as const
let ref = { type: 'string', ref: 'entity', index: true } as const
let vocab = loadVocab({
  $defs: {
    entity: { component: true },
    session: { component: true, properties: { name: text } },
    fork: { component: true, properties: { from: ref } },
    created: {
      component: true,
      properties: { at: { type: 'string', format: 'date-time', index: true } },
    },
    entry: {
      component: true,
      properties: { session: ref, seq: { type: 'number' } },
      unique: [['session', 'seq']],
    },
    ask: { component: true, properties: { to: text } },
    content: { component: true, properties: { body: text } },
  },
})

let EACH = 40
let session = (i: number, at: string, fork: boolean): Bundle[] => [
  {
    entity: { eid: `s${i}` },
    session: { name: 'x' },
    created: { at },
    ...fork ? { fork: { from: 's0' } } : {},
  },
  ...Array.from({ length: EACH }, (_, k) => ({
    entity: { eid: `e${i}-${k}` },
    created: { at },
    entry: { session: `s${i}`, seq: k },
    ...k % 2 ? { ask: { to: 'm' } } : { content: { body: 'b' } },
  })),
]

// Three recent forks after `others` old sessions, the first four of them forks:
// only history the batch never asks for grows.
let store = (others: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  seed(
    s,
    Array.from(
      { length: others + 3 },
      (_, i) =>
        i < others
          ? session(i, '2026-11-01T00:00:00.000Z', i < 4)
          : session(i, '2026-12-28T06:00:00.000Z', true),
    ).flat(),
  )
  let run = (line: string) =>
    batch(line).map((query) => {
      let before = steps()
      let eids = s.rows(query).map((r) => String(r.eid))
      return { eids, steps: steps() - before }
    })
  return { run, recent: [0, 1, 2].map((i) => `s${others + i}`) }
}

let few = store(100), many = store(800)
let FORKS = '$s .session .fork .created.at>2026-12-28T05:50:00Z .limit=10'

for (
  let [name, asks, texts, rows] of [
    ['whole', '', '', [3, 60, 60]],
    ['a page', ' .limit=10', ' .limit=20', [3, 10, 20]],
    [
      'an ordered page',
      ' .order=created.at .limit=10',
      ' .order=created.at .limit=20',
      [3, 10, 20],
    ],
  ] as const
) {
  test(`a batch about a few entities reads none of the others: ${name}`, () => {
    let line =
      `${FORKS}; .entry.session=$s .ask${asks}; .entry.session=$s .content${texts}`
    let small = few.run(line), large = many.run(line)
    for (let [i, at] of large.entries()) {
      equal(at.eids.length, rows[i])
      equal(new Set(at.eids).size, rows[i])
      let owners = new Set(at.eids.map((e) => e.replace(/^e(\d+)-.*/, 's$1')))
      ok([...owners].every((s) => many.recent.includes(s)), `${[...owners]}`)
      ok(
        at.steps < small[i].steps * 2,
        `bundle ${i + 1}: ${small[i].steps} to ${at.steps} steps`,
      )
    }
  })
}

test('a crowded bundle no longer finds an entity whose only row of it is gone', async () => {
  let s = storage(stepping().driver, vocab)
  s.install()
  seed(
    s,
    Array.from(
      { length: 80 },
      (_, i) => session(i, '2026-11-01T00:00:00.000Z', false),
    ).flat(),
  )
  let g = graph({ storage: s, vocab })
  let forks = ['f0', 'f1', 'f2']
  await g.apply(forks.flatMap((f): Bundle[] => [
    { entity: { eid: f }, session: { name: 'x' }, fork: { from: 's0' } },
    { entity: { eid: `${f}-ask` }, entry: { session: f }, ask: { to: 'm' } },
    {
      entity: { eid: `${f}-text` },
      entry: { session: f },
      content: { body: 'b' },
    },
  ]))
  let line =
    '$s .session .fork; .entry.session=$s .ask; .entry.session=$s .content'
  let found = async () =>
    (await answers(g, batch(line)) as Bundle[][])
      .map((a) => a.map((b) => b.entity.eid).sort())
  let of = (...fs: string[]) => [
    fs,
    fs.map((f) => `${f}-ask`),
    fs.map((f) => `${f}-text`),
  ]
  equal(await found(), of('f0', 'f1', 'f2'))
  await g.apply([{ entity: { eid: 'f0-ask' }, $delete: true }])
  equal(await found(), of('f1', 'f2'))
  await g.apply([{ entity: { eid: 'f1-ask' }, ask: null }])
  equal(await found(), of('f2'))
})
