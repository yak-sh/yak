/**
 * What the platform's admin inspects of a space's Operator, asked of its
 * store's `/query` (yaks.app's operator-api.ts): `operatorInspect{space,
 * read}`, answered with one row holding every person's conversations and work,
 * or what they spent. It reads whoever's, so only the kernel may ask, for the
 * platform's admin.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'
import type { Spending } from '@yaks/spend/ledger'
import type { Worked } from './operator-view.ts'

/** What is asked: the work listed, or the spending, with its receipts
 * (`details`) and from the one conversation `open`. */
export type Inspecting = {
  space: string
  read: 'work' | 'spending'
  details?: boolean
  open?: string
}

/** What it is answered with, by what was read. */
export type Inspected = { work?: Worked[]; spending?: Spending }

const HEAD = '.operatorInspect.space='

/** The line that asks it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let work = { space: 's1', read: 'work' as const }
 * equal(inspectAsked(operatorInspect(work)), work)
 * let spent = { space: 's1', read: 'spending' as const, details: true, open: 'c1' }
 * equal(inspectAsked(operatorInspect(spent)), spent)
 * equal(inspectAsked('.task'), undefined)
 * equal(inspectAsked('.operatorInspect.space=s1'), undefined)
 * ```
 */
export let operatorInspect = (
  { space, read, details, open }: Inspecting,
): string =>
  stringify(and(
    eq('operatorInspect.space', space),
    eq('operatorInspect.read', read),
    ...details ? [eq('operatorInspect.details', 'true')] : [],
    ...open ? [eq('operatorInspect.open', open)] : [],
  ))

/** What an `operatorInspect` line asks, or undefined for any other line. */
export let inspectAsked = (text: string): Inspecting | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let said = Object.fromEntries(
    parse(text).clauses.flatMap((c): [string, string][] => {
      if (c.kind != 'pred' || c.path[0] != 'operatorInspect') return []
      let raw = (c.value as { raw?: string } | null)?.raw
      return raw == null ? [] : [[c.path[1], raw]]
    }),
  )
  let { space, read, details, open } = said
  if (read != 'work' && read != 'spending') return undefined
  let asked: Inspecting = {
    space,
    read,
    ...details ? { details: true } : {},
    ...open ? { open } : {},
  }
  return operatorInspect(asked) == text ? asked : undefined
}

/** The row it is answered with. */
export let inspectRow = (asked: Inspecting, found: Inspected): Bundle => ({
  entity: { eid: derivedEid(operatorInspect(asked)) },
  operatorInspect: { ...asked, ...found },
})

/** What was read, off that row. */
export let inspectedOf = (rows: Bundle[]): Inspected =>
  (rows.find((r) => r.operatorInspect)?.operatorInspect ?? {}) as Inspected
