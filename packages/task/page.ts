/**
 * The Tasks page: what needs the person, the goals, the open tasks under what
 * they are filed in, a search over them, and one task's detail. A host reads
 * the rows, says where the page's links lead (`TaskPaths`) and puts what this
 * draws in its frame.
 *
 * @module
 */
import { Search } from '@yaks/ui/Search'
import type { Making } from '@yaks/ui/parts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Composer } from '@yaks/ui/Composer'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Quote } from '@yaks/ui/parts'
import { Rows } from '@yaks/ui/Rows'
import { State } from '@yaks/ui/State'
import { entityLink } from '@yaks/ux/entity-popup'
import { type Actions, menuOf, MoreMenu } from '@yaks/ux/context-menu'
import { markdown } from '@yaks/ui/prose'
import type { Bundle } from '@yaks/graph'
import { Time } from '@yaks/ui/Time'
import type { Choice } from './decision.ts'
import {
  grouped,
  type TaskGroup,
  type TaskItem,
  taskItem,
  taskPart as part,
  taskWord as word,
} from './rows.ts'

/** Where a host's Tasks page leads. */
export type TaskPaths = {
  /** The space the page is of, for a menu that acts in one. */
  space?: string
  /** One entity's page. */
  entity: (eid: string) => string
  /** Whether that page opens over the one shown (@yaks/ux/entity-popup). */
  popup?: boolean
  /** How a question waiting on the person is answered, for one who may. */
  answer?: {
    /** Where its answer is posted: `choose`, the question, and `choice`. */
    action: string
    /** The page an answer comes back to. */
    back: string
    /** The question's card, which draws what its choices show. */
    card: (eid: string) => string
  }
  /** The conversation a request started, for a person who may open it. */
  chat?: (request: string) => string
  /** Where the form that adds a task posts. */
  add?: string
}

/** One entity as the page opens it, and what is known of the work on it. */
export type TaskDetail = {
  row: Bundle
  conversation?: { request: string; answer?: string }
  /** the person's own words the task came from, oldest first */
  requests?: string[]
  /** the agents that changed something for it, latest first */
  agents?: { agent: string; did: string; at: string; now: boolean }[]
  /** the message of each release made for it, latest first */
  releases?: string[]
  /** its choices show something, such as a picture or a draft */
  shows?: boolean
}

/** A task being written in the page's form, on the id it will have. */
export type TaskDraft = { id: string; title: string; error?: string }

/** What the menu of a task, goal or decision on the Tasks page offers (a
 * right-click, a long press, its ⋯: @yaks/ux context-menu). Opening it and
 * answering it are on its row. */
export let taskActions = (
  paths: TaskPaths,
  item: TaskItem,
): Actions => ({
  copy: { label: 'Copy link', link: paths.entity(item.eid) },
})

// How the person answers this item, where it is a question waiting on them.
let answering = (paths: TaskPaths, item: TaskItem) =>
  item.kind == 'decision' && item.needs ? paths.answer : undefined

// The id of the menu of the task `eid`.
let menuId = (eid: string) => `task-menu-${eid}`

// One row: its link opens the task over the page, as Answer does a question
// waiting on the person; its menu (a right-click, its ⋯) has what else.
let row = (paths: TaskPaths, item: TaskItem, group: string) => {
  let menu = menuId(item.eid)
  let href = paths.entity(item.eid)
  let link = paths.popup ? entityLink(href) : { href }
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
        h(Rows.Open, link, item.title),
      ),
    ),
    item.state ? h(Rows.Status, null, h(State, null, item.state)) : null,
    h(
      Rows.Actions,
      { mod: 'compact' },
      answering(paths, item)
        ? h(
          Button,
          { as: 'a', ...link, 'aria-label': `Answer ${item.title}` },
          'Answer',
        )
        : null,
      // A long press on its link is the phone's menu for a link; its ⋯ is
      // the row's own.
      h(MoreMenu, {
        id: menu,
        label: `More for ${item.title}`,
        entity: { eid: item.eid, title: item.title, space: paths.space },
        actions: taskActions(paths, item),
      }),
    ),
  )
}

let section = (paths: TaskPaths, title: string, items: TaskItem[]) =>
  h(
    Card,
    { key: title, title, 'data-tasks': '' },
    h(
      Rows,
      { as: 'ul' },
      items.map((item) => row(paths, item, title)),
    ),
  )

