// A search of `process.command` for text few commands hold reads the few rows
// its substring index names, not every command newest first: on the box's 440k
// processes one such search had the disk read 440 MB in 15 s (bug 60286e26).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import { adopt, indexed, search } from '../fts/mod.ts'
import { processDoc } from './comp.ts'

let vocab = loadVocab([{
  $defs: {
    entity: { component: true, properties: {} },
    created: {
      component: true,
      properties: { at: { type: 'number', index: true } },
    },
  },
}, processDoc])

let searched = (n: number) => {
  let { driver, steps } = stepping()
  let db = { ...driver, file: true }
  let store = storage(db, vocab)
  store.install()
  graph({ storage: store, vocab }).apply(
    Array.from({ length: n }, (_, i) => ({
      entity: { eid: `p-${i}` },
      created: { at: i },
      process: { command: i ? `grep -n thing${i} file.ts` : 'yak deploys' },
    })),
  )
  let fields = indexed(vocab)
  adopt(db, fields)
  let q = parse('.process.command~="yak deploys" .order=-created.at .limit=3')
  let before = steps()
  let rows = db.query(compile(q, vocab, { extend: [search(fields, db)] }))
  return { eids: rows.map((r) => r.eid), cost: steps() - before }
}

test('a rare command is found without reading every command', () => {
  let small = searched(200), large = searched(1000)
  equal([small.eids, large.eids], [['p-0'], ['p-0']])
  ok(large.cost - small.cost < 800, `${small.cost} then ${large.cost} steps`)
})
