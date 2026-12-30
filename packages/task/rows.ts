/**
 * How a row of the graph reads on a Tasks page (./page.ts): its title, what
 * kind of work it is, where it stands and whether it needs the person.
 *
 * @module
 */
import type { Bundle, Comp } from '@yaks/graph'
import { isProposal } from './proposal.ts'
import { stateOf } from './words.ts'

/** What tasks are grouped under, such as an app or a project. `also` holds the
 * other names a task may be filed under it by. */
export type TaskGroup = {
  eid: string
  title: string
  slug?: string
  also?: string[]
}

/** One line of a Tasks page. */
export type TaskItem = {
  eid: string
  title: string
  kind:
    | 'task'
    | 'goal'
    | 'decision'
    | 'memory'
    | 'message'
    | 'comment'
    | 'doc'
  state?: string
  domains?: string[]
  needs?: boolean
  /** an idea nobody has accepted yet */
  proposed?: boolean
}

/** A component of a row, where it has it. */
export let taskPart = (row: Bundle, name: string): Comp | undefined =>
  row[name] as Comp | undefined

/** A value, where it is text. */
export let taskWord = (value: unknown): string | undefined =>
  typeof value == 'string' ? value : undefined

/** What a row is on a Tasks page `person` opens, or undefined where it is
 * nothing one lists: a question asked of someone else, or no work at all. */
export let taskItem = (row: Bundle, person: string): TaskItem | undefined => {
  let eid = row.entity.eid
  let filed = taskPart(row, 'filed')
  let doc = taskPart(row, 'doc')
  let title = taskWord(doc?.title)
  if (row.decision) {
    let asked = filed?.assignee
    if (asked && asked != person) return
    return {
      eid,
      title: title || taskWord(taskPart(row, 'decision')?.question) ||
        'Decision',
      kind: 'decision',
      needs: asked == person && !row.decided && !row.cancelled &&
        !row.completed,
    }
  }
  if (row.goal) return { eid, title: title || 'Goal', kind: 'goal' }
  if (row.memory) return { eid, title: title || 'Memory', kind: 'memory' }
  if (row.comment) return { eid, title: title || 'Comment', kind: 'comment' }
  if (row.entry && row.content) {
    return { eid, title: title || 'Earlier message', kind: 'message' }
  }
  if (!row.task) return
  let status = taskPart(row, 'task')?.status
  // Work an agent has not named yet is told apart by whose it is.
  let agent = taskWord(taskPart(row, 'relayed')?.agent)
  let proposed = isProposal(row)
  let needs = !proposed && filed?.assignee == person &&
    (status == 'open' || status == 'wip')
  return {
    eid,
    title: title || (agent ? `Unnamed work by ${agent}` : 'Task'),
    kind: 'task',
    state: stateOf(taskWord(status), !!row.blocked, proposed),
    domains: [
      filed?.domain,
      taskPart(row, 'session_change')?.target,
      filed?.project,
    ].flatMap((v) => taskWord(v) ?? []),
    needs,
    ...(proposed ? { proposed } : {}),
  }
}

/** What a row that is no work reads as where its own link opens it (a part
 * said in words links any entity): its title alone. A question is only ever
 * what `taskItem` makes of it. */
export let docItem = (row: Bundle): TaskItem | undefined => {
  let title = taskWord(taskPart(row, 'doc')?.title)
  return row.decision || !title
    ? undefined
    : { eid: row.entity.eid, title, kind: 'doc' }
}

/** Tasks under the group each is filed in, in the groups' order, then the rest
 * under `rest`. */
export let grouped = (
  tasks: TaskItem[],
  apps: TaskGroup[],
  rest = 'Other tasks',
): (readonly [string, TaskItem[]])[] => {
  let names = new Map(
    apps.flatMap((app) =>
      [app.eid, app.slug, ...app.also ?? []].flatMap((key) =>
        key ? [[key, app] as const] : []
      )
    ),
  )
  let groups = new Map<TaskGroup | undefined, TaskItem[]>()
  for (let task of tasks) {
    let at = [task.eid, ...task.domains ?? []].map((key) => names.get(key))
      .find(Boolean)
    groups.set(at, [...groups.get(at) ?? [], task])
  }
  return [
    ...apps.flatMap((app) =>
      groups.has(app)
        ? [[app.title || app.slug || '', groups.get(app)!] as const]
        : []
    ),
    ...groups.has(undefined) ? [[rest, groups.get(undefined)!] as const] : [],
  ]
}
