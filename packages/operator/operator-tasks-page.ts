/**
 * A space's Tasks page in its Operator store (yaks.app's operator-api.ts):
 *
 * - `operatorTasks{space, item}`, asked through `/query`: the open tasks and
 *   the goals, or with `item` one entity and the conversation about it. It is
 *   one line, not the reads it is made of, since those check what the person
 *   may open.
 * - `taskAdd{title}`, written through `/apply` on the id the form chose: a
 *   task filed, and the words that ask for it sent. The same id and title file
 *   one task however often they are written.
 *
 * A viewer of the space may ask and write these two there.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'

/** What the page asks: the space, and the entity it opens, if one. */
export type TasksAsked = { space: string; item?: string }

/** One entity as the page opens it, and the conversation about it. */
export type TaskDetail = {
  row: Bundle
  conversation?: { request: string; answer?: string }
  /** the person's own words the task came from, oldest first */
  requests?: string[]
  /** the agents that changed something for it, latest first */
  agents?: { agent: string; did: string; at: string; now: boolean }[]
  /** the message of each release made for it, latest first */
  releases?: string[]
}

/** A task the form adds: the id it chose, and what needs doing. */
export type TaskAdding = { id: string; title: string }

/** What an added task became: the request its words are, and the task. */
export type TaskAdded = { request: string; task: string }

const HEAD = '.operatorTasks.space='

/** The page's line.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * for (let asked of [{ space: 's1' }, { space: 's1', item: 't1' }]) {
 *   equal(tasksAsked(operatorTasks(asked)), asked)
 * }
 * equal(tasksAsked('.task'), undefined)
 * equal(tasksAsked('.operatorTasks.space=s1&.task'), undefined)
 * ```
 */
export let operatorTasks = ({ space, item }: TasksAsked): string =>
  stringify(and(
    eq('operatorTasks.space', space),
    ...item == null ? [] : [eq('operatorTasks.item', item)],
  ))

/** What an `operatorTasks` line asks, or undefined for any other line. */
export let tasksAsked = (text: string): TasksAsked | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let [space, item] = parse(text).clauses.map((c) =>
    c.kind == 'pred' ? (c.value as { raw?: string } | null)?.raw : undefined
  )
  if (space == null) return undefined
  let asked = { space, ...item == null ? {} : { item } }
  return operatorTasks(asked) == text ? asked : undefined
}

/** The row the line is answered with: the list's rows, or the entity opened,
 * null where the person may not open it. */
export let tasksRow = (
  asked: TasksAsked,
  found: Bundle[] | TaskDetail | null,
): Bundle => ({
  entity: { eid: derivedEid(operatorTasks(asked)) },
  operatorTasks: {
    ...asked,
    ...Array.isArray(found) ? { rows: found } : { detail: found },
  },
})

let answer = (rows: Bundle[]) =>
  rows.find((r) => r.operatorTasks)?.operatorTasks as
    | { rows?: Bundle[]; detail?: TaskDetail | null }
    | undefined

/** The list, off that row. */
export let tasksOf = (rows: Bundle[]): Bundle[] => answer(rows)?.rows ?? []

/** The entity opened, off that row. */
export let detailOf = (rows: Bundle[]): TaskDetail | null =>
  answer(rows)?.detail ?? null

/** The write that adds a task.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let add = { id: 'a1', title: 'Print the bulletin' }
 * equal(addAsked([taskAdd(add)]), add)
 * equal(addAsked([taskAdd(add), taskAdd(add)]), undefined)
 * equal(addAsked([{ ...taskAdd(add), doc: {} }]), undefined)
 * ```
 */
export let taskAdd = ({ id, title }: TaskAdding): Bundle => ({
  entity: { eid: id },
  taskAdd: { title },
})

/** What `bundles` add, when they are one task and nothing else. */
export let addAsked = (bundles: Bundle[]): TaskAdding | undefined => {
  let [b, ...rest] = bundles
  let title = (b?.taskAdd as { title?: unknown } | undefined)?.title
  return !rest.length && b?.entity?.eid && typeof title == 'string' &&
      Object.keys(b).every((k) => k == 'entity' || k == 'taskAdd')
    ? { id: b.entity.eid, title }
    : undefined
}

/** The row an added task is answered with. */
export let addedRow = (id: string, added: TaskAdded): Bundle => ({
  entity: { eid: id },
  taskAdd: added,
})

/** What the task became, off that row. */
export let addedOf = ([row]: Bundle[]): TaskAdded => row.taskAdd as TaskAdded
