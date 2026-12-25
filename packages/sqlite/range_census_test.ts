// A component's page within a range of an indexed property reads the range
// when it holds fewer rows than the component, sized by both its bounds.
import { col, eq, insert, select, table, val } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let comp = (properties = {}, index?: string[][]) => ({
  component: true,
  type: 'object',
  properties,
  ...index ? { index } : {},
})
let vocab = loadVocab({
  $defs: {
    entity: comp(),
    entry: comp(),
    usage: comp({ tokens: { type: 'number' } }),
    bookmark: comp(),
    created: comp({ at: { type: 'string', format: 'date-time' } }, [['at']]),
  },
})
// Where a count gives up and calls both sides many, at a hundredth of a
// store's own, so a few hundred rows stand past it.
let caps = { tallied: 40, compared: 320 }
let { driver, steps } = stepping()
let s = storage(driver, vocab)
s.install()
let at = (day: number, i: number) =>
  new Date(Date.UTC(2026, 0, day, 0, 0, i)).toISOString()
let rows = (n: number, kind: 'usage' | 'bookmark', day: number) =>
  Array.from({ length: n }, (_, i) => ({
    entity: { eid: `${kind}${day}-${i}` },
    [kind]: kind == 'usage' ? { tokens: 1 } : {},
    created: { at: at(day, i) },
  }))
// Each bound alone holds more rows than there are usages: every day before
// the 2nd, or every day from the 2nd on. Between them, the 2nd holds five.
seed(s, [
  ...rows(300, 'usage', 1),
  ...rows(300, 'bookmark', 1),
  ...rows(5, 'usage', 2),
  ...rows(400, 'bookmark', 3),
])

for (
  let q of [
    `.usage .created.at>=${at(2, 0)} .created.at<${at(3, 0)}`,
    `.usage .created.at<${at(3, 0)} .created.at>=${at(2, 0)}`,
  ]
) {
  let line = `${q} .order=entity.eid .limit=3`
  test(`${line} reads its day, not every usage`, async () => {
    await s.rows(line)
    let start = steps(), page = await s.rows(line)
    let read = steps() - start
    equal(page.map((r) => r.eid), ['usage2-0', 'usage2-1', 'usage2-2'])
    ok(read < 1_000, `${read} VM steps`)
  })
}

// When the date window contains more stamps than there are usages, the count
// should probe stamps by usage key. It need not read the entity for any key.
for (
  let [window, n, most] of [
    [` .created.at>=${at(2, 0)} .created.at<${at(3, 0)}`, 5, 500],
    [` .created.at>=${at(2, 0)} .created.at<${at(4, 0)}`, 5, 8_000],
    [` .created.at>=${at(4, 0)} .created.at<${at(5, 0)}`, 0, 500],
  ] as const
) {
  let q = `.usage${window} .count`
  test(`${q} counts through the cheaper component keys`, () => {
    s.rows(q)
    let start = steps()
    equal(s.rows(q), [{ value: '', n }])
    let read = steps() - start
    ok(read < most, `${read} VM steps`)
  })
}

test('range counts preserve boundary and visibility semantics', () => {
  let line = `.usage .created.at>=${at(2, 1)} .created.at<${at(2, 4)} .count`
  equal(s.rows(line), [{ value: '', n: 3 }])
  equal(s.rows(line, { visibility: { entity: '.entity.eid=usage2-2' } }), [
    { value: '', n: 1 },
  ])
  equal(
    s.rows(line, {
      visibility: { components: { usage: '.entity.eid=usage2-2' } },
    }),
    [{ value: '', n: 1 }],
  )
})

test('a range count still excludes a tombstoned owner', () => {
  // Leave a physical component row beside the grave to exercise the check
  // rather than relying on removal having cleared the owner’s components.
  let id = driver.query(select({
    cols: [col('id')],
    from: table('entity'),
    where: eq(col('eid'), val('usage1-0')),
  }))[0]?.id
  if (typeof id != 'number') throw new Error('missing usage owner')
  let line = `.usage .created.at>=${at(1, 0)} .created.at<${at(2, 0)} .count`
  driver.query(insert('tombstone', { entity: id, deleted_at: at(5, 0) }))
  equal(s.rows(line), [{ value: '', n: 299 }])
  equal(s.rows(line, { graves: true }), [{ value: '', n: 300 }])
})

// A store of `history` entries with no usage before the day `recent` usages
// were written.
let windowed = (history: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  let eid = (i: number) => `entry-${String(i).padStart(5, '0')}`
  let entries = Array.from({ length: history + 55 }, (_, i) => ({
    entity: { eid: eid(i) },
    entry: {},
    ...i < history ? {} : { usage: { tokens: 1 } },
    created: { at: at(i < history ? 1 : 2, 0) },
  }))
  seed(s, entries)
  let q = `.entry .usage .created.at>=${at(2, 0)} .created.at<${at(3, 0)}` +
    ` .order=entity.eid .after=${eid(history + 9)} .limit=50` +
    ' .fields=usage.tokens,created.at'
  let start = steps()
  let page = s.rows(q, { caps })
  equal(
    page.map((r) => r.eid),
    entries.slice(history + 10, history + 60).map((b) => b.entity.eid),
  )
  return steps() - start
}

// The Operator's usage page ran without a stored census. To pick a plan for
// 500 rows it counted the entire entry table, once for each alternative.
let short = windowed(300), long = windowed(3000)
test('an EID page in a usage window does not count the entry history', () => {
  ok(long < short * 1.3, `${short} then ${long} VM steps`)
})

// Past the cap on both sides, the smaller side drives: a month of the
// Operator's stamps (28,357) drove its page of 4,369 usages, and read 164,600
// rows for 500 (bug 29b996f5). Every required component is a road: named
// first, the entries (19,063) drove that page, and read 178,084 rows
// (bug 42f3c35a). Either order reads as the usages first does.
let crowd = (n: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  let eid = (i: number) => `entry-${String(i).padStart(5, '0')}`
  seed(s, [
    ...Array.from({ length: n }, (_, i) => ({
      entity: { eid: eid(i) },
      entry: {},
      ...i % (n / 100) == 0 ? { usage: { tokens: 1 } } : {},
      created: { at: at(2, i % 60) },
    })),
    ...Array.from({ length: n / 5 }, (_, i) => ({
      entity: { eid: `mark-${i}` },
      bookmark: {},
      created: { at: at(2, i % 60) },
    })),
  ])
  return (order: string) => {
    let q = `${order} .created.at>=${at(2, 0)} .created.at<${at(3, 0)}` +
      ` .order=entity.eid .after=${eid(n / 20)} .limit=5` +
      ' .fields=usage.tokens,created.at'
    s.rows(q, { caps })
    let start = steps()
    let page = s.rows(q, { caps })
    equal(
      page.map((r) => r.eid),
      [6, 7, 8, 9, 10].map((i) => eid(i * n / 100)),
    )
    return steps() - start
  }
}
let small = crowd(1000), large = crowd(4000)
for (let order of ['.entry .usage', '.usage .entry']) {
  test(`${order} in a crowded window drives the fewer usages`, () => {
    let a = small(order), b = large(order)
    ok(b < a * 1.3, `${a} then ${b} VM steps`)
  })
}
