/** What each part of a text holds up, read from every graded attempt in the
 * graph (./evidence.ts) and never stored. A part **bears** a case on a model
 * when the case passes with it and fails without it (./count.ts): the text
 * that has the part ran its passes with no miss, and the text without it
 * missed.
 *
 * - `within` is how many parts the smallest text that missed had changed: 1
 *   when the part was changed alone.
 * - A part is `idle` at a case where a text without it passed. A part given
 *   other text that still passed is not idle: its new words may hold the case.
 * - Otherwise it is `untold`: the runs are too few, or no case that ran checks
 *   a behavior the part `shapes` (./map.ts).
 *
 * A text tried against no instructions is one part, borne or idle whole.
 *
 * A bisection (`split`) leaves out halves, drops those that told no worse,
 * halves again those that did worse, and runs again those it could not tell,
 * until each part that bears is left out alone. Two idle parts can hold a case
 * up between them, so dropping every idle part is trialed as one more variant
 * (`idle`). With the bar reversed it finds the parts that hurt, halving each
 * group the text did better without.
 * @module
 */
import type { Eid, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Call, flip, PASSES, type Runs } from './count.ts'
import { type Evidence, evidence } from './evidence.ts'

/** One changed text's call at one case on one model. */
export type Told = {
  variant: Eid
  /** the text it was changed from */
  against: Eid
  case: Eid
  model: string
  parts: string[]
  /** the parts given other text, not left out */
  swapped: string[]
  /** its runs, and those of the text it was changed from */
  passes: [Runs, Runs]
  call: Call
  /** it passed what the other text missed: what it changed hurts the case */
  better: boolean
}

export type Bears = 'bears' | 'idle' | 'untold'

/** What one part holds up at one case on one model; or, with no case, a
 * behavior it shapes that no case has told of. */
export type Bearing = {
  part: string
  case?: Eid
  model?: string
  behavior?: Eid
  holds: Bears
  within?: number
  /** the text that says so, and the runs without the part and with it */
  variant?: Eid
  passes?: [Runs, Runs]
  /** that text gave the part other words, and did not leave it out */
  swapped?: boolean
}

/// let cell = (variant: string, k: number, n: number) => ({ variant, case: 'c', model: 'm', runs: [k, n] as [number, number], rounds: new Set<string>() })
/// let edits = new Map([['-a', { from: 'whole', parts: ['a'], swapped: [] }]])
/// told({ cells: [cell('whole', 16, 16), cell('-a', 2, 3), cell('bare', 0, 1)], edits, bare: new Set(['bare']) }).map((t) => [t.parts, t.call]) -> [[['a'], 'worse'], [['whole'], 'worse']]
/** Each changed text's call at each case and model it and the text it was
 * changed from both ran. */
export let told = (
  { cells, edits, bare }: Pick<Evidence, 'cells' | 'edits' | 'bare'>,
  passes: number = PASSES,
): Told[] => {
  let spot = (c: { case: Eid; model: string }) => `${c.case}|${c.model}`
  let by = Map.groupBy(cells, spot)
  return cells.flatMap((c) => {
    let e = edits.get(c.variant)
    let beside = by.get(spot(c))!
    let pairs = e
      ? beside.filter((b) => b.variant == e.from).map((b) => ({ b, ...e }))
      : bare.has(c.variant)
      ? beside.filter((b) => !bare.has(b.variant) && !edits.has(b.variant))
        .map((b) => ({ b, parts: [b.variant], swapped: [] }))
      : []
    return pairs.flatMap(({ b, parts, swapped }): Told[] => {
      let said = flip(c.runs, b.runs, passes)
      return said
        ? [{
          variant: c.variant,
          against: b.variant,
          case: c.case,
          model: c.model,
          parts,
          swapped,
          passes: [c.runs, b.runs],
          call: said == 'better' ? 'no worse' : said,
          better: said == 'better',
        }]
        : []
    })
  })
}

// A part changed alone that missed settles it; then a text without the part
// that passed, then the smallest group that missed.
let rank = (b: Bearing) =>
  b.holds == 'untold'
    ? Infinity
    : b.holds == 'idle'
    ? 1
    : b.within == 1
    ? 0
    : b.within!

/// let t = (variant: string, parts: string[], call: string, swapped: string[] = []) => ({ variant, case: 'c', model: 'm', parts, swapped, call }) as never
/// bearing([t('v1', ['a', 'b'], 'worse'), t('v2', ['a'], 'no worse'), t('v3', ['b'], 'worse')]).map((x) => [x.part, x.holds, x.within]) -> [['a', 'idle', undefined], ['b', 'bears', 1]]
/// bearing([t('v1', ['a'], 'no worse'), t('v2', ['a'], 'worse')]).map((x) => x.holds) -> ['bears']
/// bearing([t('v1', ['a'], 'no worse', ['a'])]).map((x) => x.holds) -> ['untold']
/// bearing([t('v1', ['a'], 'no worse')], new Map([['a', ['b1', 'b2']]]), new Map([['c', ['b1']]])).map((x) => [x.case ?? x.behavior, x.holds]) -> [['c', 'idle'], ['b2', 'untold']]
/** What each part holds up, from every call, and each behavior it `shapes`
 * that no case checking it told of. */
