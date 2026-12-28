/** What each part of a persona holds up, read from ablation rounds' rows and
 * never stored: a variant that leaves out a group of parts is compared with
 * the whole persona on each behavior its cases check (`checks` edges, a case
 * that checks none standing for itself), by the same non-inferiority test a
 * round's verdict uses (./verdict.ts).
 *
 * - A part is `idle` for a behavior when some variant without it did no
 *   worse there: the rest of the persona holds the behavior up without it.
 * - It `bears` a behavior when every variant without it that told did worse
 *   there; `within` is the smallest such group, 1 when it was left out alone.
 * - Otherwise it is `untold`: no variant without it gave a call yet, or no
 *   case measures the behavior though the part `shapes` it (./map.ts). A
 *   behavior the whole persona passed none of is measured by nothing.
 *
 * A bisection (`split`) leaves out halves, keeps halves that told no worse,
 * halves again those that did worse, and runs again those it could not
 * tell, until each part that bears is left out alone. Idle is said of each
 * part on its own: two idle parts can hold a behavior up between them, so
 * dropping every idle part is trialed as one more variant (`idle`) before
 * anyone adopts it. A part idle on every behavior the cases measured still
 * holds up what it shapes and they don't, so it is idle only once each
 * behavior it shapes was told.
 *
 * With the bar reversed it finds the parts that hurt, where the model does
 * better with no persona than with the whole: it halves again each group
 * the persona did better without, until each such part is left out alone.
 * @module
 */
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { and, eq, list, present } from '@yaks/query'
import { gather } from './round.ts'
import { arms, barOf, type Call, call, newcombe } from './verdict.ts'

/** One variant's call on one behavior: the parts it left out, its passes on
 * the behavior's cases, and the whole persona's on the same cases. */
export type Told = {
  variant: Eid
  behavior: Eid
  parts: Eid[]
  passes: [[number, number], [number, number]]
  call: Call
  /** it passed more often than the whole persona, by the 95% interval: what
   * it left out hurts the behavior */
  better: boolean
}

export type Holds = 'bears' | 'idle' | 'untold'

/** What one part holds up of one behavior, and the variant that says so. */
export type Bearing = {
  part: Eid
  behavior: Eid
  holds: Holds
  /** with `bears`: how many parts the smallest variant that did worse left
   * out with it, itself included */
  within?: number
  /** the variant that says so; none where no case measures the behavior */
  variant?: Eid
}

/** Each variant's call on each behavior its attempts reached. */
export let told = (o: {
  /** the rows of the rounds: their `writing` attempts */
  all: Bundle[]
  /** the variant that is the whole persona */
  against: Eid
  /** each variant's left-out parts, by variant eid */
  drops: Map<Eid, Eid[]>
  /** each case's behaviors, by case eid */
  checks: Map<Eid, Eid[]>
  drop: number
}): Told[] => {
  let by = arms(o.all)
  let base = by.get(o.against)
  if (!base) return []
  let of = (kase: Eid) =>
    o.checks.get(kase)?.length ? o.checks.get(kase)! : [kase]
  let sum = (cases: Map<Eid, [number, number]>, behavior: Eid) =>
    [...cases].filter(([kase]) => of(kase).includes(behavior))
      .reduce<[number, number]>(([k, n], [, [a, b]]) => [k + a, n + b], [0, 0])
  let behaviors = [...new Set([...base.cases.keys()].flatMap(of))]
  return [...o.drops].flatMap(([variant, parts]) => {
    let arm = by.get(variant)
    // A variant that only replaced text left no part out to tell of.
    if (!arm || !parts.length) return []
    return behaviors.flatMap((behavior) => {
      let mine = sum(arm.cases, behavior), whole = sum(base.cases, behavior)
      // A behavior the whole persona never brings about tells nothing of
      // any part: leaving one out can only fail it as often.
      if (!mine[1] || !whole[0]) return []
      let interval = newcombe(mine, whole)
      return [{
        variant,
        behavior,
        parts,
        passes: [mine, whole] as Told['passes'],
        call: call(interval, o.drop),
        better: interval[0] > 0,
      }]
    })
  })
}

