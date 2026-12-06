// The Trials page and an attempt's page, drawn through the inspector contract
// browse uses: the grid names each case, variant and model, marks the
// adopted and the best, scores each set of inputs and opens each attempt;
// an attempt's page says what it ran with, how it did and the calls it made.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { querySearch } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import type { Answer, Asks, Bundle, Io } from '@yaks/inspect'
import { inspectViews } from './grid-page.ts'

let rows = (...rows: Bundle[]): Answer => ({ rows, ready: true })
let named = (eid: string, title: string) => ({
  entity: { eid },
  doc: { title },
})
let attempt = (eid: string, variant: string, said: string, model = 'sol') => ({
  entity: { eid },
  writing: {
    round: 'r',
    case: 'c',
    variant,
    model,
    run: 1,
    at: '2026-12-06T10:00:00Z',
    output: { behavior: said },
    trace: {
      actions: [
        { tool: 'guide', args: { page: 'files' }, ok: true },
        { tool: 'app_preview', args: {}, ok: false },
      ],
      requests: 3,
    },
  },
  usage: { input_tokens: 12_000, output_tokens: 345 },
  cost: { dollars: 0.12 },
})
let answers: Record<string, Answer> = {
  writings: rows(
    attempt('w1', 'now', 'pass'),
    attempt('w2', 'now', 'fail'),
    attempt('w3', 'next', 'pass'),
    attempt('w4', 'next', 'pass'),
    attempt('w5', 'next', 'pass', 'opus'),
  ),
  rounds: rows({ entity: { eid: 'r' }, round: { skill: 'k' } }),
  adopted: rows({ entity: { eid: 'now' }, adopted: { skill: 'k', at: 'x' } }),
  cases: rows(named('c', 'Sprig draft preview')),
  variants: rows(named('now', 'Now'), named('next', 'Next')),
  models: rows(
    { entity: { eid: 'sol' }, model: { name: 'gpt-6.2-sol' } },
    { entity: { eid: 'opus' }, model: { name: 'x', label: 'Opus 5.5' } },
  ),
}
let names: Record<string, string> = { k: 'standing', c: 'Sprig draft preview' }

let drawn = (view: number, e: Bundle, given: Record<string, Answer>) => {
  let io = {
    ask: (asks: Asks) =>
      Object.fromEntries(
        Object.keys(asks).map((k) => [k, given[k] ?? rows()]),
      ),
    get: () => undefined,
    link: (id: string) => `/${id}`,
    find: (q: string) => `/${querySearch(q)}`,
    name: (id: string) => names[id] ?? id,
  } as unknown as Io
  let page = inspectViews[view]
  let got = io.ask(page.asks!(e, io, {}))
  return parseHTML(
    `<main>${
      renderToStaticMarkup(h(page.Render, { e, got, io, ctx: {} }))
    }</main>`,
  ).document.querySelector('main')!
}
let text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim()
// Each row of the page's tables, its cells apart.
let lines = (main: Element) =>
  [...main.querySelectorAll('.Table_Body .Table_Row')].map((row) =>
    [...row.querySelectorAll('.Table_Cell')].map(text).join(' | ')
  )

test('the grid scores each set of inputs on a case, best first', () => {
  let main = drawn(0, { entity: { eid: 'trials' } }, answers)
  equal(text(main.querySelector('.Head_Facts')), '5 attempts · 1 cases · $0.60')
  equal(text(main.querySelector('.Section_Title')), 'standing 1')
  equal(lines(main), [
    'Sprig draft preview | Next best | GPT-6.2 Sol | 2/2 | ████████ | 12.3k | $0.24 | ✓ ✓ list',
    // one of one can claim more than one of two
    ' | Next | Opus 5.5 | 1/1 | ████████ | 12.3k | $0.12 | ✓ list',
    ' | Now adopted | GPT-6.2 Sol | 1/2 | ████···· | 12.3k | $0.24 | ✓ ✗ list',
  ])
  let [first] = main.querySelectorAll('.Table_Body .Table_Row')
  let links = [...first.querySelectorAll('a')].map((a) =>
    a.getAttribute('href')
  )
  equal(links.slice(0, 5), ['/c', '/next', '/sol', '/w3', '/w4'])
  equal(
    decodeURIComponent(links[5]!),
    '/?.writing .writing.case=c .writing.variant=next .writing.model=sol',
  )
})

test('the grid says when nothing has returned', () => {
  let main = drawn(0, { entity: { eid: 'trials' } }, {})
  equal(lines(main), [])
  equal(
    text(main.querySelector('.Section_Sub')),
    'No trial has returned an attempt yet.',
  )
})

test("an attempt's page says how it did and every call it made", () => {
  let e = attempt('w2', 'now', 'fail') as Bundle
  let main = drawn(1, e, {})
  equal(text(main.querySelector('.Head_Title')), 'Sprig draft preview')
  equal(
    text(main.querySelector('.Head_Facts')),
    'failed · 3 requests · 12k in, 345 out · $0.12 · 2026-12-06 10:00',
  )
  equal(lines(main), ['guide | {"page":"files"}', 'app_preview ✗ | '])
})

test("a judge's grade shows on a benchmark attempt", () => {
  let e = {
    entity: { eid: 'w9' },
    writing: { case: 'c', reply: 'Doc Martin.', trace: { actions: [] } },
  }
  let main = drawn(1, e, {
    grades: rows({
      entity: { eid: 'g' },
      grade: { attempt: 'w9', passed: true, said: 'yes' },
    }),
  })
  equal(text(main.querySelector('.Head_Facts')), 'passed')
  let graded = [...main.querySelectorAll('.Section')]
    .find((s) => text(s.querySelector('.Section_Title')) == 'Graded')
  equal(text(graded?.querySelector('p') ?? null), 'Passed: yes')
})

test('a group that ran one set of inputs says them once', () => {
  let main = drawn(0, { entity: { eid: 'trials' } }, {
    ...answers,
    writings: rows(attempt('w1', 'now', 'pass'), attempt('w2', 'now', 'fail')),
  })
  equal(
    text(main.querySelector('.Section_Sub'))?.split('. ').slice(0, 2),
    ['Its text now is Now', 'Every attempt ran Now on GPT-6.2 Sol'],
  )
  equal(lines(main), [
    'Sprig draft preview | 1/2 | ████···· | 12.3k | $0.24 | ✓ ✗ list',
  ])
})
