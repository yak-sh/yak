// Every model call's hold made before holds said when they expire is
// given the expiry and likely cost the hourly sweep releases by
// (model-spend.ts `expired`): an hour after it was made, at nothing, since
// nothing measured what the call it held for spent. Holds made before T-2199
// had no expiry, and an app's lent call's had none until T-7498
// (inference.ts `expiring`): CrayonBloom's photo-book checks, whose Store
// reset before the executor was handed them, left such holds counting against
// its month for good. A call the executor ran is settled from its receipt,
// which replaces the estimate. Only the directory holds model reservations.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'
import { CALL } from './meter.ts'

// When every lent call's hold says when it expires: after T-7498's release.
let BEFORE = '2026-12-13T00:00:00.000Z'

export let holdExpiryMove = (row: Bundle): Bundle[] => {
  let at = Date.parse(String((row.created as Comp | undefined)?.at))
  let hold = row.model_reservation as Comp | undefined
  if (!hold || !Number.isFinite(at)) return []
  return [{
    entity: { eid: row.entity.eid },
    $was: { model_reservation: { until: null } },
    model_reservation: {
      ...hold,
      likely: 0,
      until: new Date(at + CALL).toISOString(),
    },
  }]
}

export let holdExpiryRule: Rule = {
  mark: 'yak/store/hold-expiry/2',
  stores: [PLATFORM_STORE],
  core: ['model_reservation'],
  live: 'all',
  find:
    line`.model_reservation&!model_reservation.until&.created.at<${BEFORE}&*`,
  move: holdExpiryMove,
}
