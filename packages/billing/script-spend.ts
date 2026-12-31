// A fresh script reserves its maximum CPU cost in the same ledger as an
// app preview or a model call. The Dynamic Worker's tail settles the receipt,
// so a script's open hold, until its `until`, is the script running: a space
// runs as many at once as its plan's `RUNS`. A run whose result returned moves
// `until` to that moment, since its tail may settle it seconds later.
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
import {
  type Ledger,
  onHold,
  reserved,
  settled,
  stopped,
} from './model-spend.ts'
import { planName } from './standing.ts'
import type { Bundle } from '@yaks/graph'
import type { Tier } from '@yaks/platform/plans'
import { refuse } from '@yaks/tools/arguments'

export type ScriptBill = Bill & {
  space: Space
  person: string
  /** what the run is, in words for its person (`code_mode in recipes`) */
  label?: string
  /** the run it is one part of: an app's test files count as one script */
  run?: string
}

/** How many scripts a space on each plan runs at once. Every Operator
 * conversation and member of the space shares them. */
export let RUNS: Record<Tier, number> = { free: 4, plus: 8, pro: 16 }

type Running = { person?: string; label?: string; run?: string; at?: string }

// One line for each run. Another member's names no app: the person refused may
// not be able to open it.
let runSaid = ({ person, label, at }: Running, asking: string, now: Date) => {
  let what = person == asking ? label ?? 'a script' : "another member's script"
  if (!at) return `- ${what}`
  let seconds = Math.max(
    0,
    Math.round((now.getTime() - Date.parse(at)) / 1000),
  )
  return `- ${what}, running for ${seconds} s (since ${at})`
}

export let tooManyRuns = (
  { slug, tier }: Pick<Space, 'slug' | 'tier'>,
  runs: Running[],
  person: string,
  now: Date,
): string =>
  `${slug} is already running ${runs.length} scripts. On ${planName(tier)}, ` +
  `a space runs ${RUNS[tier ?? 'free']} at once:\n` +
  runs.map((run) => runSaid(run, person, now)).join('\n') +
  '\nFinished runs are not counted. Wait for one of these to finish, ' +
  'or do more in each script.'

// The runs still going, oldest first, each once however many calls it holds
// for. Two reservations made at the same moment may both see room for one, as
// sandboxes count who is awake (sandbox.ts `awake`): the limit is for
// fairness, not a guard.
let running = async (ledger: Ledger, space: Space, now: Date) => {
  let rows = await ledger.query(
    line`.model_reservation.space=${space.eid}&.model_reservation.source=scripts&.model_reservation.until>${now.toISOString()}&?created`,
  )
  let runs = new Map<string, Running>()
  let startedAt = (row: Bundle) =>
    (row.created as { at?: string } | undefined)?.at
  for (
    let row of rows.toSorted((a, b) =>
      (startedAt(a) ?? '').localeCompare(startedAt(b) ?? '')
    )
  ) {
    let hold = row.model_reservation as Running
    let key = hold.run ?? row.entity.eid
    if (!runs.has(key)) runs.set(key, { ...hold, at: startedAt(row) })
  }
  return runs
}

export let reserveScript = async (
  ledger: Ledger,
  bill: ScriptBill,
  clock: () => number = Date.now,
): Promise<ScriptHold> => {
  let now = new Date(clock())
  let dollars = scriptDollars(HOSTED_LIMITS.cpuMs)
  let likely = scriptDollars(0)
  let runs = await running(ledger, bill.space, now)
  if (
    runs.size >= RUNS[bill.space.tier ?? 'free'] &&
    !(bill.run && runs.has(bill.run))
  ) {
    throw refuse(
      'limit',
      tooManyRuns(bill.space, [...runs.values()], bill.person, now),
    )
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
        label: bill.label,
        run: bill.run,
        until: new Date(now.getTime() + 5 * 60_000),
      },
    )
    return {
      release: hold.release,
      estimate: () => hold.estimate(likely),
      stopped: () => stopped(ledger, bill.call, dollars, new Date(clock())),
    }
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
