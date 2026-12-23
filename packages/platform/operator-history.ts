/**
 * What operator_read reads of a space's Operator, asked of its store's
 * `/query` (yaks.app's operator-api.ts): `operatorHistory{space, task, …}`,
 * answered with one row holding the newest work, or the one task or
 * conversation named. The platform's admin may read anyone's, which is
 * audited, so only the kernel may ask.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'

/** What is asked: the newest work, or `task` (a task, a conversation or any
 * line of one), back from `before` or on from the time `since`, with what its
 * model was told where `context`. */
export type HistoryAsked = {
  space: string
  task?: string
  before?: string
  since?: string
  context?: boolean
}

/** What it is answered with; `missing` says why there is nothing to read. */
export type OperatorRead = {
  tasks?: Bundle[]
  conversations?: Bundle[]
  task?: Bundle
  comments?: Bundle[]
  sessions?: Bundle[]
  entries?: Bundle[]
  earlier?: { count: number; before: string }
  waiting?: Bundle[]
  wakes?: Bundle[]
  subscriptions?: Bundle[]
  missing?: { summary: string; detail: string }
}

const HEAD = '.operatorHistory.space='
const WORDS = ['space', 'task', 'before', 'since']

/** The line that asks it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * for (
 *   let asked of [
 *     { space: 's1' },
 *     { space: 's1', task: 'T-12', since: '2026-12-23T22:00:00.000Z' },
 *     { space: 's1', task: 't1', before: 'e1', context: true },
 *   ]
 * ) equal(historyAsked(operatorHistory(asked)), asked)
 * equal(historyAsked('.task'), undefined)
 * ```
 */
export let operatorHistory = (
  { space, task, before, since, context }: HistoryAsked,
): string =>
  stringify(and(
    ...Object.entries({ space, task, before, since }).flatMap(([k, v]) =>
      v ? [eq(`operatorHistory.${k}`, v)] : []
    ),
    ...context ? [eq('operatorHistory.context', 'true')] : [],
  ))

/** What an `operatorHistory` line asks, or undefined for another line. */
export let historyAsked = (text: string): HistoryAsked | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  return Object.fromEntries(
    parse(text).clauses.flatMap((c): [string, unknown][] => {
      if (c.kind != 'pred' || c.path[0] != 'operatorHistory') return []
      let raw = (c.value as { raw?: string } | null)?.raw
      if (raw == null) return []
      if (c.path[1] == 'context') {
        return raw == 'true' ? [['context', true]] : []
      }
      return WORDS.includes(c.path[1]) ? [[c.path[1], raw]] : []
    }),
  ) as HistoryAsked
}

/** The row it is answered with. */
export let historyRow = (asked: HistoryAsked, read: OperatorRead): Bundle => ({
  entity: { eid: derivedEid(operatorHistory(asked)) },
  operatorHistory: { space: asked.space, read },
})

/** What was read, off that row. */
export let historyOf = (rows: Bundle[]): OperatorRead | undefined =>
  (rows.find((r) => r.operatorHistory)?.operatorHistory as
    | { read: OperatorRead }
    | undefined)?.read
