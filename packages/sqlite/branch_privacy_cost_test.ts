import { as, col, fn, type History, NOW, select, table } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { branch, moded, storage } from './mod.ts'
import { limited, stepping } from './testing.ts'

// A person's read is screened by each entity's privacy, `!_privacy|…`, which
// keeps no versions and so on a branch reads as a compound of the branch's
// rows and main's. Left-joined, SQLite copies it whole: a ledger's page of
// two records on a branch read 128,282 rows (bug 7ea335f8). Held to
// workerd's expression depth, as a Durable Object's store is.

let vocab = loadVocab([{
  $defs: {
    record: { component: true, properties: { title: { type: 'string' } } },
    person: { component: true, properties: {} },
    invoice: { component: true, properties: {} },
    shipment: { component: true, properties: {} },
    _privacy: {
      component: true,
      journal: false,
      properties: {
        person: { type: 'string', ref: 'entity' },
        shut: { type: 'boolean' },
        floor: { type: 'string' },
      },
    },
  },
}])
let history: History = {
  clock: {
    t: 'insert',
    into: 'clock',
    cols: ['at'],
    rows: [[NOW]],
    returning: [col('id')],
  },
  tip: select({ cols: [as(fn('max', col('id')), 'id')], from: table('clock') }),
}
let { driver, scanned } = stepping(limited({ exprDepth: 100 }))
driver.query({
  t: 'create table',
  name: 'clock',
  cols: [{ name: 'id', type: 'integer', pk: true }, {
    name: 'at',
    type: 'text',
  }],
})
let main = storage(driver, vocab, { history })
main.install()
let N = 2000, A = 5, SEEN = A + 1
main.tx((tx) =>
  tx.patch([
    { entity: { eid: 'owner' }, person: {} },
    ...Array.from({ length: N }, (_, i) => ({
      entity: { eid: `kept${i}` },
      _privacy: { person: 'owner' },
    })),
    ...Array.from({ length: A }, (_, i) => ({
      entity: { eid: `record${i}` },
      record: { title: `t${i}` },
      _privacy: { floor: 'member' },
    })),
    { entity: { eid: 'bare' }, record: { title: 'bare' } },
    { entity: { eid: 'invoice' }, invoice: {}, _privacy: { floor: 'member' } },
    {
      entity: { eid: 'shipment' },
      shipment: {},
      _privacy: { floor: 'member' },
    },
    {
      entity: { eid: 'shut' },
      record: { title: 'shut' },
      _privacy: { shut: true },
    },
  ])
)
let side = moded(driver, vocab, { history }, branch(driver, history))

let entity = '!_privacy|((!_privacy.person|._privacy.person=owner)&' +
  '!_privacy.shut&(!_privacy.floor|._privacy.floor=member))'

test("a privacy screen on a branch reads no other entity's privacy", () => {
  for (
    let [q, want] of [
      ['.record', SEEN],
      ['.record&!person', SEEN],
      ['.record&!person .limit=1', 1],
    ] as const
  ) {
    let before = scanned()
    let rows = side.read(q, { visibility: { entity } })
    let cost = scanned() - before
    equal(rows.length, want, q)
    ok(cost < N, `${q}: ${cost} rows scanned for ${want}`)
  }
})

// Privacy readiness is an unordered probe for any entity still missing its
// privacy. Each arm has its own small input, even on a branch with no gaps.
test('privacy readiness on a branch reads the holders of each alternative', () => {
  let read = () =>
    side.read(
      '(.invoice&!_privacy)|(.shipment&!_privacy) .limit=1 .fields=entity.eid',
      { unordered: true },
      ['entity'],
    )
  let before = scanned()
  equal(read(), [])
  ok(scanned() - before < N, `${scanned() - before} rows scanned`)
  side.tx((tx) => tx.patch([{ entity: { eid: 'shipment' }, _privacy: null }]))
  equal(read().map((b) => b.entity.eid), ['shipment'])
})
