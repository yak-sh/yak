import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

export let breakTask = (app: string): string =>
  derivedEid('operator-task|error|' + app)

/** The task used as the anchor of a standalone Operator conversation. */
export let conversationTask = (session: string): string =>
  derivedEid('operator-chat|' + session)

export type TaskApp = { eid: string; slug: string; title: string }
export type TaskItem = {
  eid: string
  title: string
  kind: 'task' | 'goal' | 'decision' | 'memory' | 'message' | 'comment'
  state?: string
  domains?: string[]
  needs?: boolean
}

export let taskPart = (row: Bundle, name: string): Comp | undefined =>
  row[name] as Comp | undefined
export let taskWord = (value: unknown): string | undefined =>
  typeof value == 'string' ? value : undefined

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
  let needs = filed?.assignee == person && (status == 'open' || status == 'wip')
  return {
    eid,
    title: title || (agent ? `Unnamed work by ${agent}` : 'Task'),
    kind: 'task',
    state: row.blocked && (status == 'open' || status == 'wip')
      ? 'Blocked'
      : status == 'wip'
      ? 'In progress'
      : status == 'done'
      ? 'Done'
      : status == 'cancelled'
      ? 'Cancelled'
      : 'Open',
    domains: [
      filed?.domain,
      taskPart(row, 'session_change')?.target,
      filed?.project,
    ].flatMap((v) => taskWord(v) ?? []),
    needs,
  }
}

export let grouped = (
  tasks: TaskItem[],
  apps: TaskApp[],
): (readonly [string, TaskItem[]])[] => {
  let names = new Map(
    apps.flatMap((app) =>
      [app.eid, app.slug, breakTask(app.eid)].map((key) => [key, app] as const)
    ),
  )
  let groups = Map.groupBy(
    tasks,
    (task) =>
      [task.eid, ...task.domains ?? []].map((key) => names.get(key)).find(
        Boolean,
      ),
  )
  return [
    ...apps.flatMap((app) =>
      groups.has(app)
        ? [[app.title || app.slug, groups.get(app)!] as const]
        : []
    ),
    ...groups.has(undefined)
      ? [['Space tasks', groups.get(undefined)!] as const]
      : [],
  ]
}
