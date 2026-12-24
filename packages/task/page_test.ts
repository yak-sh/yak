import { searchLists } from '@yaks/ux/search'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloneElement, createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { tasksSearch, tasksView } from './page.ts'

let paths = {
  entity: (eid: string) => `/tasks?item=${eid}`,
  answer: (eid: string) => `/updates#${eid}`,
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

test('a task’s row opens its menu, whose Open goes where the row’s link does', () => {
  let page = drawn({
    entity: { eid: 't1' },
    task: { status: 'open' },
    doc: { title: 'Bake bread' },
  })
  let row = page.querySelector('[data-context-menu]')!
  let link = row.querySelector('a')!.getAttribute('href')
  equal(menuOf(row), [['Open', link], ['Copy link', link]])
})

test('a decision waiting on the person is answered in Updates from its menu', () => {
  let page = drawn({
    entity: { eid: 'd1' },
    decision: { question: 'Which oven?' },
    filed: { assignee: 'me' },
    doc: { title: 'Which oven?' },
  })
  let row = page.querySelector('[data-context-menu]')!
  equal(menuOf(row).map(([label]) => label), [
    'Open',
    'Copy link',
    'Answer in Updates',
  ])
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
