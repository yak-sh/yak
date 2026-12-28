/** Whether a behavior round's variants did worse than the setup it stated
 * as current, by the bar it stated before the run: `bar{against, drop,
 * rise}` on the round. Read from the round's rows, never stored.
 *
 * Passes are compared case by case (./count.ts `flip`): a variant is worse
 * where it misses a case the current setup passes, and no worse once it has
 * its passes with no miss. A case scored over many questions (a benchmark's
 * share, a prompt-writing case's) is held to `drop` instead: the 95% Newcombe
 * interval of (variant − current) above `-drop` is no worse, below it is
 * worse, and anything between is too close to call. Tokens compare the mean of
 * input and output per attempt against `rise`.
 * @module
 */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { counted } from './behavior.ts'
import { type Call, flip, PASSES, type Runs, share } from './count.ts'
import { tokens as sized } from './mod.ts'

let Z = 1.96

/** One proportion's 95% Wilson score interval. */
/// wilson(8, 10).map((x) => +x.toFixed(3)) -> [0.49, 0.943]
/// wilson(0, 0) -> [0, 1]
export let wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 1]
  let p = k / n, z2 = Z * Z
  let mid = (p + z2 / (2 * n)) / (1 + z2 / n)
  let half = Z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / (1 + z2 / n)
  return [Math.max(0, mid - half), Math.min(1, mid + half)]
}

/** The 95% Newcombe (hybrid score) interval on the difference of two
 * proportions, a − b. */
/// newcombe([10, 10], [10, 10]).map((x) => +x.toFixed(3)) -> [-0.278, 0.278]
export let newcombe = (
  [ka, na]: [number, number],
  [kb, nb]: [number, number],
): [number, number] => {
  let pa = ka / na, pb = kb / nb, d = pa - pb
  let [la, ua] = wilson(ka, na), [lb, ub] = wilson(kb, nb)
  return [
    d - Math.sqrt((pa - la) ** 2 + (ub - pb) ** 2),
    d + Math.sqrt((ua - pa) ** 2 + (pb - lb) ** 2),
  ]
}

/** What an interval says against a margin. */
export let call = ([lo, hi]: [number, number], drop: number): Call =>
  lo > -drop ? 'no worse' : hi < -drop ? 'worse' : "can't tell"

export type Bar = {
  against: Eid
  drop: number
  rise: number
  at?: string
  /** a bisection's step: a win adopts nothing */
  probe?: boolean
}

/** One variant's attempts that returned: passed of tried, the tokens spent
 * over the attempts that say what they spent, and the same by case. A
 * benchmark run counts as many attempts as it asked questions, and its case is
 * `scored`. */
export type Arm = {
  passed: number
  tried: number
  tokens: { spent: number; over: number }
  cases: Map<Eid, Runs>
  scored: Set<Eid>
}

export type Verdict = {
  variant: Eid
  passes: { arm: Runs; against: Runs }
  call: Call
  /** the cases it did worse at, those it did better at, and those that need
   * more runs to tell */
  worse: Eid[]
  better: Eid[]
  untold: Eid[]
  /** the rise in mean tokens per attempt, as a share of the current setup's */
  rise?: number
  tokens: 'no worse' | 'worse' | 'unknown'
  /** the instructions' size in tokens, the variant's and the current
   * setup's: the context ratchet wants the smallest that is no worse */
  size: [number, number]
}

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp

/** Each variant's returned attempts, by variant eid. */
export let arms = (all: Bundle[]): Map<Eid, Arm> => {
  let by = new Map<Eid, Arm>()
  for (let row of all) {
    let w = comp(row, 'writing')
    let said = counted(w)
    if (!said) continue
    let [pass, tried] = said
    let variant = String(w.variant), kase = String(w.case)
    let arm: Arm = by.get(variant) ??
      {
        passed: 0,
        tried: 0,
        tokens: { spent: 0, over: 0 },
        cases: new Map(),
        scored: new Set(),
      }
    by.set(variant, arm)
    arm.passed += pass
    arm.tried += tried
    let [k, n] = arm.cases.get(kase) ?? [0, 0]
    arm.cases.set(kase, [k + pass, n + tried])
    if ((w.output as Comp).behavior == null) arm.scored.add(kase)
    let u = comp(row, 'usage')
    if (typeof u.input_tokens == 'number') {
      arm.tokens.spent += u.input_tokens + Number(u.output_tokens ?? 0)
      arm.tokens.over += tried
    }
  }
  return by
}

let mean = (t: Arm['tokens']) => t.spent / t.over

/** The bar a round stated, and whether it was stated before any attempt
 * returned. */
