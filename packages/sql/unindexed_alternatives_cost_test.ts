// Alternatives that no index seeks each read the table their component is
// stored in: tested on one read of it, seventeen video ids of a collection
// read its 12,694 videos once instead of seventeen times (bug 174af31e).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import { type BindOpts, compile } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    video: {
      component: true,
      properties: { source: { type: 'string' }, vid: { type: 'string' } },
    },
    doc: { component: true, properties: { title: { type: 'string' } } },
    blocked: { component: true, properties: {} },
  },
})

let N = 2_000
let { driver, scanned } = stepping()
let store = storage(driver, vocab)
store.install()
let g = graph({ storage: store, vocab })
g.apply(
  Array.from({ length: N }, (_, i) => ({
    entity: { eid: `v${i}` },
    video: { source: 'yt', vid: `id${i}` },
    ...i % 2 ? { doc: { title: `t${i}` } } : {},
  })),
)
g.apply([{ entity: { eid: 'b' }, blocked: {} }])

// The query's answer and the rows it scanned, read as a store reads it
// under a visibility policy.
let read = (q: string, opts: BindOpts = {}) => {
  let before = scanned()
  let rows = driver.query(compile(parse(q), vocab, opts)) as { eid: string }[]
  return [rows.map((r) => r.eid), scanned() - before] as const
}
let scopes: BindOpts[] = [{}, { visibility: { entity: '!blocked' } }, {
  visibility: { entity: '!blocked', components: { video: '!blocked' } },
}]
let ids = (n: number, arm: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => arm(i)).join('|')

let vids = ids(17, (i) => `.video.vid=id${i}`)
let cases = [
  [`.video.source=yt&(${vids})`, 17],
  [`.video.source=yt&(${vids})&.order=-entity.eid&.limit=10`, 10],
  [`(${ids(5, (i) => `.video.vid=id${i}`)})`, 5],
  [`(${ids(25, (i) => `.video.source=yt&.video.vid=id${i}`)})`, 25],
  [
    `.video&(${
      ids(4, (i) => `.doc.title=t${2 * i + 1}|.video.vid=id${2 * i}`)
    })`,
    8,
  ],
] as const

test('alternatives no index seeks read their table once', () => {
  for (let opts of scopes) {
    for (let [q, want] of cases) {
      let [eids, rows] = read(q, opts)
      equal(eids.length, want, q)
      ok(rows < N * 2, `${q} ${JSON.stringify(opts)}: ${rows} rows scanned`)
    }
  }
})
