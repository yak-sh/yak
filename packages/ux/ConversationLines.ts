import { createElement as h, type ReactNode } from 'react'
import { Transcript } from '@yaks/ui/parts'
import { relative } from '@yaks/ui/relative'
import { useNow } from '@yaks/ui/Time'

/** The moment an item entered a conversation. */
export type Timed = { at?: string }
/** How a row stands: `hidden`, a line folded away in a closed fold, keeps its
 * place in the list undrawn (`data-folded`, @yaks/ui Transcript). */
export type RowAs = { hidden?: boolean }
export type DatedRow<L extends Timed> = (
  line: L,
  divider?: ReactNode,
  as?: RowAs,
) => ReactNode

/** Draw a divider at the start of each run with the same displayed age. */
export let datedRows = <L extends Timed>(
  lines: L[],
  row: DatedRow<L>,
  now: number,
  after?: string,
): ReactNode[] => {
  let previous = relative(after, now)
  return lines.map((line) => {
    let age = relative(line.at, now)
    let divider = age && age != previous
      ? h(Transcript.Divider, {}, h(Transcript.When, { at: line.at, now }))
      : undefined
    if (age) previous = age
    return row(line, divider)
  })
}

/** A nested transcript uses the same clock and dividers as the conversation. */
export let DatedRows = <L extends Timed>(
  { lines, row, after }: { lines: L[]; row: DatedRow<L>; after?: string },
): ReactNode[] => datedRows(lines, row, useNow(), after)

/** Adjacent activity can share one fold, with other lines as boundaries. */
export let activityRuns = <L>(
  lines: L[],
  activity: (line: L) => boolean,
): L[][] => {
  let runs: L[][] = []
  for (let line of lines) {
    let last = runs.at(-1)
    if (last && activity(last[0]) && activity(line)) last.push(line)
    else runs.push([line])
  }
  return runs
}
