import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import type { Answer, Bundle, Io } from '@yaks/inspect'
import { asksOf, TasksPage } from './overview.ts'
import { team } from './testing.ts'

let task = (eid: string, title: string, filed = {}): Bundle => ({
  entity: { eid },
  task: { status: 'open' },
  doc: { title },
  filed,
})
let answer = (rows: Bundle[], more: Partial<Answer> = {}): Answer => ({
  rows,
  ready: true,
  ...more,
})

// The page over what a graph answered each of its asks.
let drawn = (answers: Record<string, Answer>) => {
  let io = {
    vocab: team,
    person: () => 'me',
    link: (eid: string) => `/${eid}`,
    ask: (asks: Record<string, unknown>) =>
      Object.fromEntries(
        Object.keys(asks).map((name) => [name, answers[name] ?? answer([])]),
      ),
  } as unknown as Io
  let page = h(TasksPage, { e: { entity: { eid: 'p' } }, got: {}, ctx: {}, io })
  return parseHTML(`<main>${renderToStaticMarkup(page)}</main>`).document
}
let words = (doc: Document, selector: string) =>
  [...doc.querySelectorAll(selector)].map((n) => n.textContent)

test('the page lists what needs the person, then tasks under their projects', () => {
  let mine = task('t1', 'Taste the bread', { assignee: 'me' })
  let doc = drawn({
    needs: answer([mine]),
    tasks: answer([
      mine,
      task('t2', 'Bake bread', { project: 'p1' }),
      task('t3', 'Sweep'),
    ]),
    projects: answer([{
      entity: { eid: 'p1' },
      project: {},
      doc: { title: 'Bakery' },
    }]),
    count: answer([], { count: 1203 }),
  })
  // An empty section stays in the markup, and the kit's sheet collapses it.
  let filled = [...doc.querySelectorAll('.Card')]
    .filter((card) => card.querySelector('li'))
    .map((card) => card.querySelector('.Card_Title')!.textContent)
  equal(filled, ['Needs you', 'Bakery', 'Other tasks'])
  equal(words(doc, '.Rows_Open'), ['Taste the bread', 'Bake bread', 'Sweep'])
  equal(doc.querySelector('.Rows_Open')!.getAttribute('href'), '/t1')
  equal(words(doc, '.Rows_More'), ['1,200 more open tasks'])
})

test('a list still loading or refused is never drawn as no tasks', () => {
  let none = 'No open tasks.'
  for (
    let tasks of [
      answer([], { ready: false }),
      answer([], { error: 'The store is away.' }),
    ]
  ) equal(drawn({ tasks }).toString().includes(none), false)
  equal(drawn({}).toString().includes(none), true)
})

test('nobody known asks for nothing assigned', () => {
  equal('needs' in asksOf(team), false)
  equal('needs' in asksOf(team, 'me'), true)
})
