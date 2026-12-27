/**
 * Which repairs a space's Operator is working on, asked of its store's
 * `/query` (yaks.app's operator-api.ts): `operatorRepairs{space, ids}`,
 * answered with one row holding those underway (./operator-wait.ts
 * `activeRepairs`). A repair counts whoever it runs for, so only the kernel
 * may ask, for the apps a member may see.
 *
 * And whether an app's repair task is over, as its space's tracker says
 * ({@link repairStands}).
 *
 * @module
 */
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, list, parse, stringify } from '@yaks/query/core'
import { reopened } from '@yaks/session/conversation-task'
import { breakTask } from './task-rows.ts'

/** What is asked: the space, and the repairs' requests. */
export type Repairing = { space: string; ids: string[] }

const HEAD = '.operatorRepairs.space='

/** The line that asks it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * for (let ids of [['r1'], ['r1', 'r2']]) {
 *   let asked = { space: 's1', ids }
 *   equal(repairingAsked(operatorRepairs(asked)), asked)
 * }
 * equal(repairingAsked('.task'), undefined)
 * equal(repairingAsked('.operatorRepairs.space=s1&.task'), undefined)
 * ```
 */
export let operatorRepairs = ({ space, ids }: Repairing): string =>
  stringify(and(
    eq('operatorRepairs.space', space),
    eq('operatorRepairs.ids', list(...ids)),
  ))

type Said = { raw?: string; items?: Said[] }

/** What an `operatorRepairs` line asks, or undefined for any other line. */
export let repairingAsked = (text: string): Repairing | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let [space, ids, ...rest] = parse(text).clauses.map((c) => {
    if (c.kind != 'pred' || c.path[0] != 'operatorRepairs') return []
    let value = c.value as Said | null
    return (value?.items ?? [value]).flatMap((v) => v?.raw ?? [])
  })
  if (space?.length != 1 || !ids?.length || rest.length) return undefined
  let asked = { space: space[0], ids }
  return operatorRepairs(asked) == text ? asked : undefined
}

/** The row it is answered with. */
export let repairingRow = (asked: Repairing, underway: string[]): Bundle => ({
  entity: { eid: derivedEid(operatorRepairs(asked)) },
  operatorRepairs: { ...asked, underway },
})

/** The repairs underway, off that row. */
export let underwayOf = (rows: Bundle[]): string[] =>
  (rows.find((r) => r.operatorRepairs)?.operatorRepairs as
    | { underway: string[] }
    | undefined)?.underway ?? []

/** Marks an app's repair task done once the app has no unresolved error, and
 * open again while it has one. A task already so, or an app never repaired,
 * is left alone. It starts no turn. */
export let repairStands = async (
  g: Pick<Graph, 'get' | 'apply'>,
  app: string,
  open: boolean,
): Promise<void> => {
  let task = breakTask(app)
  let [row] = await g.get([task], ['task', 'completed', 'cancelled'])
  if (!row?.task || open == !(row.completed || row.cancelled)) return
  await g.apply(
    [open ? reopened(task) : { entity: { eid: task }, completed: {} }],
    { trusted: true },
  )
}
