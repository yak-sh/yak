// What a run's row says, as data: whether it may start, what a failed attempt
// leaves behind, and the event its handler is told. No graph and no clock, so
// the pool (./pool.ts) and the door workers claim through (./door.ts) judge a
// run alike.
import type { Actor, Bundle, Comp, Eid } from '@yaks/graph'
import { status } from '@yaks/graph/errors'
import { CallError } from '@yaks/tools/errors'
import { asked, type Failure } from './perform.ts'
import type { Event, Kind } from './trace.ts'

export let stamp = (ms: number): string => new Date(ms).toISOString()

/** What a thrown value says, as a row can keep it. */
export let said = (err: unknown): string =>
  err instanceof Error ? err.message : String(err)

// What is reported when a run gives up. A reporter drops a refusal and counts a
// service's silence as a warning (@yaks/tracker/report `refused`), since some
// caller hears the answer, and adds nothing to one already counted where it
// failed. Nobody hears a run's, so one that ends it is reported as the plain
// failure it is, caused by what was thrown.
export let final = (err: unknown): unknown => {
  let { status: own, counted } = Object(err) as Record<string, unknown>
  let answer = err instanceof CallError || status(err) != 500 ||
    counted === true ||
    typeof own == 'number' && own >= 400 && own < 500
  if (!answer) return err
  let e = new Error(said(err), { cause: err })
  if (err instanceof Error && err.stack) e.stack = err.stack
  return e
}

/** What a run given up on held, as tags for its report. Settling clears the
 * claim, and an effect's writes aren't journaled, so nothing else keeps it.
 * `version` is the code of the worker that gave up on it. */
export let claimTags = (
  row: Comp,
  version?: string,
): Record<string, string> => ({
  effect_target: String(row.target),
  effect_attempts: String(row.attempts ?? 0),
  effect_owner: String(row.lease_owner ?? 'none'),
  effect_expiry: String(row.lease_expiry ?? 'none'),
  effect_next: String(row.next ?? 'none'),
  effect_version: String(row.version ?? 'none'),
  worker_version: version ?? 'none',
})

/** The claim's fields, let go. */
export let FREED = {
  lease_owner: null,
  lease_token: null,
  lease_expiry: null,
  resource: null,
}

/** What becomes of a ready run: it starts as this attempt, is left failed, or
 * waits out the attempt its process died in. */
export type Verdict =
  | { attempts: number }
  | { failed: string }
  | { error: string; next: string }

/** Whether a run nobody holds was started and cut off: claimed, and with no
 * `next`, which every attempt that reported leaves. When it was cut off is not
 * kept, so how long it has waited since is unknown. */
/// interrupted({ attempts: 1 }) -> true
/// interrupted({ attempts: 1, next: '2026-01-01T00:00:05Z' }) -> false
/// interrupted({}) -> false
export let interrupted = (row: Comp): boolean =>
  Number(row.attempts ?? 0) > 0 && !row.next

/** Judge a run nobody holds. An interrupted one did not report, so how far it
 * got is unknown. Started under other code, a deploy cut it off and it goes
 * again as the same attempt. Under this code it crashed, which spends the
 * attempt and, where the host names its version, waits the backoff: taken
 * again at once, a burst of restarts during one long run spends every attempt
 * in seconds (bug b18f146c: eight in forty). */
export let judged = (row: Comp, o: {
  limit: number
  safe: boolean
  version?: string
  now: number
  wait: (attempts: number) => number
}): Verdict => {
  let attempts = Number(row.attempts ?? 0)
  let halted = interrupted(row)
  let cut = halted && !!o.version && row.version != o.version
  if (halted && !o.safe) {
    return { failed: `interrupted, and ${row.handler} is not idempotent` }
  }
  let died = `its process ended under it in attempt ${attempts}`
  // A deploy's cut spent no attempt, however many deploys it met. The last
  // attempt may have been reported as one of several, or not at all, where
  // the limit has dropped since: giving up is said here.
  if (!cut && attempts >= o.limit) {
    return {
      failed: halted
        ? died
        : String(row.error ?? `spent its ${attempts} attempts`),
    }
  }
  if (halted && !cut && o.version) {
    return { error: died, next: stamp(o.now + o.wait(attempts)) }
  }
  return { attempts: cut ? attempts : attempts + 1 }
}

/** An attempt that failed: tried again after its wait, or failed once nothing
 * will. One whose hint says `defer` gives its attempt back. */
export let missed = (o: {
  tries: number
  limit: number
  error: string
  hint?: Failure
  now: number
  wait: (attempts: number) => number
}): { last: boolean; attempts: number; patch: Comp } => {
  let { tries, hint } = o
  let waits = hint?.defer === true
  let last = !waits && tries >= o.limit
  let attempts = waits ? Math.max(0, tries - 1) : tries
  let due = waits ? asked(hint) : Math.max(o.wait(attempts), asked(hint))
  return {
    last,
    attempts,
    patch: {
      state: last ? 'failed' : 'pending',
      error: o.error,
      next: last ? null : stamp(o.now + due),
      waiting: null,
    },
  }
}

/** The event a run's handler is told, rebuilt from its row and its target as
 * it stands now. */
export let eventOf = (run: Eid, row: Comp, target?: Bundle): Event => {
  let kind = String(row.kind) as Kind
  let name = String(row.comp ?? '')
  let entity = target?.entity ?? { eid: String(row.target) }
  let before = row.before as Comp | undefined
  return {
    at: String(row.at),
    run,
    invocation: row.invocation as Event['invocation'],
    kind,
    entity,
    name,
    touched: row.touched as string[] | undefined,
    ...row.actor ? { actor: row.actor as Actor } : {},
    ...(kind != 'removed'
      ? { comp: target?.[name] as Comp }
      : before
      ? { before: { ...before, entity } }
      : {}),
  }
}
