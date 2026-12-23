import { type Bundle, graph, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  movesUpdates,
  notification,
  updatesOf,
} from '@yaks/platform/operator-updates'
import { SHOWN } from '@yaks/dashboard/update-rows'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal, test } from '@yaks/testing'
import { operatorVocab as vocab } from './operator-store.ts'

let person = mint(), other = mint(), space = mint(), agent = mint()
let at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString()
let notice = (words: string, n: number, to = person): Bundle => ({
  ...notification({ to, subject: 'Archive test', words }),
  created: { at: at(n), by: agent },
})
let mark = (row: Bundle, n?: number, actor = person): Bundle => ({
  entity: { eid: mint() },
  subscription: { actor, target: row.entity.eid },
  archived: n == null ? {} : { at: at(n) },
})
let old = notice('Oldest card', 1)
let lateMark = mark(old, 299)
let archived = Array.from(
  { length: 125 },
  (_, i) => notice(`Card ${i}`, 20 + i),
)
let visible = Array.from(
  { length: 150 },
  (_, i) => notice(`Inbox ${i}`, 1000 + i),
)
let reopened = notice('New activity after archive', 300)
let broadcast = { ...notice('Legacy broadcast', 151, space), archived: {} }
let undated = notice('Undated mark', 152)
let others = notice('Other reader’s archive', 153, space)
let ask = {
  entity: { eid: mint() },
  decision: { question: 'Older question', choices: [] },
  filed: { assignee: person, project: space },
  created: { at: at(2), by: agent },
}
let request = { eid: mint() }
let report = {
  entity: { eid: derivedEid('operator-told|' + request.eid) },
  notification: { to: person },
  doc: { body: 'Internal report' },
  created: { at: at(155), by: agent },
}
let driver = open(':memory:')
let db = storage(driver, vocab)
await db.install()
await db.tx((tx) =>
  tx.patch([
    ...visible,
    notice('This card is oldest', 1200),
    ...archived.flatMap((row, i) => [row, mark(row, 21 + i)]),
    old,
    lateMark,
    reopened,
    mark(reopened, 298),
    broadcast,
    undated,
    mark(undated),
    others,
    mark(others, 154, other),
    ask,
    mark(ask, 3),
    report,
    mark(report, 156),
    {
      entity: request,
      operator_request: { channel: 'wake' },
      created: { at: at(154), by: agent },
    },
  ])
)

test('Archived ranks eligible updates and reads only thread roots near its page', async () => {
  let g = graph({ vocab, storage: db })
  let roots = new Set<string>()
  let get = g.get.bind(g)
  g.get = (eids, comps, opts) => {
    if (!comps) { for (let eid of eids) roots.add(eid) }
    return get(eids, comps, opts)
  }
  try {
    let result = await updatesOf({ g, vocab }, person, space, SHOWN, {
      archived: true,
    })
    equal(result.waiting, 0)
    equal(result.updates.map((u) => [u.words, u.dismissed]), [
      ['Older question', true],
      ['Undated mark', true],
      ['Legacy broadcast', true],
      ...archived.slice(-(SHOWN - 3)).reverse().map((row) => [
        (row.doc as { body: string }).body,
        true,
      ]),
    ])
    equal(roots.has(archived[60].entity.eid), false)
    equal(visible.some((row) => roots.has(row.entity.eid)), false)
    let history = await updatesOf({ g, vocab }, person, space, Infinity, {
      q: '"Oldest card"',
    })
    equal(history.updates.map((u) => [u.words, u.dismissed]), [
      ['Oldest card', true],
    ])
    let found = await updatesOf({ g, vocab }, person, space, 3, {
      q: 'Oldest card',
    })
    equal(found.updates.map((u) => u.words), [
      'Oldest card',
      'This card is oldest',
      'Card 124',
    ])
  } finally {
    g.get = get
  }
})

test('an old run report stays out of Updates, its request looked for once', async () => {
  let g = graph({ vocab, storage: db })
  let read = g.read.bind(g), asked = 0
  g.read = ((q, opts) => {
    if (JSON.stringify(q).includes('operator_request')) asked++
    return read(q, opts)
  }) as typeof g.read
  let words = async () =>
    (await updatesOf({ g, vocab }, person, space, Infinity, {
      q: 'Internal report',
    })).updates.map((u) => u.words)
  equal((await words()).includes('Internal report'), false)
  equal(asked, 1)
  equal((await words()).includes('Internal report'), false)
  equal(asked, 1)
})

test('a commit moves Updates only where it touches what they are drawn from', async () => {
  let g = graph({ vocab, storage: db })
  let task = mint(), other = mint(), shown = mint(), chat = mint()
  await db.tx((tx) =>
    tx.patch([
      { entity: { eid: task }, task: {}, doc: { title: 'Told of' } },
      { entity: { eid: other }, task: {}, doc: { title: 'Told to nobody' } },
      { entity: { eid: shown }, doc: { title: 'A choice' } },
      { entity: { eid: chat }, session: {} },
      {
        ...notice('It is done', 1300),
        notification: { to: person, about: task },
      },
      {
        entity: { eid: mint() },
        edge: { from: ask.entity.eid, to: shown },
        shows: { choice: 'Yes' },
      },
    ])
  )
  let moves = (...bundles: Bundle[]) => movesUpdates({ g }, bundles)
  let at = (eid: string, comps: Record<string, unknown>) => ({
    entity: { eid },
    ...comps,
  })
  // A turn's own writes: its lines, a helper, a topic, a request.
  equal(
    await moves(
      at(mint(), { entry: { session: chat, seq: 1 }, content: { body: 'Hi' } }),
      at(mint(), {
        session: {},
        spawned: { parent: chat },
        doc: { title: 'x' },
      }),
      at(mint(), { topic: {}, doc: { title: 'Notebooks' } }),
      at(mint(), { edge: { from: chat, to: other }, contains: {} }),
      at(mint(), { operator_request: { space, person } }),
      at(other, { completed: {} }),
    ),
    false,
  )
  for (
    let b of [
      notice('News', 1301),
      mark(visible[0], 1302),
      at(ask.entity.eid, { decided: { by: person, choice: 'Yes' } }),
      at(ask.entity.eid, { filed: { assignee: other } }),
      at(task, { doc: { title: 'Renamed' } }),
      at(shown, { doc: { title: 'Another choice' } }),
      at(mint(), {
        comment: { target: ask.entity.eid },
        doc: { body: 'Why?' },
      }),
      at(chat, { stop: {} }),
      at(mint(), { $delete: true }),
      at(mint(), { tombstone: {} }),
    ]
  ) equal([Object.keys(b), await moves(b)], [Object.keys(b), true])
})
