import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { card, updateActions } from '@yaks/dashboard/updates-view'
import type { Update } from './update-rows.ts'
import { cards } from './update-cards.ts'

let at = {
  ...cards,
  space: { eid: 'space-home', slug: 'home', operator: 'Elihu' },
  apex: 'yaks.app',
}
let update = (more: Partial<Update>): Update => ({
  eid: 'u1',
  at: '2026-11-01T00:00:00Z',
  needs: true,
  unread: false,
  dismissed: false,
  words: 'It happened.',
  ...more,
})
let drawn = (u: Update) =>
  parseHTML(
    `<html><body>${renderToStaticMarkup(card(at, u, []))}</body></html>`,
  )
    .document

test('a draft proposal shows the file as text and can be approved or returned', () => {
  let text = '<h1>Sunday service</h1>'
  let document = drawn(update({
    subject: 'Church site proposal',
    words: 'Update the welcome heading.',
    proposal: {
      files: [{ path: 'index.html', content: text }],
      canPublish: true,
    },
  }))
  equal(document.querySelector('pre code')?.textContent, text)
  equal(document.querySelector('pre h1'), null)
  equal(
    document.querySelector('form[data-inbox-action="approveProposal"] button')
      ?.textContent,
    'Approve and release',
  )
  let returned = document.querySelector(
    'form[data-inbox-action="returnProposal"]',
  )!
  equal(
    returned.querySelector('textarea[name="answer"]')?.hasAttribute('required'),
    true,
  )
  equal(returned.querySelector('button')?.textContent, 'Return proposal')
})

test('a friend request is answered while it needs the person', () => {
  let friend = { person: 'p', suggested: false }
  let labels = (u: Update) =>
    Object.values(updateActions(at, u, [])).flatMap((a) => a ? [a.label] : [])
  equal(labels(update({ friend })), ['Add friend', 'Not now', 'Copy link'])
  equal(labels(update({ friend, needs: false })), ['Copy link'])
  equal(drawn(update({ friend })).querySelector('input[name=snooze]'), null)
})

test('a card draws fresh action ids unless its host gives them', () => {
  let idOf = (mint?: () => string) => {
    let html = renderToStaticMarkup(card({ ...at, mint }, update({}), []))
    return parseHTML(`<html><body>${html}</body></html>`).document
      .querySelector('[data-inbox-card]')?.getAttribute('data-inbox-card')
  }
  equal(idOf() != idOf(), true)
  equal(idOf(() => 'guide-notice'), 'guide-notice')
})
