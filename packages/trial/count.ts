/** How runs are counted. An **arm** is one text at one case on one model. A
 * miss settles an arm: the text does not hold the case there. A pass settles
 * nothing alone, so an arm with no miss needs `PASSES` of them, and every pass
 * share is said with its runs and the largest miss rate they still allow.
 * @module
 */

/** passed of tried */
export type Runs = [number, number]

/** The passes an arm with no miss runs to. */
export let PASSES = 16

// The chance of at most `m` misses in `n` runs that each miss at rate `p`.
let atMost = (m: number, n: number, p: number): number => {
  let log = n * Math.log1p(-p), sum = Math.exp(log)
  for (let i = 1; i <= m; i++) {
    log += Math.log((n - i + 1) / i) + Math.log(p) - Math.log1p(-p)
    sum += Math.exp(log)
  }
  return sum
}

/// [10, 16, 30].map((n) => +missRate([n, n]).toFixed(3)) -> [0.259, 0.171, 0.095]
/// +missRate([15, 16]).toFixed(3) -> 0.264
/// [missRate([0, 1]), missRate([0, 0])] -> [1, 1]
/** The largest miss rate runs still allow: the one-sided 95% bound, which is
 * 1 − 0.05^(1/n) where none missed. */
export let missRate = ([k, n]: Runs): number => {
  if (!k) return 1
  if (k == n) return 1 - 0.05 ** (1 / n)
  let lo = 0, hi = 1
  for (let i = 0; i < 50; i++) {
    let mid = (lo + hi) / 2
    if (atMost(n - k, n, mid) > 0.05) lo = mid
    else hi = mid
  }
  return hi
}

/// share([16, 16]) -> '16/16 (up to 17% may miss)'
/// share([0, 0]) -> '0/0'
/** A pass share with its runs and the miss rate they still allow. */
export let share = (runs: Runs): string =>
  `${runs[0]}/${runs[1]}` +
  (runs[1] ? ` (up to ${Math.round(missRate(runs) * 100)}% may miss)` : '')

/** What an arm's runs say: it `fails` at its first miss, `passes` once it has
 * enough with none, and until then is `short`. */
export type Holds = 'passes' | 'fails' | 'short'

/// [holds([16, 16]), holds([15, 16]), holds([3, 3]), holds([3, 3], 3)] -> ['passes', 'fails', 'short', 'passes']
export let holds = ([k, n]: Runs, passes = PASSES): Holds =>
  k < n ? 'fails' : n >= passes ? 'passes' : 'short'

export type Call = 'no worse' | 'worse' | "can't tell"

/// flip([0, 1], [16, 16]) -> 'worse'
/// flip([16, 16], [16, 16]) -> 'no worse'
/// flip([16, 16], [2, 3]) -> 'better'
/// flip([0, 1], [0, 1]) -> undefined
/// flip([0, 1], [3, 3]) -> "can't tell"
/** What a changed text's runs at a case say against the current text's: worse
 * where it misses what the current one passes. Where both miss, the case tells
 * nothing of the change. */
export let flip = (
  changed: Runs,
  current: Runs,
  passes = PASSES,
): Call | 'better' | undefined => {
  if (!changed[1] || !current[1]) return
  let is = holds(changed, passes), was = holds(current, passes)
  if (is == 'passes') return was == 'fails' ? 'better' : 'no worse'
  if (is == 'fails' && was == 'passes') return 'worse'
  return is == 'fails' && was == 'fails' ? undefined : "can't tell"
}
