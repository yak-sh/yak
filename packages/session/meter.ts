// What a turn tells its model about itself, in one line beside the
// transcript: how much of its context window the last request filled, as the
// provider counted it, and what the session has spent. With it the model can
// choose for itself to fork, script or drop before compaction must, and,
// where its account runs over its weekly pace, finish rather than widen, and
// commit and hand off before it is held.

import type { Bundle } from '@yaks/graph'
import {
  contextTokens,
  type Price,
  tier,
  USAGE,
  type Usage,
} from '@yaks/model/vocab'
import type { TreeMeter } from './tree-meter.ts'
import { kindOf, seqOf } from './state.ts'
import { checkpointOf } from './pruning.ts'
import { type Line, lineText } from './long.ts'

/** An account running over its weekly pace or near a limit: its name, the
 * points over pace (0 where it is not), and the points `left` before the
 * session is held (@yaks/model/route `leeway`); `waited` where a person is
 * waiting on its work, which pace does not hold. */
export type Over = {
  account: string
  points: number
  left?: number
  waited?: boolean
}

/** Fewer points left than this, and a session is told to hand off: enough to
 * commit and write down what is left while its prompt cache is warm. */
export const NEAR = 5

let overText = ({ account, points, left, waited }: Over): string[] => [
  ...points > 0
    ? [
      `this session runs on ${account}, ${points} points over its weekly ` +
      'pace, ' + (waited
        ? 'and a person is waiting on this work: carry it through to done'
        : 'and may go on: finish the work in hand, what it was handed ' +
          'included, rather than widen it'),
    ]
    : [],
  ...left != null && left < NEAR
    ? [
      `${account} has about ${left} points left before this session is held, ` +
      'so commit what is done and hand off the rest now, while its context ' +
      'is cached',
    ]
    : [],
]

/** A turn's figures: the context its provider counted for the newest
 * request since the last checkpoint (none before one is counted), the
 * model's window in tokens, the context past which the oldest lines are
 * summarized (none without a summarizer), the session's spend in dollars
 * (none where no request records a cost), where it stands by the model's
 * long-context line (./long.ts; none far under it), and how far over its
 * weekly pace the account the step runs on is, or how near a limit (none
 * under pace with room). */
export type Figures = {
  context?: number
  window: number
  summary?: number
  spent?: number
  line?: Line
  over?: Over
}

/** How full an ask left its model's context, as its provider counted it. */
export let counted = (ask: Bundle): number =>
  contextTokens(ask[USAGE] as Usage | undefined) ?? 0

/** The context the provider counted for the newest request since the last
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

/** A `spend_alert`'s amount, as it is said. */
/// amountText({ dollars: 5 }) -> '$5.00'
/// amountText({ points: 2.5 }) -> '2.5 plan points'
export let amountText = (a: { dollars?: unknown; points?: unknown }): string =>
  a.points != null
    ? `${Number(a.points)} plan points`
    : money(Number(a.dollars))

/** The context clause, the summary clause, the spend clause, the pace
 * clause, then whatever the host adds. */
/// meterLine({ context: 41_203, window: 200_000, spent: 0.4213 })
///   -> 'Meter: the last request held 41,203 of a 200,000-token context window (21%); this session has spent $0.42.'
/// meterLine({ window: 200_000, summary: 100_000 }, ['10% of the budget is left'])
///   -> 'Meter: a 200,000-token context window, not yet counted; the oldest lines are summarized past 100,000 tokens; 10% of the budget is left.'
/// meterLine({ window: 200_000, over: { account: '.claude-teams-bob', points: 3.2 } })
///   -> 'Meter: a 200,000-token context window, not yet counted; this session runs on .claude-teams-bob, 3.2 points over its weekly pace, and may go on: finish the work in hand, what it was handed included, rather than widen it.'
/// meterLine({ window: 200_000, over: { account: '.codex', points: 1, waited: true } })
///   -> 'Meter: a 200,000-token context window, not yet counted; this session runs on .codex, 1 points over its weekly pace, and a person is waiting on this work: carry it through to done.'
/// meterLine({ window: 200_000, over: { account: '.codex', points: 0, left: 2 } })
///   -> 'Meter: a 200,000-token context window, not yet counted; .codex has about 2 points left before this session is held, so commit what is done and hand off the rest now, while its context is cached.'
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
    ...f.line ? [lineText(f.line)] : [],
    ...f.over ? overText(f.over) : [],
    ...more,
  ].join('; ') + '.'

/** Model prices are dollars per million tokens, not subscription points. */
export let ratesLine = (price: Price | undefined, output?: number): string => {
  let rates = (p: Price) =>
    [
      `${money(p.input)} input / ${money(p.output)} output`,
      ...p.cached == null ? [] : [`${money(p.cached)} cache read`],
      ...p.cache_write == null ? [] : [`${money(p.cache_write)} cache write`],
    ].join(', ')
  return [
    output && `output limit ${count(output)} tokens`,
    price && `API price per million tokens: ${rates(price)}`,
    price?.long &&
    `over ${count(price.long.above)} input tokens: ${
      rates(tier(price, price.long.above + 1))
    } per million`,
  ].filter(Boolean).join('; ')
}

let goal =
  'Budget goal: get more done per token and keep background usage near zero. Delegate when the work saved justifies the extra cost.'

let points = (n: number) => Number(n.toPrecision(3)).toString()
let spend = (s: TreeMeter['own']) =>
  s.dollars == null ? 'cost unrecorded' : money(s.dollars)

let planLine = (p: NonNullable<TreeMeter['plan']>) => {
  let use = p.used == null
    ? 'weekly pace unavailable'
    : `${points(p.used)} points used; weekly pace ${points(p.paced!)} points${
      p.reset
        ? `, and a reset held until ${p.reset} is one more week of room, so spending toward 100 is on pace`
        : ''
    }`
  let cost = p.points == null
    ? 'tree plan spend unavailable'
    : `tree used an estimated ${
      points(p.points)
    } points this week (Haiku 5.5 output estimate${
      p.other ? '; other requests not estimated' : ''
    })`
  return `${p.account}: ${use}; ${cost}.`
}

/** The tree and goal stay beside the turn, not in the inherited transcript. */
export let treeLine = (t: TreeMeter): string =>
  [
    `Spawn tree: ${t.path.join(' → ')} (${t.fork ? 'fork, ' : ''}depth ${
      t.path.length - 1
    }); ${t.descendants} descendant${
      t.descendants == 1 ? '' : 's'
    }; subtree spend ${spend(t.total)}.`,
    t.own.latest == null ? '' : `Latest request: ${money(t.own.latest)}.`,
    t.children.length
      ? `Children: ${
        t.children.map((c) =>
          `${c.id}: ${spend(c.own)}${
            c.spread ? ` (${spend(c.spend)} with descendants)` : ''
          }`
        ).join('; ')
      }.`
      : '',
    t.alerts?.length
      ? `Set on this tree: ${
        t.alerts.map((a) =>
          `${a.stop ? 'hard limit' : 'alert'} ${a.amount} on ${a.id}${
            a.reached ? ' (reached)' : ''
          }`
        ).join('; ')
      }.`
      : '',
    t.plan ? planLine(t.plan) : '',
    goal,
  ].filter(Boolean).join('\n')