/// let t = (variant: string, parts: string[], call: string) => ({ variant, behavior: 'b', parts, passes: [[0, 0], [0, 0]], call }) as never
/// bearing([t('v1', ['a', 'b'], 'worse'), t('v2', ['a'], 'no worse'), t('v3', ['b'], 'worse')]).map((x) => [x.part, x.holds, x.within]) -> [['a', 'idle', undefined], ['b', 'bears', 1]]
/// bearing([t('v1', ['a', 'b'], "can't tell")]).map((x) => x.holds) -> ['untold', 'untold']
/// bearing([t('v1', ['a'], 'no worse')], new Map([['a', ['b', 'c']]])).map((x) => [x.behavior, x.holds]) -> [['b', 'idle'], ['c', 'untold']]
/** What each part holds up of each behavior, from every variant's calls, and
 * of each behavior it `shapes` that no call measured: untold. */
export let bearing = (
  calls: Told[],
  /** each part's behaviors, by the `shapes` edges from it */
  shapes: Map<Eid, Eid[]> = new Map(),
): Bearing[] => {
  let at = new Map<string, Bearing>()
  let rank = (b: Bearing) =>
    b.holds == 'idle' ? 0 : b.holds == 'bears' ? 1 + (b.within ?? 0) : Infinity
  for (let t of calls) {
    for (let part of t.parts) {
      let key = `${part}|${t.behavior}`
      let mine: Bearing = t.call == 'no worse'
        ? { part, behavior: t.behavior, holds: 'idle', variant: t.variant }
        : t.call == 'worse'
        ? {
          part,
          behavior: t.behavior,
          holds: 'bears',
          within: t.parts.length,
          variant: t.variant,
        }
        : { part, behavior: t.behavior, holds: 'untold', variant: t.variant }
      let was = at.get(key)
      if (!was || rank(mine) < rank(was)) at.set(key, mine)
    }
  }
  let parts = new Set(calls.flatMap((t) => t.parts))
  for (let part of parts) {
    for (let behavior of shapes.get(part) ?? []) {
      let key = `${part}|${behavior}`
      if (!at.has(key)) at.set(key, { part, behavior, holds: 'untold' })
    }
  }
  return [...at.values()]
}

/// halves(['a', 'b', 'c']) -> [['a', 'b'], ['c']]
/** A group cut in two in its served order, so a passage stays beside the
 * ones around it. */
export let halves = <T>(xs: T[]): T[][] => {
  let mid = Math.ceil(xs.length / 2)
  return [xs.slice(0, mid), xs.slice(mid)].filter((h) => h.length)
}

/// let g = (parts: string[], call: string, better = false) => ({ variant: parts.join(''), behavior: 'b', parts, passes: [[0, 0], [0, 0]], call, better }) as never
/// split([g(['a', 'b'], 'worse'), g(['c', 'd'], 'no worse'), g(['e'], 'worse'), g(['f', 'g'], "can't tell")]) -> [['a'], ['b'], ['f', 'g']]
/// split([g(['a', 'b'], 'no worse', true), g(['c', 'd'], 'no worse'), g(['e'], 'no worse', true)], true) -> [['a'], ['b']]
/** The groups a bisection leaves out next: each group that did worse on any
 * behavior, cut in half; each it could not tell on any and did worse on
 * none, again, to be run more; none of a group that did no worse
 * everywhere, nor of a single part that did worse (it bears).
 *
 * With the bar reversed (`hurts`), it looks for the parts that hurt: each
 * group the persona did better without on any behavior is cut in half, and
 * a single part that did better is found (`hurting`). */
export let split = (calls: Told[], hurts = false): string[][] => {
  let groups = new Map<string, { parts: Eid[]; calls: Told[] }>()
  for (let t of calls) {
    let key = t.parts.join('|')
    let g = groups.get(key) ?? { parts: t.parts, calls: [] }
    g.calls.push(t)
    groups.set(key, g)
  }
  return [...groups.values()].flatMap(({ parts, calls }) =>
    hurts
      ? calls.some((t) => t.better) && parts.length > 1 ? halves(parts) : []
      : calls.some((t) => t.call == 'worse')
      ? parts.length > 1 ? halves(parts) : []
      : calls.some((t) => t.call == "can't tell")
      ? [parts]
      : []
  )
}

