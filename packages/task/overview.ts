/**
 * The Tasks page in a browsing app: the same lists a space's page draws
 * (./page.ts), read from the app's graph through its `io`. The tasks stand
 * under the projects they are filed in, the first ones to take up first.
 *
 * @module
 */
import { createElement as h, type JSX } from 'react'
import { ErrorNotice, Loading } from '@yaks/ui/parts'
import type { Answer, Asks, Props, View } from '@yaks/inspect'
import type { Vocab } from '@yaks/vocab'
import { tasksSearch, tasksView } from './page.ts'
import { taskPart, taskWord } from './rows.ts'

/** How many rows each list reads. */
export let LISTED = 100

// Unfinished work, but for questions already answered.
let OPEN = '.task.status=open,wip&(!decision|!decided)'

/** What the page asks of a graph with this vocabulary, for `person`: the
 * lists of a package it does not load are left out. */
export let asksOf = (vocab: Vocab, person?: string): Asks => {
  let filed = !!vocab.comp('filed')
  let shown = ['task', 'doc', 'decision', 'decided', 'blocked', 'filed']
    .filter((name) => vocab.comp(name)).map((name) => `&?${name}`).join('')
  let read = shown + (filed ? '&.order=queue' : '') + `&.limit=${LISTED}`
  return {
    tasks: OPEN + read,
    count: `${OPEN}&.count`,
    ...filed && person
      ? { needs: `${OPEN}&.filed.assignee=${person}${read}` }
      : {},
    ...vocab.comp('goal') ? { goals: `.goal&?doc&.limit=${LISTED}` } : {},
    ...vocab.comp('project') ? { projects: '.project&?doc' } : {},
  }
}

/** The page: what needs the person, the goals, and the open tasks. */
export let TasksPage = ({ io }: Props): JSX.Element => {
  let person = io.person?.()
  let got = io.ask(asksOf(io.vocab, person))
  let answers: Answer[] = Object.values(got)
  let failed = answers.find((a) => a.error)
  if (failed) return h(ErrorNotice, null, failed.error)
  if (!answers.every((a) => a.ready)) return h(Loading, null, 'Loading tasks…')
  let rows = (name: string) => got[name]?.rows ?? []
  let seen = new Set<string>()
  let all = [...rows('needs'), ...rows('goals'), ...rows('tasks')]
    .filter((b) => !seen.has(b.entity.eid) && !!seen.add(b.entity.eid))
  let left = (got.count?.count ?? 0) -
    all.filter((b) => b.task && !b.goal).length
  return h(
    'article',
    { id: 'tasks-page' },
    tasksSearch(),
    ...tasksView(
      { entity: io.link },
      person ?? '',
      all,
      rows('projects').map((b) => ({
        eid: b.entity.eid,
        title: taskWord(taskPart(b, 'doc')?.title) || 'Untitled project',
      })),
      { more: Math.max(0, left) },
    ),
  )
}

/** The page, as a browsing app registers it. */
export let overviewViews: View[] = [
  { view: 'Tasks.Page', match: true, Render: TasksPage },
]
