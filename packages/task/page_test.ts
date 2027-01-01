import { searchLists } from '@yaks/ux/search'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloneElement, createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { taskDetail, tasksSearch, tasksView } from './page.ts'
import { taskItem } from './rows.ts'

let paths = {
  entity: (eid: string) => `/tasks?item=${eid}`,
  answer: {
    action: '/updates',
    back: '/tasks',
    card: (eid: string) => `/updates#${eid}`,
  },
}

let drawn = (...rows: Bundle[]) =>
  parseHTML(
    `<html><body>${
      renderToStaticMarkup(
        h('header', null, cloneElement(tasksSearch(), { controls: 'content' })),
      )
    }${
      renderToStaticMarkup(
        h('main', { id: 'content' }, tasksView(paths, 'me', rows, [])),
      )
    }</body></html>`,
  ).document

// The words of each item of a row's menu, and where each goes or copies.
let menuOf = (row: Element) =>
  [...row.ownerDocument.getElementById(row.getAttribute('data-context-menu')!)!
    .querySelectorAll('[role=menuitem]')].map((a) => [
      a.textContent,
      a.getAttribute('href') ?? a.getAttribute('data-link'),
    ])

test('a task’s menu copies the link its row opens', () => {
  let page = drawn({
    entity: { eid: 't1' },
    task: { status: 'open' },
    doc: { title: 'Bake bread' },
  })
  let row = page.querySelector('[data-context-menu]')!
  let link = row.querySelector('a')!.getAttribute('href')
  equal(menuOf(row), [['Copy link', link]])
})

let asked = {
  entity: { eid: 'd1' },
  decision: {
    question: 'Which oven?',
    choices: [
      { label: 'Gas', description: 'Hot at once.' },
      { label: 'Wood', description: 'Tastes better.' },
    ],
    recommended: 'Wood',
  },
  filed: { assignee: 'me' },
}

test('a decision waiting on the person is answered from its row', () => {
  let answers = (row: Bundle) =>
    [...drawn(row).querySelectorAll('a.Button')].map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ])
  equal(answers(asked), [['Answer', '/tasks?item=d1']])
  equal(answers({ ...asked, filed: { assignee: 'you' } }), [])
  equal(answers({ ...asked, decided: { choice: 'Gas' } }), [])
})

test('an open question takes a choice or the person’s own words', () => {
  let detail = (more = {}) =>
    parseHTML(`<html><body>${
      renderToStaticMarkup(h(
        'main',
        null,
        taskDetail(paths, asked, taskItem(asked, 'me')!, more),
      ))
    }</body></html>`).document
  let doc = detail()
  let forms = [...doc.querySelectorAll('form')]
  equal(
    forms.map((form) => [
      form.getAttribute('action'),
      ...[...form.querySelectorAll('input')].map((i) =>
        `${i.name}=${i.getAttribute('value')}`
      ),
    ]),
    Array(2).fill(['/updates', 'choose=d1', 'back=/tasks']),
  )
  equal(
    [...doc.querySelectorAll('button[name=choice]')].map((b) =>
      b.getAttribute('value')
    ),
    ['Wood', 'Gas'],
  )
  equal(doc.querySelectorAll('textarea[name=choice]').length, 1)
  let shown = detail({ shows: true })
  equal(shown.querySelector('form'), null)
  equal(shown.querySelector('a')!.getAttribute('href'), '/updates#d1')
})

test('search narrows tasks by group and title, clearing brings decisions back', () => {
  let doc = drawn(
    {
      entity: { eid: 't1' },
      task: { status: 'open' },
      doc: { title: 'Bake bread' },
    },
    {
      entity: { eid: 'd1' },
      decision: { question: 'Buy bread?' },
      filed: { assignee: 'me' },
    },
  )
  searchLists(doc)
  let field = doc.querySelector<HTMLInputElement>('input[type=search]')!
  let shown = (q: string) => {
    field.value = q
    field.dispatchEvent(new doc.defaultView!.Event('input', { bubbles: true }))
    return [
      ...doc.querySelectorAll(
        '.Card:not([hidden]) li:not([hidden]) .Rows_Open',
      ),
    ]
      .map((row) => row.textContent)
  }
  equal(shown('BREAD other'), ['Bake bread'])
  equal(shown('jam'), [])
  equal(
    doc.querySelector('[role=status]:not([hidden])')?.textContent,
    'No matches.',
  )
  equal(shown(''), ['Buy bread?', 'Bake bread'])
})
