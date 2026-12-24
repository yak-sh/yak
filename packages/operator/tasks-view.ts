import { Search } from '@yaks/ui/Search'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Quote } from '@yaks/ui/parts'
import { Rows } from '@yaks/ui/Rows'
import { State } from '@yaks/ui/State'
import { entityLink } from '@yaks/ux/entity-popup'
import { type Actions, menuOf, MoreMenu } from '@yaks/ux/context-menu'
import { markdown } from '@yaks/ui/prose'
import type { Bundle } from '@yaks/graph'
import type { Choice } from '@yaks/task'
import { ago } from '@yaks/session/changes'
import type { TaskDetail } from './operator-tasks-page.ts'
import { chatPath, talkPath, taskEntityPath } from '@yaks/platform/routes'
import { updateAnchor } from '@yaks/dashboard/update-rows'
import {
  grouped,
  type TaskApp,
  type TaskItem,
  taskItem,
  taskPart as part,
  taskWord as word,
} from './task-rows.ts'

/** What can be done with a task, goal or decision on the Tasks page,
 * declared once: its row's link, its menu (a right-click, a long press:
 * @yaks/ux context-menu) and its detail's links are drawn from it. Open it;
 * answer a decision waiting on the person in Updates, where `canChat`. */
export let taskActions = (
  space: string,
  item: TaskItem,
  canChat = true,
): Actions => ({
  open: { label: 'Open', href: taskEntityPath(space, item.eid) },
  copy: { label: 'Copy link', link: taskEntityPath(space, item.eid) },
  answer: item.kind == 'decision' && item.needs && canChat
    ? {
      label: 'Answer in Updates',
      href: `${talkPath('updates', space)}#${updateAnchor(item.eid)}`,
    }
    : undefined,
})

// The id of the menu of the task `eid`.
let menuId = (eid: string) => `task-menu-${eid}`

// One row: its link opens the task over the page, its menu (a right-click,
// its ⋯) what else.
let row = (space: string, item: TaskItem, group: string) => {
  let actions = taskActions(space, item)
  let menu = menuId(item.eid)
  return h(
    Rows.Item,
    {
      as: 'li',
      key: item.eid,
      ...menuOf(menu),
      'data-search-text': [group, item.title, item.state].join(' '),
    },
    h(
      Rows.Main,
      null,
      h(
        Rows.Name,
        null,
        h(Rows.Open, entityLink(actions.open!.href!), item.title),
      ),
    ),
    item.state ? h(Rows.Status, null, h(State, null, item.state)) : null,
    h(
      Rows.Actions,
      { mod: 'compact' },
      // A long press on its link is the phone's menu for a link; its ⋯ is
      // the row's own.
      h(MoreMenu, {
        id: menu,
        label: `More for ${item.title}`,
        entity: { eid: item.eid, title: item.title, space },
        actions,
      }),
    ),
  )
}

let section = (space: string, title: string, items: TaskItem[]) =>
  h(
    Card,
    { key: title, title, 'data-tasks': '' },
    h(
      Rows,
      { as: 'ul' },
      items.map((item) => row(space, item, title)),
    ),
  )

/** One line of work; the task and the conversation are kept together. */
let add = (
  space: string,
  draft: { id: string; title: string; error?: string },
) =>
  h(
    Form,
    { action: talkPath('tasks', space), method: 'post' },
    h(Form.Hidden, { name: 'id', value: draft.id }),
    h(
      Form.Line,
      null,
      h(Field, {
        type: 'text',
        name: 'title',
        'aria-label': 'Task description',
        placeholder: 'What needs doing?',
        defaultValue: draft.title,
        required: true,
      }),
      h(Button, { type: 'submit', mod: 'go' }, 'Add task'),
    ),
    draft.error ? h(Form.Hint, { role: 'alert' }, draft.error) : null,
  )

export let tasksSearch = (): ReactElement<Parameters<typeof Search>[0]> =>
  h(Search, {
    label: 'Search tasks',
    items: '[data-search-text]',
    groups: '[data-tasks]',
  })

export let tasksView = (
  space: string,
  person: string,
  rows: Bundle[],
  apps: TaskApp[],
  draft?: { id: string; title: string; error?: string },
): ReactNode[] => {
  let items = rows.flatMap((row) => taskItem(row, person) ?? [])
  let needs = items.filter((item) => item.needs)
  let goals = items.filter((item) => item.kind == 'goal')
  let tasks = grouped(
    items.filter((item) => item.kind == 'task' && !item.needs),
    apps,
  )
  return [
    section(space, 'Needs you', needs),
    section(space, 'Goals', goals),
    draft ? add(space, draft) : null,
    ...tasks.map(([title, tasks]) => section(space, title, tasks)),
    !needs.length && !tasks.length
      ? h(Rows.Note, null, 'No open tasks.')
      : null,
  ]
}

let listed = (
  title: string,
  lines: { name: string; status?: string }[],
): ReactNode =>
  lines.length
    ? h(
      Card,
      { key: title, title },
      h(
        Rows,
        { as: 'ul' },
        lines.map(({ name, status }, i) =>
          h(
            Rows.Item,
            { key: i, as: 'li' },
            h(Rows.Main, null, h(Rows.Name, null, name)),
            status ? h(Rows.Status, null, status) : null,
          )
        ),
      ),
    )
    : null

/** The same detail appears in a popup and when opened at its own address. */
export let taskDetail = (
  space: string,
  row: Bundle,
  item: TaskItem,
  { conversation, requests = [], agents = [], releases = [] }: Omit<
    TaskDetail,
    'row'
  > = {},
  canChat = true,
): ReactNode[] => {
  let decision = part(row, 'decision')
  let question = word(decision?.question)
  let body = word(part(row, 'doc')?.body) ?? word(part(row, 'content')?.body)
  let choices = (decision?.choices ?? []) as Choice[]
  let chosen = word(part(row, 'decided')?.choice)
  let blocked = word(part(row, 'blocked')?.on)
  let { answer } = taskActions(space, item, canChat)
  return [
    item.state ? h(State, null, item.state) : null,
    question && question != item.title ? markdown(question) : null,
    body && body != item.title ? markdown(body) : null,
    ...requests.map((words, i) =>
      h(Quote, { key: `request-${i}` }, h(Quote.Text, null, words))
    ),
    listed(
      'Agents',
      agents.map(({ agent, now, at }) => ({
        name: agent,
        status: now ? 'Working now' : ago(Date.now() - Date.parse(at)),
      })),
    ),
    listed(
      'Releases',
      releases.map((r) => ({ name: r.trim().split('\n', 1)[0] })),
    ),
    choices.length
      ? h(
        'ul',
        null,
        choices.map((choice) =>
          h(
            'li',
            { key: choice.label },
            h('strong', null, choice.label),
            ' ',
            choice.description,
          )
        ),
      )
      : null,
    chosen ? h('p', null, `Chosen · ${chosen}`) : null,
    blocked ? markdown(blocked) : null,
    answer ? h('a', { href: answer.href }, answer.label) : null,
    conversation && canChat
      ? h(
        'a',
        { href: chatPath(space, conversation.request) },
        'See the conversation',
      )
      : conversation?.answer
      ? markdown(conversation.answer)
      : null,
  ]
}
