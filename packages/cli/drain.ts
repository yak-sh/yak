// A host leaving the effects pool reports which runs are keeping it open.
// A supervised worker also sets a deadline for handing back those claims.

import type { Effects, Run } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'

/** How often a drain says what it is still waiting on (ms). */
export let EVERY = 30_000

// A duration as a person reads it.
let took = (ms: number) => {
  let s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60}s`
}

/**
 * What a drain says while runs are going: each run's handler, its target by
 * `name`, and how long it has run.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { waiting } from './drain.ts'
 *
 * let runs = [{ eid: 'r', handler: 'session_run', target: 's', since: 0 }]
 * assertEquals(
 *   waiting(runs, () => 'S-7', 95_000),
 *   'winding down — waiting on session_run S-7 (1m35s)',
 * )
 * ```
 */
export let waiting = (
  runs: Run[],
  name: (eid: string) => string,
  now: number,
): string =>
  'winding down — waiting on ' +
  runs.map((r) => `${r.handler} ${name(r.target)} (${took(now - r.since)})`)
    .join(', ')

/** Leave the pool and wait for what was started, telling `say` what is still
 * running while it goes. */
export let drain = async (
  fx: Pick<Effects, 'stop' | 'running'>,
  say: (line: string) => void,
  every = EVERY,
): Promise<void> => {
  let stopped = fx.stop()
  // Reporting must not query the graph: a busy or blocked read must neither
  // hide the last blockers nor keep an otherwise finished drain open. Full
  // targets and run ids remain resolvable after this process has been killed.
  let tell = () => {
    let runs = fx.running()
    say(
      runs.length
        ? waiting(runs, (eid) => eid, Date.now()) +
          ` [runs: ${runs.map((r) => r.eid).join(', ')}]`
        : 'winding down — waiting on effects pool pass (no handlers running)',
    )
  }
  let timer = setInterval(tell, every)
  try {
    await stopped
  } finally {
    clearInterval(timer)
  }
}

/** How long a supervised worker's session steps may go on once it starts
 * leaving (ms). Its replacement is already up and taking new work, so the wait
 * holds nothing back. A step cut off is asked again from its start, and at
 * high effort one often thinks for minutes. The unit's `TimeoutStopSec`
 * (./yak-unit-worker.conf) is longer than this and {@link bound}'s minute
 * together. */
export let GRACE = 300_000

// How long the rest of a worker may take to finish after its steps' grace (ms).
let CLOSING = 50_000

/** The longest a supervised worker takes to exit once it starts leaving (ms):
 * {@link bound} ends it then. Whoever waits for one to be gone waits longer
 * than this (./restart.ts). */
export let LEAVING = GRACE + CLOSING

// The worker's whole shutdown budget is the steps' grace and CLOSING for
// the rest to finish. Reserve its last five seconds to write the handoff.
// Systemd's stop hook reports a forced exit with the diagnostic below.
export let bound = (
  fx: Pick<Effects, 'handoff' | 'running'>,
  stopping: AbortSignal,
  exit: () => void,
  say: (line: string, error?: unknown) => void,
  clock: Clock = system,
  grace = GRACE,
): () => void => {
  let last = grace + CLOSING, giving = last - 5_000
  let deadline = () => {}, handoff = () => {}
  let closed = false
  let force = () => {
    if (closed) return
    closed = true
    deadline()
    exit()
  }
  let give = async (due: number) => {
    let active = fx.running()
    say(`yak work shutdown did not drain within ${took(giving)}`)
    if (active.length) {
      say(
        waiting(active, (eid) => eid, clock.now()) +
          ` [runs: ${active.map((r) => r.eid).join(', ')}]`,
      )
    }
    try {
      await fx.handoff(due)
    } catch (error) {
      say('yak work could not hand off its claims', error)
    } finally {
      force()
    }
  }
  let limit = () => {
    let due = clock.now() + last
    deadline = clock.after(last, force)
    handoff = clock.after(giving, () => void give(due))
  }
  stopping.addEventListener('abort', limit, { once: true })
  if (stopping.aborted) limit()
  return () => {
    closed = true
    stopping.removeEventListener('abort', limit)
    deadline()
    handoff()
  }
}

/** How long a web whose requests have all ended waits to write its own
 * closing records (ms). With a server's grace before it, this stays inside the
 * web unit's 30 second stop timeout. */
export let PARTING = 5_000

/** Bound a web's close once it owes no caller anything. What is left to write
 * is about the process itself (its `serve` call's result, its exit), and each
 * write waits a minute or more for a writer holding the graph's lock, past the
 * unit's stop timeout. `exit` leaves them unwritten: whoever next buries this
 * process writes the same ending (host.ts `bury`). `served` starts the wait
 * and `closed` ends it. */
export let parting = (
  exit: () => void,
  clock: Clock = system,
  ms = PARTING,
): { served: () => void; closed: () => void } => {
  let cancel: (() => void) | undefined
  let closed = false
  return {
    served: () => {
      if (!closed) cancel ??= clock.after(ms, exit)
    },
    closed: () => {
      closed = true
      cancel?.()
    },
  }
}