/** One line of work; the task and the conversation are kept together. */
let add = (
  action: string,
  draft: TaskDraft,
) =>
  h(
    Form,
    { action, method: 'post' },
    h(Form.Hidden, { name: 'id', value: draft.id }),
    h(
      Form.Line,
      null,
      h(Field, {
        id: tasksNew.href.slice(1),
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

/** What the page's title bar offers to make, where it draws the form: the
 * link puts the person in its field. */
export let tasksNew: Making = { label: 'New task', href: '#new-task' }

/** The search that narrows the page's lists. */
export let tasksSearch = (): ReactElement<Parameters<typeof Search>[0]> =>
  h(Search, {
    label: 'Search tasks',
    items: '[data-search-text]',
    groups: '[data-tasks]',
  })

/** The page's lists, of the open work `person` may see. */
export let tasksView = (
  paths: TaskPaths,
  person: string,
  rows: Bundle[],
  groups: TaskGroup[],
  { draft, rest, more }: {
    draft?: TaskDraft
    rest?: string
    /** how many open tasks the rows leave out */
    more?: number
  } = {},
): ReactNode[] => {
  let items = rows.flatMap((row) => taskItem(row, person) ?? [])
  let needs = items.filter((item) => item.needs)
  let goals = items.filter((item) => item.kind == 'goal')
  let tasks = grouped(
    items.filter((item) =>
      item.kind == 'task' && !item.needs && !item.proposed
    ),
    groups,
    rest,
  )
  let proposals = grouped(items.filter((item) => item.proposed), groups, rest)
  return [
    section(paths, 'Needs you', needs),
    section(paths, 'Goals', goals),
    draft && paths.add ? add(paths.add, draft) : null,
    ...tasks.map(([title, tasks]) => section(paths, title, tasks)),
    !needs.length && !tasks.length
      ? h(Rows.Note, null, 'No open tasks.')
      : null,
    more
      ? h(Rows.More, null, `${more.toLocaleString('en-US')} more open tasks`)
      : null,
    ...proposals.map(([title, tasks]) =>
      section(paths, `Proposed · ${title}`, tasks)
    ),
  ]
}

let listed = (
  title: string,
  lines: { name: string; status?: ReactNode }[],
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

// A question's answer: a button for each choice, the one it recommends first
// and filled, and a box for the person's own.
let answerForms = (
  { action, back }: NonNullable<TaskPaths['answer']>,
  eid: string,
  choices: Choice[],
): ReactNode[] => {
  let form = (key: string, ...inner: ReactNode[]) =>
    h(
      Form,
      { key, action, method: 'post' },
      h(Form.Hidden, { name: 'choose', value: eid }),
      h(Form.Hidden, { name: 'back', value: back }),
      ...inner,
    )
  return [
    choices.length
      ? form(
        'choices',
        h(
          Form.Actions,
          null,
          choices.map(({ label }, i) =>
            h(Button, {
              key: label,
              type: 'submit',
              name: 'choice',
              value: label,
              mod: !i && 'go',
            }, label)
          ),
        ),
      )
      : null,
    form(
      'own',
      h(
        Composer,
        null,
        h(Composer.Field, {
          lines: true,
          required: true,
          name: 'choice',
          placeholder: 'Your own answer…',
          'aria-label': 'Your own answer',
        }),
        h(Composer.Send, { type: 'submit' }, 'Answer'),
      ),
    ),
  ]
}

/** The same detail appears in a popup and when opened at its own address. */
export let taskDetail = (
  paths: TaskPaths,
  row: Bundle,
  item: TaskItem,
  { conversation, requests = [], agents = [], releases = [], shows }: Omit<
    TaskDetail,
    'row'
  > = {},
): ReactNode[] => {
  let decision = part(row, 'decision')
  let question = word(decision?.question)
  let body = word(part(row, 'doc')?.body) ?? word(part(row, 'content')?.body)
  // The one it recommends first.
  let choices = [...(decision?.choices ?? []) as Choice[]].sort((a, b) =>
    +(b.label == decision?.recommended) - +(a.label == decision?.recommended)
  )
  let chosen = word(part(row, 'decided')?.choice)
  let blocked = word(part(row, 'blocked')?.on)
  let answer = answering(paths, item)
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
        status: now ? 'Working now' : h(Time, { at }),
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
    ...!answer
      ? []
      : shows
      ? [h('a', { href: answer.card(item.eid) }, 'See the choices and answer')]
      : answerForms(answer, item.eid, choices),
    conversation && paths.chat
      ? h(
        'a',
        { href: paths.chat(conversation.request) },
        'See the conversation',
      )
      : conversation?.answer
      ? markdown(conversation.answer)
      : null,
  ]
}
