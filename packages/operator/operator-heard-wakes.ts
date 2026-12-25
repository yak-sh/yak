// Whether a store's wakes set before a steered turn's kept their mark were
// judged (yaks.app's heard-wake-move.ts). Until they are, the store fires none,
// so none a stranger set runs unasked.
import type { Meta } from '@yaks/sqlite'

/** Where a store says so: `done` once they were. A store made new is born
 * done. */
export let HEARD_WAKES = 'operator:heard-wakes'

/** Whether a store's wakes were judged: always for a store kept nowhere. */
export let wakesJudged = (marks?: Pick<Meta, 'get'>): boolean =>
  !marks || marks.get(HEARD_WAKES) == 'done'
