/** Why each case is kept, read from what ran and never stored:
 *
 * - **critical**: it passes with some text and fails without it, on a model we
 *   offer;
 * - **regression**: it passes, and `checks` a behavior;
 * - **unsolved**: every text tried on it missed.
 *
 * A case that stands as none of them tells nothing, and a cut that is no worse
 * on such cases alone is not adopted (`unrun`).
 * @module
 */
import type { Eid } from '@yaks/graph'
import type { Told } from './bearing.ts'
import { holds, PASSES } from './count.ts'
import type { Evidence } from './evidence.ts'

export type Stands = 'critical' | 'regression' | 'unsolved'

export type Standing = {
  case: Eid
  stands?: Stands
  /** the models it stands so on */
  on: string[]
  /** with critical: the calls it flipped in, the fewest parts first */
  flips: Told[]
  why: string
}

let uniq = <T>(xs: T[]): T[] => [...new Set(xs)]

/// let cell = (variant: string, kase: string, k: number, n: number) => ({ variant, case: kase, model: 'm', runs: [k, n] as [number, number], rounds: new Set<string>() })
/// let cells = [cell('w', 'flips', 16, 16), cell('-a', 'flips', 0, 1), cell('w', 'kept', 16, 16), cell('w', 'hard', 3, 4), cell('w', 'idle', 16, 16), cell('w', 'new', 2, 2)]
/// let flipped = { case: 'flips', model: 'm', parts: ['a'], call: 'worse' } as never
/// let all = { cells, checks: new Map([['kept', ['b']]]), offered: new Set(['m']) }
/// standings(all, [flipped]).map((s) => [s.case, s.stands]) -> [['flips', 'critical'], ['kept', 'regression'], ['hard', 'unsolved'], ['idle', undefined], ['new', undefined]]
/// standings({ ...all, offered: new Set() }, [flipped]).map((s) => s.stands) -> [undefined, undefined, undefined, undefined, undefined]
/** How each case that ran stands, and why. */
export let standings = (
  all: Pick<Evidence, 'cells' | 'checks' | 'offered'>,
  calls: Told[],
  passes: number = PASSES,
): Standing[] =>
  [...Map.groupBy(all.cells, (c) => c.case)].map(([kase, every]) => {
    let ran = every.filter((c) => all.offered.has(c.model))
    let none = { case: kase, on: [], flips: [] }
    if (!ran.length) return { ...none, why: 'ran on no model we offer' }
    let flips = calls.filter((t) =>
      t.case == kase && t.call == 'worse' && all.offered.has(t.model)
    ).sort((a, b) => a.parts.length - b.parts.length)
    if (flips.length) {
      return {
        case: kase,
        stands: 'critical',
        on: uniq(flips.map((t) => t.model)),
        flips,
        why: 'passes with a text and fails without it',
      }
    }
    let on = uniq(
      ran.filter((c) => holds(c.runs, passes) == 'passes').map((c) => c.model),
    )
    if (on.length && all.checks.get(kase)?.length) {
      return {
        ...none,
        stands: 'regression',
        on,
        why: 'passes, and checks a behavior',
      }
    }
    if (ran.every((c) => holds(c.runs, passes) == 'fails')) {
      let texts = uniq(ran.map((c) => c.variant)).length
      return {
        ...none,
        stands: 'unsolved',
        on: uniq(ran.map((c) => c.model)),
        why: `missed under ${
          texts == 1 ? 'the one text' : `each of ${texts} texts`
        } tried`,
      }
    }
    return {
      ...none,
      why: on.length
        ? 'passes, flips with no text tried, and checks no behavior'
        : `no text has ${passes} passes with no miss yet`,
    }
  })

/** Of the critical and regression cases a changed text answers for, how many
 * there are, and which it has yet to pass. It answers for a case under its
 * round's skill, or one a part it changed bears, on each model where the
 * current text has not missed it; one the current text never ran is asked on
 * the round's model. A text on another model than the current one's answers on
 * its own. */
export let unrun = (
  all: Evidence,
  stands: Standing[],
  o: { round: Eid; variant: Eid; against: Eid; passes?: number },
): { telling: number; left: { case: Eid; model: string }[] } => {
  let passes = o.passes ?? PASSES
  let modelOf = (variant: Eid) =>
    all.cells.find((c) => c.variant == variant && c.rounds.has(o.round))?.model
  let mine = modelOf(o.variant), theirs = modelOf(o.against)
  if (!mine || !theirs) return { telling: 0, left: [] }
  let skill = all.skills.get(o.round)
  let under = new Set(
    all.cells.filter((c) =>
      skill && [...c.rounds].some((r) => all.skills.get(r) == skill)
    ).map((c) => c.case),
  )
  let parts = new Set(all.edits.get(o.variant)?.parts)
  let runs = (variant: Eid, kase: Eid) =>
    all.cells.filter((c) =>
      c.variant == variant && c.case == kase && all.offered.has(c.model)
    )
  let asked = stands.flatMap((s) => {
    if (s.stands != 'critical' && s.stands != 'regression') return []
    let borne = s.flips.filter((t) => t.parts.some((p) => parts.has(p)))
      .map((t) => t.model)
    if (!under.has(s.case) && !borne.length) return []
    let ran = runs(o.against, s.case)
    let missed = new Set(
      ran.filter((c) => holds(c.runs, passes) == 'fails').map((c) => c.model),
    )
    let on = uniq([
      ...ran.length ? ran.map((c) => c.model) : [theirs],
      ...borne,
    ])
      .filter((m) => !missed.has(m))
    return (mine == theirs || !on.length ? on : [mine])
      .map((model) => ({ case: s.case, model }))
  })
  return {
    telling: asked.length,
    left: asked.filter((a) =>
      !runs(o.variant, a.case).some((c) =>
        c.model == a.model && holds(c.runs, passes) == 'passes'
      )
    ),
  }
}
