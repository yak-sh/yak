import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { contentsHidden } from '@yaks/ui/container'
import { ActivityLists } from './operator-activity-view.ts'
import type { ActivityItem } from './operator-activity.ts'

let drawn = (...activity: ActivityItem[]) => {
  let html = renderToStaticMarkup(
    h(
      'div',
      null,
      h(ActivityLists, { data: { watching: [], activity }, space: 'home' }),
    ),
  )
  return parseHTML(`<html><body>${html}</body></html>`).document
}

let answer: ActivityItem = {
  id: 'a',
  title:
    'The [Yak explainer](https://concept.yaks.app/yak-explainer/) is live and private.',
  about: 'Answer to your question',
  at: '2026-11-21T16:18:00Z',
  standing: 'done',
  detail:
    'The [Yak explainer](https://concept.yaks.app/yak-explainer/) is live and private.\n\n[Approve: make it public](https://yaks.app/approve?t=abc)',
  open: 's',
}

test('an Activity row says what it found in a line, how it stands and when, and opens to its report drawn', () => {
  let page = drawn(answer)
  equal(
    [...page.querySelectorAll('.Card')].filter((card) => !contentsHidden(card))
      .map((card) => card.querySelector('.Card_Title')?.textContent),
    ['Activity'],
  )
  let line = page.querySelector('.More_Summary')!
  equal(
    line.querySelector('.Rows_Name')!.textContent,
    'The Yak explainer is live and private.',
  )
  equal(line.querySelector('.Dot')!.getAttribute('aria-label'), 'Done')
  equal(line.querySelector('time')!.getAttribute('datetime'), answer.at)
  equal(line.textContent!.includes('UTC'), false)
  let body = page.querySelector('.More_Body')!
  equal(
    [...body.querySelectorAll('a')].map((
      a,
    ) => [a.textContent, a.className.includes('Button')]),
    [
      ['Yak explainer', false],
      ['Approve', true],
      ['Open conversation', false],
    ],
  )
})

test('an Activity row’s menu opens its conversation, as its own link does, and copies its report', () => {
  let page = drawn(answer)
  let row = page.querySelector('[data-context-menu]')!
  let menu = page.getElementById(row.getAttribute('data-context-menu')!)!
  equal(
    [...menu.querySelectorAll('[role=menuitem]')].map((a) => [
      a.textContent,
      a.getAttribute('href') ?? a.getAttribute('data-copy'),
    ]),
    [
      [
        'Open conversation',
        [...row.querySelectorAll('.More_Body a')].at(-1)!.getAttribute('href'),
      ],
      ['Copy report', answer.detail],
    ],
  )
})

let watching = [
  'When Ada answers the request, send the details.',
  'When Sam answers, tell the book club.',
].map((title, i): ActivityItem => ({
  title,
  id: String(i),
  standing: 'waiting',
}))
let page = parseHTML(renderToStaticMarkup(h(
  'div',
  null,
  h(ActivityLists, {
    data: { watching, activity: [] },
    space: 'home',
    reader: 'Ada King',
  }),
))).document

test('a watch addresses the reader directly and keeps other names intact', () => {
  equal([...page.querySelectorAll('.Rows_Name')].map((el) => el.textContent), [
    'When you answer the request, send the details.',
    'When Sam answers, tell the book club.',
  ])
})
