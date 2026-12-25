// What a step outside an Operator's store may read and write of its marks.
import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { equal, ok, test } from '@yaks/testing'
import { marksDoor, marksOver } from './operator-marks-door.ts'
import { OWNERS } from './operator-owner.ts'
import { SPACED } from './operator-root.ts'
import { SUMMARIES } from './operator-summary-move.ts'

let mine = 'mcp listing ["ada","s","mail"]'
let theirs = 'mcp listing ["ben","s","mail"]'
let rows = new Map([
  [OWNERS, 'done'],
  [SUMMARIES, 'e7'],
  ['operator context tools c1', 'kept'],
  [mine, 'hers'],
  [theirs, 'his'],
  ['operator:numbered', 'done'],
])
let marks = {
  get: (k: string) => rows.get(k),
  set: (k: string, v: string) => void rows.set(k, v),
  del: (k: string) => void rows.delete(k),
  under: (p: string) => [...rows].filter(([k]) => k.startsWith(p)),
}
// A line of Ada's conversation.
let g = {
  get: ([eid]: string[]) =>
    Promise.resolve([
      eid == 'line1' ? { entity: { eid }, entry: { session: 'c1' } } : {
        entity: { eid },
        works_for: { person: 'ada' },
        operator_session: { person: 'ada', space: 'sp' },
      },
    ]),
  read: () => Promise.resolve([]),
} as unknown as Graph
let store = { g, marks }
let go = async (path: string, init?: RequestInit) => {
  try {
    return await marksDoor(store, new Request(`http://store${path}`, init))
  } catch (e) {
    let { name, message } = e as Error
    return Response.json({ error: name, message }, { status: 400 })
  }
}
let work: Promise<unknown>[] = []
let over = (await marksOver(go, {
  space: 'sp',
  about: 'line1',
  keep: (w) => void work.push(w),
}))!
let thrown = (run: () => unknown) => {
  try {
    run()
  } catch (e) {
    return e
  }
}

test('a step has its marks in hand, and one it did not fetch throws', () => {
  equal(
    [OWNERS, SUMMARIES, SPACED, 'operator context tools c1', mine].map(
      over.get,
    ),
    ['done', 'e7', 'sp', 'kept', 'hers'],
  )
  equal(over.get(theirs), undefined)
  ok(
    /was not fetched/.test(String(thrown(() => over.get('operator:numbered')))),
  )
})

test('a step writes back what it keeps, and no mark of the store', async () => {
  over.set(mine, 'newer')
  await Promise.all(work)
  equal([over.get(mine), rows.get(mine)], ['newer', 'newer'])
  ok(thrown(() => over.set(OWNERS, 'x')) instanceof Refused)
  let forced = await go('/marks', {
    method: 'POST',
    body: JSON.stringify({ set: [OWNERS, 'x'] }),
  })
  equal([forced.status, rows.get(OWNERS)], [400, 'done'])
})
