import { equal, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { type Reading, threadView } from './thread-view.ts'
import { type Thread, threadOf } from './thread.ts'

let said = (n: number, support?: object) => ({
  entity: { eid: `m${n}` },
  comment: { target: 't' },
  doc: { body: `Message ${n}.` },
  ...support ? { support } : {},
})
let thread = threadOf(
  {
    entity: { eid: 't' },
    doc: { title: 'Board', body: 'The board is blank.' },
    support: { person: 'ada' },
    report: { space: 's', app: 'a' },
    feedback_page: { trail: ['click Calendar'] },
  },
  Array.from(
    { length: 60 },
    (_, i) => said(i, i % 2 ? undefined : { person: 'ada' }),
  ),
  [],
)
let draw = (t: Thread, reading: Reading) =>
  parseHTML(
    `<body>${
      renderToStaticMarkup(h('div', null, threadView(t, reading)))
    }</body>`,
  ).document
let long = draw(thread, { me: 'ada' })
let owner = draw(thread, { me: 'bo', answers: true, error: 'Too many.' })

test('a long thread is drawn whole, since its page has no script to bring the rest', () => {
  equal(long.querySelectorAll('.Card').length, 61)
})

test('each message is a card titled by who said it', () => {
  let names = [...long.querySelectorAll('.Card')].slice(0, 3)
    .map((e) => e.querySelector('.Card_Title')?.textContent)
  equal(names, ['You', 'You', 'App support'])
})

test('one who may answer as the app gets its buttons, and a refusal is said', () => {
  let acts = (d: Document) =>
    [...d.querySelectorAll('button[name=act]')].map((b) =>
      b.getAttribute('value')
    )
  equal(acts(long), [])
  equal(acts(owner), ['reply', 'complete'])
  equal(owner.querySelector('[role=alert]')?.textContent, 'Too many.')
  equal(owner.querySelector('.Card_Title')?.textContent, 'Visitor')
})
