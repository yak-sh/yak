import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { card, menuActions, updateActions } from './updates-view.ts'
import type { Update } from './offer-rows.ts'
import { Carded, cards, parts, updatePart } from './update-cards.ts'
import { createElement as h } from 'react'
import { resolve } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { updateWords } from './vocab.ts'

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
  equal(labels(update({ friend })), ['Add friend', 'Not now'])
  equal(labels(update({ friend, needs: false })), [])
  equal(menuActions(at, update({ friend })).snooze, undefined)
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

test('an update held as a part is drawn as the card Updates draws, and as its words on a page that gives no cards', () => {
  let u = update({
    subject: 'Which paper?',
    words: 'Choose the paper.',
    choices: [
      { label: 'Matte', description: 'No shine.' },
      { label: 'Gloss', description: 'Shiny.' },
    ],
  })
  let row = { entity: { eid: u.eid }, updatePart: updatePart('space-home', u) }
  let vocab = loadVocab([updateWords])
  let Render = resolve(parts, row, 'Conversation.Part', vocab)!.Render
  let given = {
    person: 'p1',
    at: (space: string) =>
      space == 'space-home' ? { ...at, mint: () => 'c1' } : undefined,
  }
  let part = renderToStaticMarkup(
    h(Carded.Provider, { value: given }, h(Render, { e: row })),
  )
  let listed = renderToStaticMarkup(card({ ...at, mint: () => 'c1' }, u, []))
  equal(
    part,
    `<div data-inbox-scope="p1" data-inbox-home="home">${listed}</div>`,
  )
  equal(
    renderToStaticMarkup(h(Render, { e: row })),
    '<p class="Update_Words">Which paper?</p>',
  )
})