export let barOf = (
  head: Bundle,
  all: Bundle[],
): { bar?: Bar; late: boolean } => {
  let b = head.bar as Comp | undefined
  if (!b) return { late: false }
  let bar: Bar = {
    against: String(b.against),
    drop: Number(b.drop ?? 0),
    rise: Number(b.rise ?? 0),
    ...b.at ? { at: String(b.at) } : {},
    ...b.probe ? { probe: true } : {},
  }
  let first = all.map((r) => comp(r, 'writing').at).filter((at) => at)
    .map(String).sort()[0]
  return { bar, late: !!bar.at && !!first && bar.at > first }
}

// One case's call, by its runs or, where it is scored, by the share.
let caseCall = (
  bar: Bar,
  passes: number,
  scored: boolean,
  mine: Runs,
  base: Runs,
) => {
  if (!scored) return flip(mine, base, passes)
  if (!mine[1] || !base[1]) return
  let interval = newcombe(mine, base)
  return interval[0] > 0 ? 'better' : call(interval, bar.drop)
}

/** Each variant of a round against the one its bar names as current. */
export let verdicts = (
  bar: Bar,
  all: Bundle[],
  passes: number = PASSES,
): Verdict[] => {
  let by = arms(all)
  let base = by.get(bar.against)
  if (!base?.tried) return []
  let against: Runs = [base.passed, base.tried]
  let body = new Map(
    all.filter((b) => b.variant).map((b) => [
      b.entity.eid,
      sized(String(comp(b, 'variant').body ?? '')),
    ]),
  )
  return [...by].filter(([v, arm]) => v != bar.against && arm.tried)
    .map(([variant, arm]) => {
      let calls = [...arm.cases].map(([kase, runs]) => ({
        kase,
        said: caseCall(
          bar,
          passes,
          arm.scored.has(kase),
          runs,
          base.cases.get(kase) ?? [0, 0],
        ),
      }))
      let on = (said: string) =>
        calls.filter((c) => c.said == said).map((c) => c.kase)
      let worse = on('worse'), untold = on("can't tell")
      let rise = arm.tokens.over && base.tokens.over
        ? mean(arm.tokens) / mean(base.tokens) - 1
        : undefined
      return {
        variant,
        passes: { arm: [arm.passed, arm.tried], against },
        // Where every case missed both ways, none says anything.
        call: worse.length
          ? 'worse'
          : untold.length || calls.every((c) => !c.said)
          ? "can't tell"
          : 'no worse',
        worse,
        better: on('better'),
        untold,
        ...rise == null ? {} : { rise },
        tokens: rise == null
          ? 'unknown'
          : rise > bar.rise
          ? 'worse'
          : 'no worse',
        size: [body.get(variant) ?? 0, body.get(bar.against) ?? 0],
      }
    })
}

/** Whether a verdict is a win against its bar: no worse on passes and on
 * tokens, and better on one of them: smaller instructions, a case passed that
 * the current setup misses, or tokens fallen by more than the bar lets them
 * rise. */
export let won = (v: Verdict, bar: Bar): boolean =>
  v.call == 'no worse' && v.tokens == 'no worse' &&
  (v.size[0] < v.size[1] || v.better.length > 0 || (v.rise ?? 0) < -bar.rise)

/** The variants that won, the one to adopt first: the smallest instructions,
 * then the fewest tokens. */
export let winners = (
  bar: Bar,
  all: Bundle[],
  passes: number = PASSES,
): Verdict[] =>
  verdicts(bar, all, passes).filter((v) => won(v, bar))
    .sort((a, b) => a.size[0] - b.size[0] || (a.rise ?? 0) - (b.rise ?? 0))

let pct = (x: number) => `${Math.round(x * 100)}%`

/** A round's verdicts as text, each variant and case named by `label`. */
export let verdictTally = (
  head: Bundle,
  all: Bundle[],
  label: (eid: Eid) => string,
): string => {
  let { bar, late } = barOf(head, all)
  if (!bar) return ''
  let heading = `Against ${
    label(bar.against)
  }: no worse is ${PASSES} passes with no miss at each case it passes (a scored case: a fall under ${
    pct(bar.drop)
  }, 95% interval) and a rise in tokens under ${pct(bar.rise)}`
  if (late) {
    return `${heading}\nThe bar was set after attempts returned (${bar.at}): no verdict.`
  }
  let on = (says: string, cases: Eid[]) =>
    cases.length ? [`  ${says}: ${cases.map(label).join(', ')}`] : []
  let lines = verdicts(bar, all).map((v) =>
    [
      `${label(v.variant)} — passes ${v.call}: ${share(v.passes.arm)} against ${
        share(v.passes.against)
      }`,
      ...on('worse at', v.worse),
      ...on('better at', v.better),
      ...on('needs more runs at', v.untold),
      `  tokens ${v.tokens}${
        v.rise == null
          ? ''
          : `: ${v.rise >= 0 ? '+' : ''}${pct(v.rise)} per attempt`
      }; instructions ${v.size[0]} tokens against ${v.size[1]}`,
    ].join('\n')
  )
  return [
    heading,
    ...lines.length ? lines : ['nothing returned yet to compare'],
  ]
    .join('\n')
}
