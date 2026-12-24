// Which standing trash marks are given a date, and when that date is.
import { equal, test } from '@yaks/testing'
import { due, GRACE } from '@yaks/platform/trash-expiry'
import { trashDateMove } from './trash-date-move.ts'

let now = Date.parse('2026-12-25T00:00:00Z')
let row = (kind: string, at: string, updated: Record<string, unknown>) => ({
  entity: { eid: 'x' },
  [kind]: {},
  trashed: { at, by: 'p' },
  updated,
})
let until = (r: ReturnType<typeof row>) =>
  (trashDateMove(r, now)[0]?.trashed as { until?: string } | undefined)?.until
let noon = '2026-11-01T12:00:00.000Z', swept = '2026-12-03T04:30:00.000Z'
let later = '2026-12-10T00:00:00.000Z'

test('a thing long in the trash gets its 30 days from the move', () => {
  let goes = until(row('app', noon, { at: noon }))!
  equal(Date.parse(goes), now + GRACE)
  equal(due({ until: goes }, now + GRACE - 1), false)
})

test('a space is dated only where a session trashed it', () => {
  equal(!!until(row('space', noon, { at: noon, via: 's' })), true)
  equal(!!until(row('space', noon, { at: later, via: 's' })), true)
  equal(!!until(row('space', swept, { at: swept, via: 's' })), true)
  equal(until(row('space', swept, { at: swept })), undefined)
  equal(until(row('space', noon, { at: later })), undefined)
  equal(until(row('space', swept, { at: later, via: 's' })), undefined)
})

test('a mark that has its date keeps it', () => {
  let dated = row('app', noon, { at: noon })
  equal(
    trashDateMove(
      { ...dated, trashed: { ...dated.trashed, until: later } },
      now,
    ),
    [],
  )
})
