import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { Time } from '@yaks/ui/parts'
import { markup } from '@yaks/html'
import { dates } from '@yaks/dashboard/dates'

let at = '2026-11-06T15:42:00Z'
let now = Date.parse('2026-11-09T15:42:00Z')
let { document } = parseHTML(`<html><body>${
  markup([
    h(
      'button',
      { 'data-menu-trigger': 'entry' },
      h(Time, { at, now: Date.parse(at), timeZone: 'UTC' }),
    ),
    h(Time, { at: '2026-11-06', written: true, timeZone: 'UTC' }),
    h(Time, {
      at: '2026-11-09T15:38:48Z',
      lasting: true,
      now: Date.parse(at),
      timeZone: 'UTC',
    }),
  ])
}</body></html>`)

test('the hosted page refreshes ages and durations and keeps written calendar dates and explicit zones', () => {
  dates(document as unknown as Document, now)
  let [ago, written, lasting] = document.querySelectorAll('time')
  equal(ago.textContent, '3 days ago')
  equal(ago.getAttribute('data-tip'), 'Nov 6th, 2026, 3:42 PM')
  equal(
    ago.parentElement!.getAttribute('data-tip'),
    ago.getAttribute('data-tip'),
  )
  equal(written.textContent, 'Nov 6th, 2026')
  equal(written.getAttribute('data-tip'), 'Nov 6th, 2026, 12:00 AM')
  equal(lasting.textContent, '3m 12s')
  equal(lasting.getAttribute('data-tip'), 'Since Nov 9th, 2026, 3:38 PM')
  dates(document as unknown as Document, now + 4_000)
  equal(lasting.textContent, '3m 16s')
})

test("an exact moment is said on the reader's clock", () => {
  let { document } = parseHTML(
    `<html><body>${
      markup(h(Time, { at, exact: true, short: true, timeZone: 'UTC' }))
    }</body></html>`,
  )
  let time = document.querySelector('time')!
  equal(time.textContent, 'Nov 6th, 3:42 PM')
  time.setAttribute('data-zone', 'America/Detroit')
  dates(document as unknown as Document, now)
  equal(time.textContent, 'Nov 6th, 10:42 AM')
})

test('a time the server draws again has its tip said again', () => {
  let [ago] = document.querySelectorAll('time')
  dates(document as unknown as Document, now)
  ago.setAttribute('data-tip', 'drawn by the server')
  dates(document as unknown as Document, now)
  equal(ago.getAttribute('data-tip'), 'Nov 6th, 2026, 3:42 PM')
})

test('a time in a drawing that says its moment keeps its words for the page to hydrate over', () => {
  let { document } = parseHTML(
    `<html><body><div data-drawn-at="${Date.parse(at)}">${
      markup(h(Time, { at, now: Date.parse(at), timeZone: 'UTC' }))
    }</div></body></html>`,
  )
  dates(document as unknown as Document, now)
  let [ago] = document.querySelectorAll('time')
  equal(ago.textContent, 'just now')
  equal(ago.getAttribute('data-tip'), 'Nov 6th, 2026, 3:42 PM')
})
