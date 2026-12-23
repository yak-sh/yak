/**
 * What a space's Operator asked of people and nobody answered, listed and
 * settled through its store (yaks.app's operator-api.ts): `/query` answers
 * the line with a row for each, `operatorOpen{…}`, and `cancelled{reason}`
 * written on them through `/apply` settles them (./operator-settle.ts). Only
 * the kernel asks either.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { eq, parse, stringify } from '@yaks/query/core'
import type { Open } from './operator-settle.ts'

const HEAD = '.operatorOpen.space='

/** The line that lists them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(openAsked(operatorOpen('s1')), 's1')
 * equal(openAsked(operatorOpen('s1') + '&.task'), undefined)
 * equal(openAsked('.task'), undefined)
 * ```
 */
export let operatorOpen = (space: string): string =>
  stringify(eq('operatorOpen.space', space))

/** The space an `operatorOpen` line asks of, or undefined for another line. */
export let openAsked = (text: string): string | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let [c] = parse(text).clauses
  let space = c?.kind == 'pred'
    ? (c.value as { raw?: string } | null)?.raw
    : undefined
  return space && operatorOpen(space) == text ? space : undefined
}

/** The row one is answered with. */
export let openRow = (space: string, { eid, ...open }: Open): Bundle => ({
  entity: { eid },
  operatorOpen: { space, ...open },
})

/** What those rows say.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let open = { eid: 'd1', kind: 'decision' as const, say: 'Paint it?', approvers: ['ada'] }
 * equal(opensOf([openRow('s1', open)]), [open])
 * ```
 */
export let opensOf = (rows: Bundle[]): Open[] =>
  rows.flatMap((r) => {
    if (!r.operatorOpen) return []
    let { space: _, ...open } = r.operatorOpen as Omit<Open, 'eid'> & {
      space: string
    }
    return [{ eid: r.entity.eid, ...open }]
  })

/** The write that settles `ids` for `reason`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let settling = { ids: ['d1', 'd2'], reason: 'Done by phone.' }
 * equal(settleAsked(operatorSettle(settling)), settling)
 * equal(settleAsked([{ entity: { eid: 'd1' }, cancelled: {} }]), undefined)
 * equal(settleAsked([]), undefined)
 * ```
 */
export let operatorSettle = (
  { ids, reason }: { ids: string[]; reason: string },
): Bundle[] => ids.map((eid) => ({ entity: { eid }, cancelled: { reason } }))

/** What `bundles` settle, when that is all they do, for one reason. */
export let settleAsked = (
  bundles: Bundle[],
): { ids: string[]; reason: string } | undefined => {
  let reasonOf = (b: Bundle) =>
    (b.cancelled as { reason?: unknown } | undefined)?.reason
  let reason = bundles[0] && reasonOf(bundles[0])
  return typeof reason == 'string' && reason.trim() &&
      bundles.every((b) =>
        b.entity?.eid && reasonOf(b) == reason &&
        Object.keys(b).every((k) => k == 'entity' || k == 'cancelled')
      )
    ? { ids: bundles.map((b) => b.entity.eid), reason }
    : undefined
}
