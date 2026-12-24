import { provenanceDoc } from '@yaks/provenance/vocab'
import { as, col, fn, type History, NOW, select, table } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { branch, moded, storage } from './mod.ts'
import { limited, stepping } from './testing.ts'

// A component that keeps no versions reads on a branch as a compound of the
// branch's rows and main's. Joined to a page, SQLite copied it whole and
// scanned the copy again for each row: a game's draft asking which of 71
// players a person made read 2,073,096 creation stamps for 14 (T-10441).
let vocab = loadVocab([pick(provenanceDoc, ['created']), {
  $defs: {
    person: { component: true, properties: {} },
    player: { component: true, properties: { name: { type: 'string' } } },
    item: {
      component: true,
      properties: { owner: { type: 'string', ref: 'entity' } },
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
let N = 2000
let at = (n: number) => `2026-12-24T00:00:0${n}.000Z`
main.tx((tx) =>
  tx.patch([
    { entity: { eid: 'ana' }, person: {} },
    { entity: { eid: 'bo' }, person: {} },
    ...Array.from({ length: N }, (_, i) => ({
      entity: { eid: `stamp${i}` },
      created: { by: 'ana', at: at(0) },
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      entity: { eid: `player${i}` },
      player: { name: `p${i}` },
      created: { by: i % 2 ? 'ana' : 'bo', at: at(i) },
    })),
    { entity: { eid: 'unstamped' }, player: { name: 'none' } },
    ...Array.from({ length: 3 }, (_, i) => ({
      entity: { eid: `item${i}` },
      item: { owner: 'player1' },
      created: { by: 'ana', at: at(i) },
    })),
  ])
)
let side = moded(driver, vocab, { history }, branch(driver, history))
// The branch restamps one player, unstamps another and makes a third.
side.tx((tx) =>
  tx.patch([
    { entity: { eid: 'player0' }, created: { by: 'ana', at: at(9) } },
    { entity: { eid: 'player3' }, created: null },
    {
      entity: { eid: 'drafted' },
      player: { name: 'new' },
      created: { by: 'ana', at: at(8) },
    },
  ])
)

for (
  let [q, want] of [
    [
      '.player&.created.by=ana&.order=-created.at',
      ['player0', 'drafted', 'player5', 'player1'],
    ],
    ['.player ?created .order=-created.at .limit=3', [
      'player0',
      'drafted',
      'player5',
    ]],
    ['.item.owner=player1 ?created .order=-created.at', [
      'item2',
      'item1',
      'item0',
    ]],
    ['.player .fields=entity.eid,created.at .order=-created.at .limit=2', [
      'player0',
      'drafted',
    ]],
    ['.entity.eid=player0,player1&.created.by=ana&.order=-created.at', [
      'player0',
      'player1',
    ]],
  ] as const
) {
  test(`on a branch, ${q} reads only its own rows' creation stamps`, () => {
    let before = scanned()
    let rows = side.read(q)
    let cost = scanned() - before
    equal(rows.map((b) => b.entity.eid), [...want])
    ok(cost < N, `${cost} rows scanned for ${want.length}`)
  })
}

// The read as the game's draft made it: screened by who may see each row.
test('on a branch, a screened page tested on its creator reads no other creation stamp', () => {
  let before = scanned()
  let rows = side.read('.player&.created.by=ana', {
    visibility: { entity: '!person|.person' },
  })
  let cost = scanned() - before
  equal(rows.map((b) => b.entity.eid).sort(), [
    'drafted',
    'player0',
    'player1',
    'player5',
  ])
  ok(cost < N, `${cost} rows scanned for 4`)
})

test('a row without the joined component stays in a branch page', () =>
  equal(
    side.read('.player ?created').map((b) => b.entity.eid).sort(),
    [
      'drafted',
      'player0',
      'player1',
      'player2',
      'player3',
      'player4',
      'player5',
      'unstamped',
    ],
  ))
