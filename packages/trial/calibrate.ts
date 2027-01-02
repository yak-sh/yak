/** Calibration: a round that runs every case on one model under a persona as
 * worn and under no instructions at all, so its rows say which cases need the
 * persona there (./cases.ts reads them as critical). Models are tried cheapest
 * first, and the next model up is asked only the cases every cheaper one
 * missed with the persona: a bigger model passes a bare case at least as often.
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import { type RoundFile, runnable, type Using } from './skill.ts'
import { arms } from './verdict.ts'

/// let suite = { key: 's', title: 'S', skill: 'standing', output: ['behavior'], behavior: true, cases: [{ key: 'c', title: 'C', body: '', behavior: {} }, { key: 'r', title: 'R', body: '' }] } as never
/// let file = calibration({ version: 'N-1@x', body: 'be good', suite, using: { provider: 'claude', model: 'm' }, key: 'k' })
/// file.variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'be good'], ['bare', '']]
/// [file.using, file.plan!.cases, file.bar] -> [{ provider: 'claude', model: 'm' }, ['c'], undefined]
/// let kept = { ...(suite as { cases: unknown[] }), cases: [{ key: 'c', title: 'C', body: '', behavior: {} }, { key: 'h', title: 'H', body: '', behavior: {}, held_out: true }] } as never
/// [false, true].map((held) => calibration({ version: 'N-1@x', body: 'be good', suite: kept, using: { provider: 'claude', model: 'm' }, key: 'k', held }).plan!.cases) -> [['c'], ['h']]
/** The round file of one calibration: the persona as worn against no
 * instructions, on one model, at the suite's behavior cases (or `cases`),
 * less those held out of tuning; `held` runs only those.
 * It states no bar, so it adopts nothing. */
export let calibration = (o: {
  /** the persona's id and a version of its text (`N-1@6c20ed0e`) */
  version: string
  /** the persona as worn, as text */
  body: string
  suite: RoundFile
  using: Using
  key: string
  cases?: string[]
  /** run only the cases held out of tuning: a check of a finished text */
  held?: boolean
}): RoundFile => {
  let variants = [
    {
      key: `${o.version}.whole`,
      title: `${o.version} as worn`,
      body: o.body,
      sets: [],
    },
    { key: 'bare', title: 'No instructions', body: '', sets: [] },
  ]
  return {
    key: o.key,
    title: `Calibration of ${o.version} on ${o.using.model}`,
    skill: o.suite.skill,
    output: o.suite.output,
    behavior: true,
    using: o.using,
    variants,
    plan: {
      variants: variants.map((v) => v.key),
      cases: o.cases ?? runnable(o.suite, o.held),
      personas: [false],
    },
  }
}

/// let row = (variant: string, kase: string, behavior: string) => ({ entity: { eid: variant + kase }, writing: { variant, case: kase, output: { behavior } } })
/// let text = (eid: string, body: string) => ({ entity: { eid }, variant: { body } })
/// [...missed([text('w', 'be good'), text('bare', ''), row('w', 'a', 'pass'), row('bare', 'a', 'missing x'), row('w', 'b', 'missing x')])] -> ['b']
/** The cases one round's model missed with the persona as worn. */
export let missed = (all: Bundle[]): Set<Eid> => {
  let whole = all.find((b) => (b.variant as { body?: unknown })?.body)
  let cases = whole && arms(all).get(whole.entity.eid)?.cases
  return new Set(
    [...cases ?? []].filter(([, [k, n]]) => k < n).map(([kase]) => kase),
  )
}
