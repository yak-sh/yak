/** A behavior round's arms: which of its planned attempts are still to be
 * asked, and the attempts to plan so that each arm with no miss reaches its
 * passes (./count.ts). A case scored over many questions or cases (a
 * benchmark, a prompt-writing case) is no pass or miss, so its attempts are
 * asked as planned.
 * @module
 */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { counted } from './behavior.ts'
import { PASSES } from './count.ts'
import { unreturned } from './round.ts'

let writing = (b: Bundle) => (b.writing ?? {}) as Comp

/** The arm an attempt is a run of. */
export let armOf = (b: Bundle): string => {
  let { variant, case: kase, persona } = writing(b)
  return [variant, kase, persona ?? ''].join('|')
}

/** Whether each attempt at a case is one pass or one miss. */
export let single = (kase?: Bundle): boolean => {
  let spec = (kase?.case as Comp | undefined)?.behavior as Comp | undefined
  return !!spec && !kase?.benchmark && !spec.rewrite
}

let split = (attempts: Bundle[], cases: Map<Eid, Bundle>) =>
  [...Map.groupBy(attempts, armOf).values()].map((runs) => {
    let back = runs.flatMap((b) => {
      let c = counted(writing(b))
      return c ? [c] : []
    })
    return {
      runs,
      single: single(cases.get(String(writing(runs[0]).case))),
      left: runs.filter(unreturned).sort((a, b) =>
        Number(writing(a).run ?? 1) - Number(writing(b).run ?? 1)
      ),
      passed: back.length,
      missed: back.some(([k, n]) => k < n),
    }
  })

/** The attempts still to be asked: none of an arm that missed, and of another
 * as many as it lacks of its passes. */
export let toAsk = (
  attempts: Bundle[],
  cases: Map<Eid, Bundle>,
  passes: number = PASSES,
): Bundle[] =>
  split(attempts, cases).flatMap((a) =>
    !a.single
      ? a.left
      : a.missed
      ? []
      : a.left.slice(0, Math.max(0, passes - a.passed))
  )

/** The attempts to plan beside those a round has, so each arm with no miss can
 * reach its passes. */
export let toPlan = (
  attempts: Bundle[],
  cases: Map<Eid, Bundle>,
  passes: number = PASSES,
): Bundle[] =>
  split(attempts, cases).flatMap(({ runs, single, missed }) => {
    if (!single || missed) return []
    let { round, case: kase, variant, persona } = writing(runs[0])
    let last = Math.max(...runs.map((b) => Number(writing(b).run ?? 1)))
    return Array.from(
      { length: Math.max(0, passes - runs.length) },
      (_, i): Bundle => {
        let run = last + i + 1
        return {
          entity: {
            eid: derivedEid(['writing', round, armOf(runs[0]), run].join('|')),
          },
          writing: {
            round,
            case: kase,
            variant,
            ...persona ? { persona } : {},
            run,
          },
        }
      },
    )
  })
