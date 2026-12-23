import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { type Client, client, type Watch } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { AHEAD, bindUpdates, type Redrawing } from './updates-list-browser.ts'
import { cardsView, type UpdatesView } from './updates-view.ts'
import {
  rowsOf,
  SHOWN,
  type Update,
  updateCards,
  updateRows,
} from './update-rows.ts'
import { updateWords } from './vocab.ts'
import { views } from './views.ts'

// A host's own word holding updates, as yaks.app's offers do.
// Its fields, without the ids that name `updateCard`'s own.
let { properties, ...shape } = updateWords.$defs!.updateCard as {
  properties: Record<string, { type: string }>
}
let offerWords: VocabDoc = {
  title: 'offer',
  $defs: {
    offer: {
      ...shape,
      $id: undefined,
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, { type }]) => [name, { type }]),
      ),
    },
  },
}
let offers = (eid: string) => `.offer.space=${eid}`
let offerRows = rowsOf('offer')
let cards = {
  kinds: views,
  paths: {
    updates: (space: string) => `/${space}/updates`,
    chat: (space: string) => `/${space}`,
    entity: (space: string, eid: string) => `/${space}/tasks?item=${eid}`,
  },
}
let redrawing: Redrawing = { cards, also: { offer: offers } }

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

// The rows each page was drawn from, which its host hands in.
let drawnOf = new WeakMap<Element, Bundle[]>()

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
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let root = document.querySelector<HTMLElement>('[data-view]')!
  drawnOf.set(root, updateRows(at.person, SPACE, updates))
  return root
}

let bind = (
  root: HTMLElement,
  g: Pick<Client, 'watch'>,
  more: Partial<Redrawing> = {},
) => bindUpdates(root, g, { ...redrawing, drawn: drawnOf.get(root), ...more })

let shown = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-key]')].map((c) =>
    `${c.dataset.key}${c.classList.contains('Update-new') ? '*' : ''}`
  )

// A page graph with no server behind it: `set` makes a line's rows exactly
// `rows`, and `away` stands a line in for one not yet answered or refused.
let graph = () => {
  let c = client(loadVocab([updateWords, offerWords]))
  let lines = new Map<string, Watch>()
  let away = new Map<string, object>()
  let set = (line: string, rows: Bundle[]) => {
    let w = lines.get(line) ?? c.watch(line)
    lines.set(line, w)
    let kept = new Set(rows.map((r) => r.entity.eid))
    c.mutate([
      ...w.value.filter((r) => !kept.has(r.entity.eid)).map((r) => ({
        entity: r.entity,
        $delete: true,
      })),
      ...rows,
    ])
  }
  let watch = (line: string) => {
    let w = c.watch(line)
    let not = away.get(line)
    return not
      ? Object.create(w, Object.getOwnPropertyDescriptors(not)) as Watch
      : w
  }
  return { set, watch, away }
}

let held = (cards: Update[], offered: Update[] = []) => {
  let g = graph()
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, cards))
  g.set(offers(SPACE), offerRows(ADA, SPACE, offered))
  return g
}

test('the Updates cards draw again as the Operator and the directory write: what needs the person first, then the newest', () => {
  let old = update('old', '01')
  let root = page([old])
  let g = held([old])
  bind(root, g)
  g.set(
    updateCards(SPACE),
    updateRows(ADA, SPACE, [update('ask', '02', { needs: true }), old]),
  )
  g.set(
    offers(SPACE),
    offerRows(ADA, SPACE, [
      update('friend', '03'),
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
  bind(root, g)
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
  bind(root, g)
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
  // The host's offers have not answered yet.
  g.away.set(offers(SPACE), { ready: false })
  bind(root, g)
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, []))
  equal(root.innerHTML, before)
})

test('every space’s Updates together: each card names its space, and a space whose Operator refused keeps what it said', () => {
  let across = { ...view, spaces: [home, club], back: '/updates' }
  let root = page([], across)
  let g = held([update('mine', '01')])
  g.away.set(offers(CLUB), { ready: false, refused: 'away' })
  bind(root, g)
  g.set(
    updateCards(CLUB),
    updateRows(ADA, CLUB, [update('theirs', '02', { needs: true })]),
  )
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
  talk.hidden = true
  root.replaceWith(talk)
  talk.append(root)
  let idle: (() => void)[] = []
  let g = held([])
  bind(root, g, {
    hidden: { now: () => !!talk.hidden, on: talk, shown: 'shown' },
    later: (run) => void idle.push(run),
  })
  g.set(updateCards(SPACE), updateRows(ADA, SPACE, many))
  g.set(offers(SPACE), [])
  equal([shown(root).length, idle.length], [0, 1], 'nothing as rows answer')
  idle.shift()!()
  equal(shown(root).length, AHEAD)
  talk.hidden = false
  talk.dispatchEvent(new (root.ownerDocument.defaultView!).Event('shown'))
  equal(shown(root).length, AHEAD, 'the frame it shows in draws no more')
  idle.shift()!()
  equal(shown(root).length, many.length)
})
