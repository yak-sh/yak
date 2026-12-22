/** Why a person is asked, as the kit draws it: a part nobody said is left out,
 * and apps that ask for different things are each named. */
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { type Because, Reason } from './Reason.ts'

let page = (of: Because[], access?: string[]) =>
  parseHTML(`<body>${draw(h(Reason, { of, access }))}</body>`).document
let lines = (doc: Document) =>
  [...doc.querySelectorAll('.Reason_Line')].map((l) => l.textContent)

test('a part nobody said is left out', () => {
  let doc = page([{ does: 'Draws the map.' }])
  equal(doc.querySelectorAll('.Reason_Item').length, 1)
  equal(lines(doc as unknown as Document), ['Draws the map.'])
})

test('apps asking for different things are named, and what they share is said once', () => {
  let doc = page([
    { app: 'Trips', does: 'Draws the map.', who: 'The owner.' },
    { app: 'Visits', does: 'Shows the way.', who: 'The owner.' },
  ])
  equal(lines(doc as unknown as Document), [
    'Trips: Draws the map.',
    'Visits: Shows the way.',
    'The owner.',
  ])
})
