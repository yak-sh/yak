import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { AHEAD, bindUpdates } from './updates-list-browser.ts'
import { VIEW as TALK_VIEW, VIEWED } from './talk-views.ts'
import { cardsView, type UpdatesView } from '@yaks/dashboard/updates-view'
import { offerRows, type Update, updateOffers } from './update-rows.ts'
import { cards } from './views.ts'
import { SHOWN, updateCards, updateRows } from '@yaks/dashboard/update-rows'
import { graph } from './page-graph_fixture_test.ts'
import { drawnRows } from './page-graph.ts'
import { sideApps } from './side-rows.ts'

let ADA = 'person-ada'
let SPACE = 'space-home'
let CLUB = 'space-club'
let home = { eid: SPACE, slug: 'home', operator: 'Elihu' }
let club = { eid: CLUB, slug: 'club', operator: 'Iris' }
let view: UpdatesView = { person: ADA, spaces: [home], apex: 'yaks.app' }
let update = (eid: string, at: string, more: Partial<Update> = {}) => ({
  eid,
  at: `2026-11-${at}T00:00:00Z`,
  needs: false,
  unread: false,
  dismissed: false,
  words: eid,
  ...more,
})

// The cards view as the server draws it from `updates`, in `at`.
let page = (updates: Update[], at = view) => {
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'updates', 'data-updates-view': JSON.stringify(at) },
      cardsView(
        cards,
        at,
        updates.map((u) => ({ ...u, space: home })),
        () => [],
      ),
      h('script', {
        type: 'application/json',
        'data-page-graph': '',
        dangerouslySetInnerHTML: {
          __html: drawnRows(at.person, updateRows(at.person, SPACE, updates)),
        },
      }),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  return document.querySelector<HTMLElement>('[data-view]')!
}

let shown = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-key]')].map((c) =>
    `${c.dataset.key}${c.classList.contains('Update-new') ? '*' : ''}`
  )

let held = (cards: Update[], offers: Update[] = []) => {
  let g = graph((b) => Promise.resolve(b))
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, cards))
  g.set(updateOffers(SPACE), offerRows(ADA, SPACE, offers))
  g.set(sideApps(SPACE), [])
  return g
}

test('the Updates cards draw again as the Operator and the directory write: what needs the person first, then the newest', () => {
  let old = update('old', '01')
  let root = page([old])
  let g = held([old])
  bindUpdates(root, g)
  g.set(
    updateCards(SPACE),
    updateRows(ADA, SPACE, [update('ask', '02', { needs: true }), old]),
  )
  g.set(
    updateOffers(SPACE),
    offerRows(ADA, SPACE, [
      update('friend', '03', { friend: { person: 'eli', suggested: false } }),
    ]),
  )
  equal(shown(root), ['ask', 'friend', 'old'])
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, [old]))
  equal(shown(root), ['friend', 'old'], 'an answered question leaves')
})

test('a page draws the first SHOWN Updates and says search finds the rest, as drawn and drawn again', () => {
  let many = Array.from(
    { length: SHOWN + 2 },
    (_, i) => update(`u${i}`, String(28 - (i % 28)).padStart(2, '0')),
  )
  let root = page(many)
  let note = () => root.querySelector('.Note')?.textContent
  equal([shown(root).length, note()], [
    SHOWN,
    `The newest ${SHOWN}. Search finds the rest.`,
  ])
  let g = held(many.slice(0, 1))
  bindUpdates(root, g)
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, many))
  equal([shown(root).length, note()], [
    SHOWN,
    `The newest ${SHOWN}. Search finds the rest.`,
  ])
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, many.slice(0, SHOWN)))
  equal([shown(root).length, note()], [SHOWN, undefined])
})

test('a card drawn again keeps its actions’ id, and what was new when the page opened stays new', () => {
  let fresh = update('fresh', '02', { unread: true })
  let root = page([fresh])
  let g = held([fresh])
  let id = root.querySelector<HTMLElement>('[data-key=fresh]')!.dataset
    .inboxCard
  let redrawn = 0
  root.addEventListener('inbox:redrawn', () => redrawn++)
  bindUpdates(root, g)
  // Opening the page read it.
  g.set(
    updateCards(SPACE),
    updateRows(ADA, SPACE, [{ ...fresh, unread: false }]),
  )
  equal(redrawn, 0)
  g.set(
    updateCards(SPACE),
    updateRows(ADA, SPACE, [{ ...fresh, unread: false, words: 'Changed' }]),
  )
  let card = root.querySelector<HTMLElement>('[data-key=fresh]')!
  equal([shown(root), card.dataset.inboxCard, redrawn], [['fresh*'], id, 1])
  equal(card.querySelector('.Update_Words')?.textContent, 'Changed')
})

test('until every line has answered, the cards stay as the server drew them', () => {
  let one = update('one', '01')
  let root = page([one])
  let before = root.innerHTML
  let g = held([one])
  // The directory has not answered the offers yet.
  let watch = g.watch
  g.watch = (line) =>
    line == updateOffers(SPACE)
      ? Object.defineProperty(watch(line), 'ready', { value: false })
      : watch(line)
  bindUpdates(root, g)
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, []))
  equal(root.innerHTML, before)
})

test('every space’s Updates together: each card names its space, and a space whose Operator refused keeps what it said', () => {
  let across = { ...view, spaces: [home, club], back: '/updates' }
  let root = page([], across)
  let g = held([update('mine', '01')])
  g.set(
    updateCards(CLUB),
    updateRows(ADA, CLUB, [update('theirs', '02', { needs: true })]),
  )
  g.set(sideApps(CLUB), [])
  let watch = g.watch
  g.watch = (line) =>
    line == updateOffers(CLUB)
      ? Object.defineProperties(watch(line), {
        ready: { value: false },
        refused: { value: 'away' },
      })
      : watch(line)
  bindUpdates(root, g)
  g.set(updateOffers(SPACE), [])
  equal(shown(root), ['theirs', 'mine'])
  equal(
    [...root.querySelectorAll('.Update_Where')].map((a) => a.textContent),
    ['club · Iris', 'home · Elihu'],
  )
})

test('a view hidden beside another draws a screen of cards when the tab is idle, and the rest once shown', () => {
  let many = Array.from(
    { length: AHEAD + 3 },
    (_, i) => update(`u${i}`, String(28 - i).padStart(2, '0')),
  )
  let root = page([])
  let talk = root.ownerDocument.createElement('section')
  talk.setAttribute(TALK_VIEW, '{}')
  talk.hidden = true
  root.replaceWith(talk)
  talk.append(root)
  let idle: (() => void)[] = []
  let g = held([])
  bindUpdates(root, g, (run) => idle.push(run))
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, many))
  g.set(updateOffers(SPACE), [])
  equal([shown(root).length, idle.length], [0, 1], 'nothing as rows answer')
  idle.shift()!()
  equal(shown(root).length, AHEAD)
  talk.hidden = false
  talk.dispatchEvent(new (root.ownerDocument.defaultView!).Event(VIEWED))
  equal(shown(root).length, AHEAD, 'the frame it shows in draws no more')
  idle.shift()!()
  equal(shown(root).length, many.length)
})
