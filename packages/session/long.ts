// When a prune pays. Some providers bill a request whole at higher rates once
// its input passes a size (`price.long`, @yaks/model). Pruning gets a session
// back under it, but writes every token it keeps to the cache again. So near
// that line the model is told how many more requests make a prune pay, and
// decides; with no choice from it, the runner prunes once the requests already
// made over the line have reached that many, which never costs more than about
// twice the best choice, or at once where the cache is cold (./react.ts).

import type { Bundle, Comp } from '@yaks/graph'
import {
  dollars,
  type Price,
  promptTokens,
  tier,
  USAGE,
  type Usage,
} from '@yaks/model/vocab'
import { ASK } from './native.ts'
import { checkpointOf, pruning } from './pruning.ts'
import { kindOf, ordered, seqOf } from './state.ts'

/** The share of the line past which a session is told about it. */
export let NEAR = 0.75

/** How many more requests make a prune from `held` tokens to `kept` cost less
 * than going on as it is, while the cache is warm: writing what is kept to the
 * cache again, over what each later request saves reading less of it. `hour`
 * is the share of cache writes kept an hour, and `fresh` the tokens read
 * uncached once to make the prune, as a summary's own request does. Infinite
 * where a prune saves nothing. */
/// let sol = { input: 2, cached: 0.1, cache_write: 2.5, output: 10, long: { above: 272_000, input: 4, cached: 0.2, cache_write: 5, output: 15 } }
/// payback(sol, 280_000, 90_000) -> 5
/// payback(sol, 280_000, 190_000) -> 13
/// payback({ ...sol, long: undefined }, 280_000, 90_000) -> 12
/// payback(sol, 280_000, 280_000) -> Infinity
export let payback = (
  price: Price,
  held: number,
  kept: number,
  hour = 0,
  fresh = 0,
): number => {
  let read = (n: number) => dollars(tier(price, n), [n, 0, 0, 0])
  let saved = read(held) - read(kept)
  let wrote = dollars(tier(price, kept), [0, kept, 0, 0], hour) +
    dollars(tier(price, fresh), [0, 0, fresh, 0])
  return kept < held && saved > 0 ? Math.ceil(wrote / saved) : Infinity
}

/** The newest requests in a row that went over `above` input tokens, with the
 * lines the next one would send: a prune or a summary since starts the count
 * again. */
export let overs = (entries: Bundle[], above: number): number => {
  let now = pruning(entries)
  let mark = checkpointOf(entries)
  let asks = ordered(entries).filter((b) =>
    kindOf(b) == 'ask' && b[USAGE] && (!mark || seqOf(b) > seqOf(mark))
  )
  let under = asks.findLastIndex((b) =>
    promptTokens(b[USAGE] as Usage) <= above ||
    ((b[ASK] as Comp).pruning ?? undefined) !== now
  )
  return asks.length - 1 - under
}

/** Where a session stands by its model's long-context line: the line, what it
 * holds, how many times the input rate a request over it pays, and what it
 * would keep with the requests that make that pay, where it has marked any
 * line to leave. */
export type Line = {
  above: number
  held: number
  times: number
  kept?: number
  pays?: number
}

let count = (n: number) => Math.round(n).toLocaleString('en-US')

/** The meter's words for it: no dollars, so any host can say them. */
/// lineText({ above: 272_000, held: 280_000, times: 2, kept: 90_000, pays: 5 }) -> 'a request over 272,000 input tokens is billed whole at 2 times the input rate, and this context is 8,000 over; what you marked would leave 90,000 tokens, and pruning now pays after 5 more requests'
/// lineText({ above: 272_000, held: 260_000, times: 2 }) -> 'a request over 272,000 input tokens is billed whole at 2 times the input rate, and this context is 12,000 under; nothing is marked to leave it, so mark what you have finished with (drop, summarize)'
export let lineText = (l: Line): string =>
  `a request over ${count(l.above)} input tokens is billed whole at ${
    Number(l.times.toPrecision(2))
  } times the input rate, and this context is ${
    count(Math.abs(l.held - l.above))
  } ${l.held > l.above ? 'over' : 'under'}; ` +
  (l.kept == null
    ? 'nothing is marked to leave it, so mark what you have finished with (drop, summarize)'
    : `what you marked would leave ${count(l.kept)} tokens, and pruning now ${
      Number.isFinite(l.pays)
        ? `pays after ${count(l.pays!)} more request${l.pays == 1 ? '' : 's'}`
        : 'would not pay'
    }`)
