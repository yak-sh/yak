// Pending I/O belongs to the request awaiting it, even across nested tallies.
// A completed wait leaves the pending list and adds its time to `waited`, so a
// stalled request names both what it stands on and what used up its time;
// detached work runs outside this scope. A pending wait also says what it
// asked (`what`, such as a store and path), so a stall names where it stands.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Clock, system } from '@yaks/fp'
import { answerBy } from './fetch.ts'

export type Wait = { name: string; ms: number; what?: string }
type Scope = {
  time: Clock
  /** When the watched request answers, waiting or not, on `time`. */
  end: number
  pending: Map<object, { name: string; at: number; what?: string }>
  waited: Map<string, number>
  timing?: () => string
  /** The work the request asked for, by name (`doing`). */
  doing: Set<string>
}
let here = new AsyncLocalStorage<Scope>()

export let unwatched = <T>(run: () => T): T =>
  here.run(undefined as unknown as Scope, run)

export let waiting = async <T>(
  name: string,
  run: () => Promise<T>,
  what?: string,
): Promise<T> => {
  let scope = here.getStore(), key = {}, at = scope?.time.now() ?? 0
  scope?.pending.set(key, { name, at, what })
  try {
    return await run()
  } finally {
    if (scope?.pending.delete(key)) {
      let { waited, time } = scope
      waited.set(name, (waited.get(name) ?? 0) + time.now() - at)
    }
  }
}

/** What a scope stands on now and what it has finished, summed by name. */
let stands = ({ time, pending, waited }: Scope) => ({
  waits: [...pending.values()].map((w) => ({
    name: w.name,
    ms: time.now() - w.at,
    ...w.what ? { what: w.what } : {},
  })),
  waited: [...waited].map(([name, ms]) => ({ name, ms })),
})

/** Answer with the elapsed time, the pending waits and the completed ones,
 * summed by name, if the handler stalls. */
export let watching = (
  run: (signal: AbortSignal) => Promise<Response>,
  ms: number,
  expired: (
    elapsed: number,
    waits: Wait[],
    waited: Wait[],
    timing?: string,
    doing?: string,
  ) => Response,
  time: Clock = system,
): Promise<Response> => {
  let scope: Scope = {
    time,
    end: time.now() + ms,
    pending: new Map(),
    waited: new Map(),
    doing: new Set(),
  }
  return here.run(scope, () =>
    answerBy(run, ms, (elapsed) => {
      let { waits, waited } = stands(scope)
      return expired(
        elapsed,
        waits,
        waited,
        scope.timing?.(),
        [...scope.doing].join(', ') || undefined,
      )
    }, time))
}

/** Supply the response timing even when the request is still running. */
export let timeouts = (timing: () => string): void => {
  let scope = here.getStore()
  if (scope) scope.timing = timing
}

/** Name the work the request running now asked for, such as a tool, where its
 * address does not say. It is no wait: a stall is never filed by it. */
export let doing = (name: string): void => {
  here.getStore()?.doing.add(name)
}

/** The waits of the work running now, read when asked: for a handler that
 * learns later that it stalled, such as when its caller leaves. Nothing
 * outside a watched scope. */
export let standing = (): () => { waits: Wait[]; waited: Wait[] } => {
  let scope = here.getStore()
  return () => scope ? stands(scope) : { waits: [], waited: [] }
}

/** How long the work running now has before its request answers without it
 * (`watching`), so a wait that stands for the answer, such as a call that
 * outlasts its caller (@yaks/connector/outlasted-call), ends in time to be the answer. None
 * outside a watched scope. */
export let left = (): number | undefined => {
  let scope = here.getStore()
  return scope ? Math.max(0, scope.end - scope.time.now()) : undefined
}

/** Waits as a tag: JSON, or `none`. */
export let tagged = (waits: Wait[], none: string): string =>
  waits.length ? JSON.stringify(waits) : none