export let bearing = (
  calls: Told[],
  shapes: Map<Eid, Eid[]> = new Map(),
  checks: Map<Eid, Eid[]> = new Map(),
): Bearing[] => {
  let at = new Map<string, Bearing>()
  for (let t of calls) {
    for (let part of t.parts) {
      let mine: Bearing = {
        part,
        case: t.case,
        model: t.model,
        holds: t.call == 'worse'
          ? 'bears'
          : t.call == 'no worse' && !t.swapped.includes(part)
          ? 'idle'
          : 'untold',
        ...t.call == 'worse' ? { within: t.parts.length } : {},
        variant: t.variant,
        passes: t.passes,
        ...t.swapped.includes(part) ? { swapped: true } : {},
      }
      let key = [part, t.case, t.model].join('|')
      let was = at.get(key)
      if (!was || rank(mine) < rank(was)) at.set(key, mine)
    }
  }
  let rows = [...at.values()]
  let known = new Set(
    rows.filter((r) => r.holds != 'untold').flatMap((r) =>
      (checks.get(r.case!) ?? []).map((b) => `${r.part}|${b}`)
    ),
  )
  return [
    ...rows,
    ...[...shapes].flatMap(([part, behaviors]) =>
      behaviors.filter((b) => !known.has(`${part}|${b}`))
        .map((behavior): Bearing => ({ part, behavior, holds: 'untold' }))
    ),
  ]
}

/// halves(['a', 'b', 'c']) -> [['a', 'b'], ['c']]
/** A group cut in two in its served order, so a passage stays beside the
 * ones around it. */
export let halves = <T>(xs: T[]): T[][] => {
  let mid = Math.ceil(xs.length / 2)
  return [xs.slice(0, mid), xs.slice(mid)].filter((h) => h.length)
}

/// let g = (parts: string[], call: string, better = false) => ({ parts, call, better }) as never
/// split([g(['a', 'b'], 'worse'), g(['c', 'd'], 'no worse'), g(['e'], 'worse'), g(['f', 'g'], "can't tell")]) -> [['a'], ['b'], ['f', 'g']]
/// split([g(['a', 'b'], 'no worse', true), g(['c', 'd'], 'no worse'), g(['e'], 'no worse', true)], true) -> [['a'], ['b']]
/** The groups a bisection leaves out next: each group that did worse at any
 * case, cut in half; each it could not tell at any and did worse at none,
 * again; none of a group that did no worse everywhere, nor of a single part
 * that did worse (it bears).
 *
 * With the bar reversed (`hurts`), each group the text did better without at
 * any case is cut in half, and a single part that did better is found
 * (`hurting`). */
export let split = (calls: Told[], hurts = false): string[][] =>
  [...Map.groupBy(calls, (t) => t.parts.join('|')).values()].flatMap((ts) => {
    let { parts } = ts[0]
    let cut = parts.length > 1 ? halves(parts) : []
    if (hurts) return ts.some((t) => t.better) ? cut : []
    if (ts.some((t) => t.call == 'worse')) return cut
    return ts.some((t) => t.call == "can't tell") ? [parts] : []
  })

/// let h = (parts: string[], better: boolean) => ({ parts, call: 'no worse', better }) as never
/// hurting([h(['a', 'b'], true), h(['a'], true), h(['b'], false)]) -> ['a']
/** The parts that hurt: each left out alone by a text that passed a case the
 * whole one missed. */
export let hurting = (calls: Told[]): string[] => [
  ...new Set(
    calls.filter((t) => t.better && t.parts.length == 1).map((t) => t.parts[0]),
  ),
]

/// idle([{ part: 'a', case: 'x', holds: 'idle' }, { part: 'b', case: 'x', holds: 'idle' }, { part: 'b', case: 'y', holds: 'bears', within: 1 }]) -> ['a']
/** The parts idle everywhere: what one last variant leaves out together, so
 * dropping them all is trialed as a whole. */
export let idle = (rows: Bearing[]): string[] =>
  [...Map.groupBy(rows, (r) => r.part)]
    .filter(([, rs]) => rs.every((r) => r.holds == 'idle'))
    .map(([part]) => part)

/** What a bisection has told so far: every call on the text its last round
 * names as current, on that round's model, by a variant that only left parts
 * out; the last round's own calls; and what each part holds up. */
export let bisected = async (
  g: Graph,
  last: Eid,
  passes: number = PASSES,
): Promise<{ calls: Told[]; latest: Told[]; rows: Bearing[] }> => {
  let [[head], all] = await Promise.all([g.get([last], ['bar']), evidence(g)])
  let against = (head?.bar as { against?: Eid } | undefined)?.against
  if (!against) throw new Refused('the last round named has no bar')
  let ran = all.cells.filter((c) => c.rounds.has(last))
  let models = new Set(ran.map((c) => c.model))
  let variants = new Set(ran.map((c) => c.variant))
  let calls = told(all, passes).filter((t) =>
    t.against == against && models.has(t.model) && all.edits.has(t.variant) &&
    !t.swapped.length
  )
  return {
    calls,
    latest: calls.filter((t) => variants.has(t.variant)),
    rows: bearing(calls, all.shapes, all.checks),
  }
}