/// let h = (parts: string[], better: boolean) => ({ variant: parts.join(''), behavior: 'b', parts, passes: [[0, 0], [0, 0]], call: 'no worse', better }) as never
/// hurting([h(['a', 'b'], true), h(['a'], true), h(['b'], false)]) -> ['a']
/** The parts that hurt: each left out alone by a variant that did better
 * than the whole persona on some behavior. */
export let hurting = (calls: Told[]): Eid[] => [
  ...new Set(
    calls.filter((t) => t.better && t.parts.length == 1)
      .map((t) => t.parts[0]),
  ),
]

/// idle([{ part: 'a', behavior: 'x', holds: 'idle', variant: 'v' }, { part: 'a', behavior: 'y', holds: 'idle', variant: 'v' }, { part: 'b', behavior: 'x', holds: 'idle', variant: 'v' }, { part: 'b', behavior: 'y', holds: 'bears', within: 1, variant: 'w' }]) -> ['a']
/** The parts idle for every behavior they were told on: what one last
 * variant leaves out together, so dropping them all is trialed as a whole. */
export let idle = (rows: Bearing[]): Eid[] => {
  let by = Map.groupBy(rows, (r) => r.part)
  return [...by].filter(([, rs]) => rs.every((r) => r.holds == 'idle'))
    .map(([part]) => part)
}

/** Each edge's far ends, by its near one. */
let fromTo = (edges: Bundle[]): Map<Eid, Eid[]> => {
  let by = new Map<Eid, Eid[]>()
  for (let e of edges) {
    let { from, to } = e.edge as { from: Eid; to: Eid }
    by.set(from, [...by.get(from) ?? [], to])
  }
  return by
}

/** What a set of ablation rounds told, read from the graph: their attempts,
 * the whole persona their bars name, each variant's left-out parts (the
 * documents at the far end of the `contains` edges its `sets` take off), and
 * the behaviors each case `checks`. The rounds share their whole persona, as
 * a bisection's rounds do, so its attempts count once for all of them. */
export let measured = async (
  g: Graph,
  rounds: Eid[],
): Promise<{
  calls: Told[]
  /** each left-out part's behaviors, by the `shapes` edges from it */
  shapes: Map<Eid, Eid[]>
  against: Eid
  drop: number
  rows: Bundle[]
}> => {
  let gathered = await Promise.all(rounds.map((r) => gather(g, r)))
  let seen = new Set<Eid>()
  let rows = gathered.flat().filter((b) =>
    !seen.has(b.entity.eid) && !!seen.add(b.entity.eid)
  )
  let heads = gathered.map((all, i) =>
    all.find((b) => b.entity.eid == rounds[i])
  )
  let bar = heads.map((h, i) => h && barOf(h, gathered[i]).bar).find(Boolean)
  if (!bar) throw new Error('no round named has a bar')
  let variants = rows.filter((b) => b.variant && b.entity.eid != bar.against)
  let off = (b: Bundle) =>
    ((b.variant as { sets?: Bundle[] }).sets ?? [])
      .filter((s) => s && 'contains' in s && s.contains == null)
      .map((s) => s.entity.eid)
  let edges = variants.flatMap(off)
  let to = new Map(
    (edges.length ? await g.get(edges, ['edge']) : []).map((
      e,
    ) => [e.entity.eid, String((e.edge as { to: unknown }).to)]),
  )
  let drops = new Map(
    variants.map((v) => [
      v.entity.eid,
      off(v).flatMap((e) => to.has(e) ? [to.get(e)!] : []),
    ]),
  )
  let cases = rows.filter((b) => b.case).map((b) => b.entity.eid)
  let checked = cases.length
    ? await g.read(and(eq('edge.from', list(...cases)), present('checks')))
    : []
  let checks = fromTo(checked)
  let parts = [...new Set([...drops.values()].flat())]
  let shapes = fromTo(
    parts.length
      ? await g.read(and(eq('edge.from', list(...parts)), present('shapes')))
      : [],
  )
  return {
    calls: told({
      all: rows,
      against: bar.against,
      drops,
      checks,
      drop: bar.drop,
    }),
    shapes,
    against: bar.against,
    drop: bar.drop,
    rows,
  }
}
