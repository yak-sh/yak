// What a turn tells its model about itself, in one line beside the
// transcript: how much of its context window the last request filled, as the
// provider counted it, and what the session has spent. With it the model can
// choose for itself to fork, script or drop before compaction must, and,
// where its account runs over its weekly pace, finish rather than widen.

import type { Bundle, Comp } from '@yaks/graph'
import { USAGE } from '@yaks/model/vocab'
import { kindOf, seqOf } from './state.ts'
import { checkpointOf } from './pruning.ts'

/** An account running over its weekly pace: its name and the points. */
export type Over = { account: string; points: number }

/** A turn's figures: the input tokens its provider counted for the newest
 * request since the last checkpoint (none before one is counted), the
 * model's window in tokens, the context past which the oldest lines are
 * summarized (none without a summarizer), the session's spend in dollars
 * (none where no request records a cost), and how far over its weekly pace
 * the account the step runs on is (none under it). */
export type Figures = {
  context?: number
  window: number
  summary?: number
  spent?: number
  over?: Over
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

/** The context clause, the summary clause, the spend clause, the pace
 * clause, then whatever the host adds. */
/// meterLine({ context: 41_203, window: 200_000, spent: 0.4213 })
///   -> 'Meter: the last request held 41,203 of a 200,000-token context window (21%); this session has spent $0.42.'
/// meterLine({ window: 200_000, summary: 100_000 }, ['10% of the budget is left'])
///   -> 'Meter: a 200,000-token context window, not yet counted; the oldest lines are summarized past 100,000 tokens; 10% of the budget is left.'
/// meterLine({ window: 200_000, over: { account: '.claude-teams-bob', points: 3.2 } })
///   -> 'Meter: a 200,000-token context window, not yet counted; this session runs on .claude-teams-bob, 3.2 points over its weekly pace, so finish the work in hand rather than widen it.'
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
    ...f.over
      ? [
        `this session runs on ${f.over.account}, ${f.over.points} points ` +
        'over its weekly pace, so finish the work in hand rather than widen it',
      ]
      : [],
    ...more,
  ].join('; ') + '.'
