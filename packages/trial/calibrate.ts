/** Calibration: which model each case measures a persona on. A case tells a
 * persona's parts apart (./bearing.ts) only on a model that passes it with the
 * whole persona and fails it with none: one that passes it bare needs nothing
 * the persona says, and one that fails it whole can't show a part's loss. A
 * calibration round runs every case twice on one model, under the persona as
 * worn and under no instructions at all, and its rows say which of the three
 * each case is there. Models are tried cheapest first, and the next model up
 * is asked only the cases every cheaper one failed whole: a bigger model
 * passes a bare case at least as often. Read from the rounds' rows, never
 * stored.
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import type { RoundFile, Using } from './skill.ts'
import { arms } from './verdict.ts'

/** What a case is on one model: `apart` passes whole and fails bare, `bare`
 * passes with no instructions, `whole` fails even with the persona, and
 * `mixed` passes or fails some runs of an arm, which more runs settle. */
export type Stands = 'apart' | 'bare' | 'whole' | 'mixed'

/** One case on one round's model: its passes under each arm. */
export type Standing = {
  case: Eid
  whole: [number, number]
  bare: [number, number]
  stands: Stands
}

/// stands([1, 1], [0, 1]) -> 'apart'
/// stands([2, 2], [2, 2]) -> 'bare'
/// stands([0, 1], [0, 1]) -> 'whole'
/// stands([1, 2], [0, 2]) -> 'mixed'
/** What a case's passes whole and bare make of it: a bare pass, and a whole
 * failure, each decide it alone; it is apart only when every whole run passed
 * and every bare one failed. */
export let stands = (
  [k, n]: [number, number],
  [j, m]: [number, number],
): Stands =>
  j == m && m ? 'bare' : !k && n ? 'whole' : k == n && !j ? 'apart' : 'mixed'

/// let suite = { key: 's', title: 'S', skill: 'standing', output: ['behavior'], behavior: true, cases: [{ key: 'c', title: 'C', body: '', behavior: {} }, { key: 'r', title: 'R', body: '' }] } as never
/// let file = calibration({ version: 'N-1@x', body: 'be good', suite, using: { provider: 'claude', model: 'm' }, key: 'k' })
/// file.variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'be good'], ['bare', '']]
/// [file.using, file.plan!.cases, file.bar] -> [{ provider: 'claude', model: 'm' }, ['c'], undefined]
/** The round file of one calibration: the persona as worn against no
 * instructions, on one model, at the suite's behavior cases (or `cases`).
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
  runs?: number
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
      cases: o.cases ??
        (o.suite.cases ?? []).filter((c) => c.behavior).map((c) => c.key),
      personas: [false],
      runs: o.runs ?? 1,
    },
  }
}

/** Each case one round reached, as it stands on the round's model. The bare
 * variant is the one with no instructions; the other is the whole persona. */
export let standing = (all: Bundle[]): Standing[] => {
  let body = (b: Bundle) => String((b.variant as { body?: unknown }).body ?? '')
  let variants = all.filter((b) => b.variant)
  let bare = variants.find((b) => !body(b))?.entity.eid
  let whole = variants.find((b) => body(b))?.entity.eid
  let by = arms(all)
  let w = (whole && by.get(whole)?.cases) || new Map()
  let b = (bare && by.get(bare)?.cases) || new Map()
  return [...new Set([...w.keys(), ...b.keys()])].map((kase) => {
    let whole = w.get(kase) ?? [0, 0], bare = b.get(kase) ?? [0, 0]
    return { case: kase, whole, bare, stands: stands(whole, bare) }
  })
}

/// let s = (kase: string, stands: string) => ({ case: kase, stands }) as never
/// cheapest([{ model: 'haiku', cases: [s('a', 'apart'), s('b', 'whole'), s('c', 'bare')] }, { model: 'sonnet', cases: [s('b', 'apart')] }]) -> [{ case: 'a', model: 'haiku', on: ['haiku apart'] }, { case: 'b', model: 'sonnet', on: ['haiku whole', 'sonnet apart'] }, { case: 'c', on: ['haiku bare'] }]
/** For each case, the cheapest model it stands apart on, of rounds given
 * cheapest first, and how it stood on each model asked. */
export let cheapest = (
  rounds: { model: string; cases: Standing[] }[],
): { case: Eid; model?: string; on: string[] }[] => {
  let cases = [...new Set(rounds.flatMap((r) => r.cases.map((c) => c.case)))]
  return cases.map((kase) => {
    let on = rounds.flatMap((r) =>
      r.cases.filter((c) => c.case == kase).map((c) => ({ ...c, ...r }))
    )
    let model = on.find((c) => c.stands == 'apart')?.model
    return {
      case: kase,
      ...model ? { model } : {},
      on: on.map((c) => `${c.model} ${c.stands}`),
    }
  })
}
