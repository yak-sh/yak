// What a turn tells its model about itself, in one line beside the
// transcript: how much of its context window the last request filled, as the
// provider counted it, and what the session has spent. With it the model can
// choose for itself to fork, script or drop before compaction must.

import type { Bundle, Comp } from '@yaks/graph'
import { USAGE } from '@yaks/model/vocab'
import { kindOf, seqOf } from './state.ts'
import { checkpointOf } from './pruning.ts'

/** A turn's figures: the input tokens its provider counted for the newest
 * request since the last checkpoint (none before one is counted), the
 * model's window in tokens, the context past which the oldest lines are
 * summarized (none without a summarizer), and the session's spend in dollars
 * (none where no request records a cost). */
export type Figures = {
  context?: number
  window: number
  summary?: number
  spent?: number
}

let counted = (b: Bundle) =>
  Number((b[USAGE] as Comp | undefined)?.input_tokens)

/** The tokens the provider counted for the newest request since the last
 * checkpoint: a request before it held what the summary replaced. */
export let contextOf = (entries: Bundle[]): number | undefined => {
  let mark = checkpointOf(entries)
  let ask = entries.findLast((b) =>
    kindOf(b) == 'ask' && counted(b) > 0 && (!mark || seqOf(b) > seqOf(mark))
  )
  return ask && counted(ask)
}

let count = (n: number) => Math.round(n).toLocaleString('en-US')

/** Dollars to the cent, and a smaller sum to two significant figures. */
/// money(1.234) -> '$1.23'
/// money(0.00314) -> '$0.0031'
/// money(0) -> '$0.00'
export let money = (n: number): string =>
  n >= 0.01 || n == 0 ? `$${n.toFixed(2)}` : `$${Number(n.toPrecision(2))}`

/** The context clause, the summary clause, the spend clause, then whatever
 * the host adds. */
/// meterLine({ context: 41_203, window: 200_000, spent: 0.4213 })
///   -> 'Meter: the last request held 41,203 of a 200,000-token context window (21%); this session has spent $0.42.'
/// meterLine({ window: 200_000, summary: 100_000 }, ['10% of the budget is left'])
///   -> 'Meter: a 200,000-token context window, not yet counted; the oldest lines are summarized past 100,000 tokens; 10% of the budget is left.'
export let meterLine = (f: Figures, more: string[] = []): string =>
  'Meter: ' + [
    f.context == null
      ? `a ${count(f.window)}-token context window, not yet counted`
      : `the last request held ${count(f.context)} of a ${
        count(f.window)
      }-token context window (${Math.round((f.context / f.window) * 100)}%)`,
    ...f.summary == null
      ? []
      : [`the oldest lines are summarized past ${count(f.summary)} tokens`],
    ...f.spent == null ? [] : [`this session has spent ${money(f.spent)}`],
    ...more,
  ].join('; ') + '.'
