// A window of one actor's or one session's creations is one seek of
// `created(by, at)` or `created(via, at)`, however much it made before: the
// box's busiest actor owns half a million rows, and a `by` index alone read
// every one to keep a day's worth; the platform's own session made 120,989
// rows, which a `via` index alone read to find 3 admin actions in an hour.
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import { col, compile, eq, indexName, select, table, val } from '@yaks/sql'
import { storage } from './mod.ts'
import { catalog } from './catalog.ts'
import { stepping } from './testing.ts'

let note = {
  $defs: { note: { component: true, type: 'object' } },
} as const
let vocab = loadVocab([archetypeDoc, provenanceDoc, note])
let prior = structuredClone(provenanceDoc)
for (let comp of ['created', 'updated']) {
  prior.$defs![comp].index = [['by', 'at'], ['via', 'at']]
}

let { driver, steps } = stepping()
let old = storage(driver, loadVocab([archetypeDoc, prior, note]))
old.install()
old.raise()
let made = (eid: string, at: string, actor: { by: string; via?: string }) => {
  let stamp = { ...actor, at }
  return { entity: { eid }, note: {}, created: stamp, updated: stamp }
}
let busy = { by: 'busy', via: 'busy' }
old.tx((tx) =>
  tx.patch([
    { entity: { eid: 'busy' } },
    { entity: { eid: 'system' } },
    ...Array.from({ length: 2000 }, (_, i) =>
      made(`old-${i}`, '2026-01-01T00:00:00Z', busy)),
    ...Array.from({ length: 2000 }, (_, i) =>
      made(`system-${i}`, '2026-11-20T12:00:00Z', { by: 'system' })),
    made('today', '2026-11-20T12:00:00Z', busy),
  ])
)
let s = storage(driver, vocab)
s.install()
s.rows('.note')
test('a provenance index upgrade writes only rows with a session reference', () => {
  for (let comp of ['created', 'updated']) {
    let cells = driver.query(select({
      from: table('dbstat'),
      cols: [col('ncell')],
      where: eq(col('name'), val(indexName(vocab, comp, ['via', 'at']))),
    }))
    equal(cells.reduce((n, row) => n + Number(row.ncell), 0), 2001)
  }
})

let compileFor = (q: string) =>
  compile(
    parse(q),
    vocab,
    { archetypes: catalog(driver) },
  )

let date = '.created.at>=2026-11-20 .created.at<2026-11-21'
for (
  let [name, q] of Object.entries({
    'an actor’s creation window': `.note .created.by=busy ${date}`,
    'a session’s creation window': `.note .created.via=busy ${date}`,
    'a list of sessions’ creation window': `.note .created.via=busy,"" ${date}`,
    'a session’s newest creation':
      '.note .created.via=busy .order=-created.at .limit=1',
  })
) {
  let window = compileFor(q)
  driver.query(window)
  test(`${name} seeks past unrelated creations`, () => {
    let before = steps()
    let rows = driver.query(window)
    let cost = steps() - before
    equal(rows.map((r) => r.eid), ['today'])
    ok(cost < 2000, `${cost} VM steps beside 4,000 unrelated creations`)
  })
}

test('a session window still respects which references the reader can see', () => {
  let query = `.note .created.via=busy,system ${date} .limit=1`
  let visible = (entity: string) => s.read(query, { visibility: { entity } })
  equal(visible('.note').map((row) => row.entity.eid), [])
  equal(visible('.note|.entity.eid=busy').map((row) => row.entity.eid), [
    'today',
  ])
})
