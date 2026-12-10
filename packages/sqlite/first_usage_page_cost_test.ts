import { render } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { mem, seed } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true },
    entry: { component: true, properties: { seq: { type: 'number' } } },
    usage: { component: true, properties: { tokens: { type: 'number' } } },
    created: {
      component: true,
      properties: { at: { type: 'string', format: 'date-time' } },
      index: [['at']],
    },
  },
})
let at = (day: number, i: number) =>
  new Date(Date.UTC(2026, 0, day, 0, 0, i)).toISOString()

// A Builder keeps populations lazily. The first page of usage must not
// count the entry history just to choose how to read a narrow date window.
test('the first projected usage page reads its window, not the entry history', () => {
  let driver = mem()
  let store = storage(driver, vocab, { counts: 'lazy' })
  store.install()
  let entries = (n: number, day: number) =>
    Array.from({ length: n }, (_, i) => ({
      entity: { eid: `entry${day}-${String(i).padStart(5, '0')}` },
      entry: { seq: i },
      created: { at: at(day, i) },
      ...day == 2 && i < 550 ? { usage: { tokens: i + 1 } } : {},
    }))
  seed(store, [...entries(5_000, 1), ...entries(560, 2), ...entries(5, 3)])
  let q = `.entry .usage .created.at>=${at(2, 0)} .created.at<${at(3, 0)}` +
    ' .order=entity.eid .limit=500 .fields=entry.seq,usage.tokens,created.at'
  let statements: string[] = []
  let query = driver.query.bind(driver)
  driver.query = (s) => {
    statements.push(render(s).sql)
    return query(s)
  }
  let page = store.rows(q, { stable: true })
  equal(
    page,
    entries(500, 2).map((b) => ({
      eid: b.entity.eid,
      'entry.seq': b.entry.seq,
      'usage.tokens': b.usage!.tokens,
      'created.at': b.created.at,
    })),
  )
  // SQLite's COUNT(*) opcode barely registers in VM steps, but a Durable
  // Object bills it a row per entry. Check the actual plan for that count.
  ok(statements.some((sql) => sql.includes('"__page"')))
  ok(!statements.some((sql) => /count\(\*\) from "entry"/.test(sql)))
})
