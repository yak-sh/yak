// A fresh script reserves its maximum CPU cost in the same ledger as an
// app preview or a model call. The Dynamic Worker's tail settles the receipt,
// so a script's open hold is the script running: a space runs at most `RUNS`.
// A run a restart cut off ends its hold as an estimate, which a tail that
// still arrives replaces with what the run cost.
// A script that launches a browser holds its most browser time too, and is
// charged the time its run took, as app_preview is (preview.ts `rendering`).
import { HOSTED_LIMITS } from '@yaks/code-mode'
import { ModelError } from '@yaks/model'
import { line } from '@yaks/query'
import { browserDollars, scriptDollars } from './meter.ts'
import type { Space } from '@yaks/platform/directory-types'
import type {
  ScriptBill as Bill,
  ScriptHold,
  ScriptTrace,
} from '@yaks/code-mode/worker-loader'
import { type Ledger, onHold, reserved, settled } from './model-spend.ts'
import { refuse } from '@yaks/tools/arguments'

export type ScriptBill = Bill & { space: Space; person: string }

/** How many scripts one space runs at once. */
export let RUNS: number = 4

export let tooManyRuns = (slug: string): string =>
  `${slug} already runs ${RUNS} scripts at once; wait for one to finish, ` +
  'or do more in each script.'

// Two reservations made at the same moment may both see three running, as
// sandboxes count who is awake (sandbox.ts `awake`): the limit is for
// fairness, not a guard.
let running = async (ledger: Ledger, space: Space, now: Date) =>
  (await ledger.query(
    line`.model_reservation.space=${space.eid}&.model_reservation.source=scripts&.model_reservation.until>${now.toISOString()}&.limit=${RUNS}`,
  )).length

export let reserveScript = async (
  ledger: Ledger,
  bill: ScriptBill,
  clock: () => number = Date.now,
): Promise<ScriptHold> => {
  let now = new Date(clock())
  let dollars = scriptDollars(HOSTED_LIMITS.cpuMs)
  let likely = scriptDollars(0)
  if (await running(ledger, bill.space, now) >= RUNS) {
    throw refuse('limit', tooManyRuns(bill.space.slug))
  }
  try {
    let hold = await reserved(
      ledger,
      bill.space,
      () => ({ dollars }),
      bill.call,
      {
        source: 'scripts',
        person: bill.person,
        now,
        likely,
        until: new Date(now.getTime() + 5 * 60_000),
      },
    )
    return { release: hold.release, estimate: () => hold.estimate(likely) }
  } catch (error) {
    if (
      error instanceof ModelError && ['limit', 'submitted'].includes(error.code)
    ) {
      throw refuse(error.code, error.message)
    }
    throw error
  }
}

export let settleScript = async (
  ledger: Ledger,
  call: string,
  events: ScriptTrace[],
): Promise<void> => {
  if (!events.length) return
  let cpuMs = events.reduce((ms, event) => ms + event.cpuTime, 0)
  if (!await settled(ledger, call, scriptDollars(cpuMs))) {
    throw new Error(
      'A Dynamic Worker trace arrived without a script reservation',
    )
  }
}

/** `work`, a run whose script may launch a browser, charged to the space for
 * the time it took: no browser outlives its run (@yaks/code-mode `source`). */
export let browseScript = <T>(
  ledger: Ledger,
  bill: ScriptBill,
  work: () => Promise<T>,
  now: () => number = Date.now,
): Promise<T> => {
  return onHold(
    ledger,
    bill.space,
    browserDollars(HOSTED_LIMITS.wallMs),
    'models',
    async (spent) => {
      let began = now()
      try {
        return await work()
      } finally {
        spent(browserDollars(now() - began))
      }
    },
    { source: 'browser', person: bill.person },
  ).catch((error) => {
    throw error instanceof ModelError && error.code == 'limit'
      ? refuse('limit', error.message)
      : error
  })
}
