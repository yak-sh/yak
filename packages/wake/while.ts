// A wake that repeats only while something holds. `wake.while` is an ordered
// list of `{match, every}`: a query over the whole graph, and the cadence it
// asks for while that query finds anything. The first that finds anything
// sets the cadence; when none does, the wake's own `every` does, and a wake
// without one sleeps — `at` cleared, nothing owed, no timer anywhere.
//
// Two moments decide it, and each is a function over a graph:
//
//   a firing   `tick` asks `cadence` which one the next instant is counted
//              in, so a world somebody is in keeps coming back, and one
//              nobody is in fires its last and sleeps
//   a write    `rouse` arms a wake whose condition a write made hold, when
//              that brings it sooner than the instant it holds — a player
//              arriving is a write, so arriving is what wakes the world
//
// Neither reads a clock it was not given. A host that composes ./graph.ts
// has `rouse` called once each write commits (./rousing.ts); it calls `tick`
// itself, when its own clock goes off.

import { after, over } from '@yaks/fp'
import type { Bundle, Hook, ReadTx } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { and, limit, line, parse, type Query } from '@yaks/query'
import { WAKE, type Wake } from './comp.ts'
import { wakeOf } from './due.ts'
import { recur } from './every.ts'
import type { Driver } from './tick.ts'

let iso = (t: number): string => new Date(t).toISOString()
type Holds = (match: string) => Promise<boolean>

// A condition asks only whether anything matches, so it is read one row deep.
let probe = (match: string): Query => {
  let q = parse(match)
  return and(...q.clauses.filter((c) => c.kind != 'limit'), limit(1))
}

// A scheduler pass asks each distinct condition once before it writes a wake.
// Failed reads stay uncached so each affected wake can report its own refusal.
export let matches = (graph: Pick<Driver, 'read'>, now: number): Holds => {
  let found = new Map<string, boolean>()
  return async (match: string): Promise<boolean> => {
    let yes = found.get(match)
    if (yes != null) return yes
    yes = (await graph.read(probe(match), { now })).length > 0
    found.set(match, yes)
    return yes
  }
}

/**
 * The cadence a wake's conditions ask for at `now`: the `every` of the first
 * `while` entry whose query finds anything, or `null` when none does.
 *
 * ```ts
 * import { cadence } from '@yaks/wake'
 *
 * // await cadence(graph, { while: [{ match: '.player', every: '5m' }] }, now)
 * ```
 */
export let cadence = async (
  graph: Pick<Driver, 'read'>,
  wake: Wake,
  now: number,
  holds: Holds = matches(graph, now),
): Promise<string | null> => {
  for (let { match, every } of wake.while ?? []) {
    if (await holds(match)) return every
  }
  return null
}

/** What a pass of {@link rouse} did: the wakes it armed, and the ones it
 * could not, each with why. */
export type Roused = {
  /** the applied wake bundles */
  roused: Bundle[]
  /** the wakes whose conditions could not be read or whose write was refused */
  refused: { wake: Bundle; error: unknown }[]
}

/**
 * Arm each wake whose conditions now hold at the first instant its cadence
 * owes, when that is sooner than the instant it holds: a sleeping wake is
 * woken, and one on a slow cadence is brought forward when a faster
 * condition starts to hold. A wake whose `at` moved while this ran keeps the
 * other writer's instant.
 *
 * ```ts
 * import { rouse } from '@yaks/wake'
 *
 * // after a write commits: await rouse(graph, Date.now())
 * ```
 */
export let rouse = async (
  graph: Driver,
  now: number = Date.now(),
  catalog?: Bundle[],
): Promise<Roused> => {
  let result: Roused = { roused: [], refused: [] }
  let holds = matches(graph, now)
  let ready: (
    | { wake: Bundle; at: number }
    | { wake: Bundle; error: unknown }
  )[] = []
  for (
    let wake of catalog ?? await graph.read(line`.${WAKE}.while`, { now })
  ) {
    let w = wakeOf(wake) ?? {}
    try {
      let every = await cadence(graph, w, now, holds)
      let at = every == null ? null : recur(every, now, now)
      if (at == null || (w.at && Date.parse(w.at) <= at)) continue
      ready.push({ wake, at })
    } catch (error) {
      ready.push({ wake, error })
    }
  }
  for (let choice of ready) {
    let { wake } = choice
    if ('error' in choice) {
      if (!(choice.error instanceof Stale)) {
        result.refused.push({ wake, error: choice.error })
      }
      continue
    }
    let w = wakeOf(wake) ?? {}
    try {
      let applied = await graph.apply([{
        entity: wake.entity,
        [WAKE]: { at: iso(choice.at) },
        $was: { [WAKE]: { at: token(w.at) } },
      }], { now: iso(now), trusted: true })
      result.roused.push(
        ...applied.filter((b) => b.entity.eid == wake.entity.eid),
      )
    } catch (error) {
      // Another writer moved `at` first; its instant stands.
      if (!(error instanceof Stale)) result.refused.push({ wake, error })
    }
  }
  return result
}

// One `while` entry, refused unless it is a query this graph can answer and a
// cadence `every` can read.
let entry = (tx: ReadTx, e: unknown, i: number): unknown => {
  let { match, every } = (e ?? {}) as { match?: unknown; every?: unknown }
  if (typeof match != 'string' || typeof every != 'string') {
    throw new TypeError(
      `wake.while[${i}] is {match, every}: a query and a cadence`,
    )
  }
  if (recur(every, 0, 0) == null) {
    throw new TypeError(`wake.while[${i}].every: no cadence in "${every}"`)
  }
  return tx.read(probe(match))
}

/**
 * The `precondition` hook: each `while` a write gives is read once, so a
 * condition that does not parse, or names a word this graph does not speak,
 * is refused with the reader's own reason when it is written, not at every
 * firing after.
 */
export let conditions: Hook = (bundles, tx) =>
  after(
    over(
      bundles.flatMap((b) =>
        (wakeOf(b)?.while ?? []).map((e, i) => [e, i] as const)
      ),
      ([e, i]) => entry(tx, e, i),
    ),
    () => bundles,
  )
