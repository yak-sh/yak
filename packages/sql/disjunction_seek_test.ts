// A ranked word beside a disjunction of substring tests can seek the owners the
// disjunction keeps. The planner sought only a single test, so the screen of
// `(.note.text~=a|.note.text~=b)` named no owners, and a ranked word beside it
// probed the disjunction for every row the word held (bug af51b685).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import {
  col,
  type Extension,
  from,
  op,
  screen,
  select,
  table,
  val,
} from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    note: { component: true, properties: { text: { type: 'string' } } },
  },
})

// A substring index that finds the notes holding a needle, and says so is few.
let grams: Extension = {
  name: 'grams',
  compile: {},
  contains: (comp, prop, needle) =>
    comp == 'note' && prop == 'text'
      ? {
        owners: select({
          cols: [col('entity')],
          from: table('note'),
          where: op('like', col('text'), val(`%${needle}%`)),
        }),
        few: true,
      }
      : null,
}

let { driver } = stepping()
let store = storage(driver, vocab)
store.install()
let bundles: Bundle[] = [
  { entity: { eid: 'wyrm' }, note: { text: 'a wyrmling by the hoard' } },
  { entity: { eid: 'bas' }, note: { text: 'a basilisk in the well' } },
  { entity: { eid: 'plain' }, note: { text: 'nothing of note' } },
]
graph({ storage: store, vocab }).apply(bundles)

let ids = new Map(
  driver
    .query(select({ cols: [col('eid'), col('id')], from: table('entity') }))
    .map((r) => [String(r.eid), Number(r.id)] as const),
)

test('a disjunction of few substring tests names the owners a ranking seeks', () => {
  let s = screen(
    parse('(.note.text~=wyrmling|.note.text~=basilisk)'),
    vocab,
    { extend: [grams] },
  )
  ok(s?.seek, 'the disjunction names no owners for a ranking to seek')
  let owners = driver.query(
    select({ cols: [col('id')], from: from(s!.seek!()) }),
  )
  equal(
    owners.map((r) => Number(r.id)).sort((a, b) => a - b),
    [ids.get('bas')!, ids.get('wyrm')!].sort((a, b) => a - b),
  )
})
