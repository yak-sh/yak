/**
 * The Tasks page in a browsing app: the same lists a space's page draws
 * (./page.ts), read from the app's graph through its `io`. The tasks stand
 * under the projects they are filed in, the first ones to take up first.
 *
 * @module
 */
import { cloneElement, createElement as h, type JSX } from 'react'
import { ErrorNotice, Loading } from '@yaks/ui/parts'
import type { Answer, Props, View } from '@yaks/inspect'
import { tasksSearch, tasksView } from './page.ts'
import { taskPart, taskWord } from './rows.ts'

import { asksOf as queries, taskRows } from './queries.ts'
import type { Vocab } from '@yaks/vocab'

export let asksOf = (vocab: Vocab, person?: string): Record<string, string> =>
  queries((name) => !!vocab.comp(name), person)

let PAGE = 'tasks-page'

/** The page's search, for the title bar. */
export let TasksSearch = (): JSX.Element =>
  cloneElement(tasksSearch(), { controls: PAGE })

/** The page: what needs the person, the goals, and the open tasks. */
export let TasksPage = ({ io }: Props): JSX.Element => {
  let person = io.person?.()
  let got = io.ask(asksOf(io.vocab, person))
  let answers: Answer[] = Object.values(got)
  let failed = answers.find((a) => a.error)
  if (failed) return h(ErrorNotice, null, failed.error)
  if (!answers.every((a) => a.ready)) return h(Loading, null, 'Loading tasks…')
  let rows = (name: string) => got[name]?.rows ?? []
  let all = taskRows(rows('needs'), rows('goals'), rows('tasks'))
  let left = (got.count?.count ?? 0) -
    all.filter((b) => b.task && !b.goal).length
  return h(
    'article',
    { id: PAGE },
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

/** The page and its search, as a browsing app registers them. */
export let overviewViews: View[] = [
  { view: 'Tasks.Page', match: true, Render: TasksPage },
  { view: 'Tasks.Search', match: true, Render: TasksSearch },
]
