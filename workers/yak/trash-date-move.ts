// What a person had already put in the trash when it began to empty again is
// given its 30 days from this move, however long it has been there (M-679).
// The sweep never trashes an app, so every app's mark was asked for. It does
// trash spaces, signing as one of their members but naming no session, so a
// space is dated only where its stamp shows a session made the mark. Any other
// space stays undated, and an undated mark never expires.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { goes } from '@yaks/platform/trash-expiry'
import type { Rule } from './mover.ts'

// The hour the daily sweep trashed in (./trash.ts `DAILY`). A mark from it is
// a person's only where its own write is still the row's last.
let SWEPT = /T04:[2-5]\d:/

/** Whether a standing trash mark was made by somebody rather than the sweep. */
export let asked = (row: Bundle): boolean => {
  if (row.app || row.phone_line) return true
  let at = String((row.trashed as Comp | undefined)?.at ?? '')
  let updated = row.updated as Comp | undefined
  if (!row.space || !updated?.via) return false
  return updated.at == at || !SWEPT.test(at)
}

export let trashDateMove = (row: Bundle, now = Date.now()): Bundle[] => {
  let trashed = row.trashed as Comp | undefined
  if (!trashed?.at || trashed.until || !asked(row)) return []
  return [{
    entity: { eid: row.entity.eid },
    $was: { trashed: { at: token(trashed.at), until: null } },
    trashed: { until: goes(now) },
  }]
}

export let trashDateRule: Rule = {
  mark: 'yak/store/trash-date/1',
  stores: 'directory',
  core: ['trashed'],
  live: 'all',
  find: line`.trashed.at&!trashed.until&(.app|.space|.phone_line)&*`,
  move: (row) => trashDateMove(row),
}
