// Alternatives that each seek the same range of one index read it once:
// fourteen title words of one kind of activity read that kind's rows from its
// index once instead of fourteen times (bug 55fb2ba4).
import '../sqlite/sqlitepath.ts'
import { equal, test } from '@yaks/testing'
import { mem } from '@yaks/sqlite/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import { type BindOpts, compile } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    activity: {
      component: true,
      properties: {
        kind: { type: 'string', index: true },
        title: { type: 'string' },
      },
    },
    blocked: { component: true, properties: {} },
  },
})

let N = 2_000
let driver = mem()
let store = storage(driver, vocab)
store.install()
let g = graph({ storage: store, vocab })
g.apply(
  Array.from({ length: N }, (_, i) => ({
    entity: { eid: `a${i}` },
    activity: { kind: i % 4 ? 'watched' : 'searched', title: `title ${i}` },
  })),
)
g.apply([{ entity: { eid: 'b' }, blocked: {} }])

let scopes: BindOpts[] = [{}, { visibility: { entity: '!blocked' } }]
let words = Array.from(
  { length: 14 },
  (_, i) => `.activity.title~=" ${i + 1}1"`,
)
  .join('|')

// Each alternative left to its own arm seeks the kind's range of the index
// again, and reads every row of it again: the plan seeks it once.
test('alternatives that seek one index range read it once', () => {
  for (let opts of scopes) {
    let q = `.activity.kind=watched&(${words})`
    let stmt = compile(parse(q), vocab, opts)
    let rows = driver.query(stmt) as { eid: string }[]
    let want = Array.from({ length: N }, (_, i) => i).filter((i) =>
      i % 4 &&
      Array.from({ length: 14 }, (_, w) => ` ${w + 1}1`).some((s) =>
        `title ${i}`.includes(s)
      )
    ).length
    equal(rows.length, want, q)
    let seeks = driver.query({ t: 'explain query plan', of: stmt })
      .filter((r) => /USING INDEX activity_kind/.test(String(r.detail)))
    equal(seeks.length, 1, `${q} ${JSON.stringify(opts)}`)
  }
})
