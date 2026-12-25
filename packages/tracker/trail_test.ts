// A page's trail joins the occurrence its server filed, whichever arrives first.
import { equal, test } from '@yaks/testing'
import { capture, trail } from './report.ts'
import { ingest } from './intake.ts'
import { fixture } from './fixture_test.ts'
import { comp } from './model.ts'

let at = '2026-12-14T00:00:00Z'
let crumb = (message: string) => ({ at, category: 'press', message })
let filed = () => capture(Error('sign-in could not start'), { sink: () => {} })
let kept = async (order: 'occurrence' | 'trail') => {
  let g = fixture(), rows = filed(), eid = rows[0].entity.eid
  let trailed = trail(eid, [crumb('Connect in #gmail-mailbox')])
  for (let each of order == 'occurrence' ? [rows, trailed] : [trailed, rows]) {
    await ingest(g, each)
  }
  await ingest(g, trail(eid, [crumb('a second trail')]))
  let [row] = await g.get([eid])
  return [comp(row, 'exception').value, comp(row, 'breadcrumbs').items]
}

test('a trail joins its occurrence, in either order, and the first one stays', async () => {
  let joined = ['sign-in could not start', [crumb('Connect in #gmail-mailbox')]]
  equal(await kept('occurrence'), joined)
  equal(await kept('trail'), joined)
})

test('each Worker a failure crossed joins its trail once, beside the page’s', async () => {
  let g = fixture(), rows = filed(), eid = rows[0].entity.eid
  let hop = (message: string, at: string) => ({
    at,
    category: 'worker',
    message,
  })
  let outer = hop('yak gateway fetch', '2026-12-14T00:00:02Z')
  let inner = hop('yak-query fetch', '2026-12-14T00:00:01Z')
  for (
    let each of [
      trail(eid, [outer]),
      rows,
      trail(eid, [inner]),
      trail(eid, [crumb('Save')]),
      trail(eid, [outer]),
    ]
  ) await ingest(g, each)
  let [row] = await g.get([eid])
  equal(comp(row, 'exception').value, 'sign-in could not start')
  equal(comp(row, 'breadcrumbs').items, [crumb('Save'), inner, outer])
})

test("a trail never replaces an occurrence's own", async () => {
  let g = fixture()
  let rows = capture(Error('x is undefined'), {
    sink: () => {},
    breadcrumbs: [crumb('Save')],
  })
  await ingest(g, rows)
  await ingest(g, trail(rows[0].entity.eid, [crumb('Delete')]))
  let [row] = await g.get([rows[0].entity.eid])
  equal(comp(row, 'breadcrumbs').items, [crumb('Save')])
})
