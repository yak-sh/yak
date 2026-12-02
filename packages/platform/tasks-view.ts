import { createElement as h, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Rows } from '@yaks/ui/Rows'
import { State } from '@yaks/ui/State'
import { entityLink } from '@yaks/ux/entity-popup'
import { markdown } from '@yaks/session/prose'
import type { Bundle } from '@yaks/graph'
import type { Choice } from '@yaks/task'
import { chatPath, talkPath, taskEntityPath } from './routes.ts'
import { updateAnchor } from './update-rows.ts'
import {
  grouped,
  type TaskApp,
  type TaskItem,
  taskItem,
  taskPart as part,
  taskTitleLimit,
  taskWord as word,
} from './task-rows.ts'

let section = (space: string, title: string, items: TaskItem[]) =>
  h(
    Card,
    { key: title },
    h(Card.Head, null, h(Card.Title, { as: 'h2' }, title)),
    h(
      Rows,
      { as: 'ul' },
      items.map((item) =>
        h(
          Rows.Item,
          { as: 'li', key: item.eid },
          h(
            Rows.Main,
            null,
            h(
              Rows.Name,
              null,
              h(
                Rows.Open,
                entityLink(taskEntityPath(space, item.eid)),
                item.title,
              ),
            ),
          ),
          item.state ? h(State, null, item.state) : null,
        )
      ),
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
        'aria-label': 'Task title',
        placeholder: 'What needs doing?',
        defaultValue: draft.title,
        maxLength: taskTitleLimit,
        required: true,
      }),
      h(Button, { type: 'submit', mod: 'go' }, 'Add task'),
    ),
    draft.error ? h(Form.Hint, { role: 'alert' }, draft.error) : null,
  )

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
    needs.length ? section(space, 'Needs you', needs) : null,
    goals.length ? section(space, 'Goals', goals) : null,
    draft ? add(space, draft) : null,
    ...tasks.map(([title, tasks]) => section(space, title, tasks)),
    !needs.length && !tasks.length
      ? h(Rows.Note, null, 'No open tasks.')
      : null,
  ]
}

/** The same detail appears in a popup and when opened at its own address. */
export let taskDetail = (
  space: string,
  row: Bundle,
  item: TaskItem,
  conversation?: { request: string; answer?: string },
  canChat = true,
): ReactNode[] => {
  let decision = part(row, 'decision')
  let question = word(decision?.question)
  let body = word(part(row, 'doc')?.body) ?? word(part(row, 'content')?.body)
  let choices = (decision?.choices ?? []) as Choice[]
  let chosen = word(part(row, 'decided')?.choice)
  let blocked = word(part(row, 'blocked')?.on)
  return [
    item.state ? h(State, null, item.state) : null,
    question && question != item.title ? markdown(question) : null,
    body && body != item.title ? markdown(body) : null,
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
    item.kind == 'decision' && item.needs && canChat
      ? h('a', {
        href: `${talkPath('updates', space)}#${updateAnchor(item.eid)}`,
      }, 'Answer in Updates')
      : null,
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
