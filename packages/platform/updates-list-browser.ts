/**
 * Updates cards in the browser (D-475 step 4), a space's or every space's
 * together. The page is drawn from the person's rows (./updates-view.ts
 * `cardsView`), and here the cards are drawn again from the tab's page graph
 * as the rows move: an update an Operator writes shows at once, and one
 * answered or dismissed elsewhere changes. A card keeps its actions' id and what its person opened, and an
 * update that was new when the page opened stays marked new while it is
 * open. Each redraw is said on the view (@yaks/inbox `REDRAWN`), so the
 * card actions paint again what they hold.
 *
 * A view standing hidden beside another view of an Operator page
 * (./talk-views.ts) draws only its first screen of cards (`AHEAD`), when the
 * tab is idle, so a press shows it in that frame; the rest are drawn once it
 * shows. Drawing all of them as its rows answered held the tab for a third
 * of a second on each open of a Dashboard, where a page opened next waits.
 *
 * The view is `[data-view="updates"]`, saying what it draws for in
 * `data-updates-view` (`UpdatesView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { type Later, whenIdle } from '@yaks/ui/idle'
import { fragment } from '@yaks/html/dom'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { updateCards } from '@yaks/dashboard/update-rows'
import { offerWords, type Update, updateOffers } from './update-rows.ts'
import { updateWords } from '@yaks/dashboard/vocab'
import { appsOf, sideApps, sideWords } from './side-rows.ts'
import {
  type Apps,
  cardsView,
  type Placed,
  placedIn,
  type UpdatesView,
} from '@yaks/dashboard/updates-view'
import { cards } from './views.ts'
import { drawn, pageGraph } from './page-graph.ts'
import { VIEW as TALK_VIEW, VIEWED } from './talk-views.ts'
import { REDRAWN } from '@yaks/inbox/actions-browser'
import { anchored, scroller } from '@yaks/ux/anchored'
// The day's lines beside the cards, where Updates show in place.
import './updates-day-browser.ts'

/** The Updates cards view. */
export let VIEW = '[data-view="updates"]'

/** How many cards a hidden view draws ahead of being shown: a screen of
 * them. */
export let AHEAD = 8

// What a redraw leaves as it is: what the person opened, and the rows the
// page carried for its first paint.
let KEPT = {
  keeps: (_: Element, name: string) => name == 'open',
  leave: (n: Node) => (n as Element).localName == 'script',
}

let CARD = '[data-key][data-inbox-card]'

// Each card of `next` that stands in `root` takes its id for its actions,
// which hold what was done on it.
let keepIds = (root: HTMLElement, next: HTMLElement) => {
  let ids = new Map(
    [...root.querySelectorAll<HTMLElement>(CARD)].map((c) => [
      c.dataset.key,
      c.dataset.inboxCard!,
    ]),
  )
  for (let card of next.querySelectorAll<HTMLElement>(CARD)) {
    let id = ids.get(card.dataset.key)
    if (id) card.dataset.inboxCard = id
  }
}

// Only app titles and addresses are used by the cards.
let links = (rows: Bundle[], space: string): Apps =>
  appsOf(rows, space).map(({ eid, slug, title }) => ({ eid, slug, title }))

// The cards held for each of `spaces`, the Operator's and the directory's.
let placed = (rows: Bundle[], spaces: UpdatesView['spaces']) =>
  placedIn<Update>(rows, spaces, 'updateOffer')

let reading = (updates: Placed<Update>[], apps: Apps[]) =>
  JSON.stringify([updates, apps])

/** Keep the cards view `root` drawn from `graph`; the answer lets go.
 * While hidden, it draws at most `AHEAD` cards, and `later`. */
export let bindUpdates = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  later: Later = whenIdle,
): () => void => {
  let view = JSON.parse(root.dataset.updatesView!) as UpdatesView
  let lines = view.spaces.map(({ eid }) => ({
    eid,
    news: [graph.watch(updateCards(eid)), graph.watch(updateOffers(eid))],
    apps: graph.watch(sideApps(eid)),
  }))
  let watched = lines.flatMap((l) => [...l.news, l.apps])
  let held = () =>
    placed(lines.flatMap((l) => l.news.flatMap((w) => w.value)), view.spaces)
  let was = drawn(view.person, root)
  let opening = was ? placed(was.rows, view.spaces) : held()
  // New when the page opened, which opening it read.
  let fresh = new Set(opening.filter((u) => u.unread).map((u) => u.eid))
  let last = was
    ? reading(opening, lines.map((l) => links(was.rows, l.eid)))
    : ''
  let talk = root.closest<HTMLElement>(`[${TALK_VIEW}]`)
  let hidden = () => !!talk?.hidden
  let draw = (most = hidden() ? AHEAD : Infinity) => {
    // The cards and their links are drawn together. A refused read keeps
    // what it last said.
    if (!watched.every((w) => w.ready || w.refused)) return
    let updates = held().map((u) =>
      fresh.has(u.eid) ? { ...u, unread: true } : u
    ).slice(0, most)
    let shelves = lines.map((l) => links(l.apps.value, l.eid))
    let said = reading(updates, shelves)
    if (said == last) return
    last = said
    let apps = new Map(lines.map((l, i) => [l.eid, shelves[i]]))
    let next = root.cloneNode(false) as HTMLElement
    next.append(
      fragment(
        root.ownerDocument,
        cardsView(
          cards,
          view,
          updates,
          (space) => apps.get(space.eid) ?? [],
        ),
      ),
    )
    keepIds(root, next)
    morph(root, next, KEPT)
    let { Event } = root.ownerDocument.defaultView ?? globalThis
    root.dispatchEvent(new Event(REDRAWN, { bubbles: true }))
  }
  // What a hidden view would draw waits for the tab to be idle, once.
  let waiting = false
  let soon = () => {
    if (waiting) return
    waiting = true
    later(() => {
      waiting = false
      draw()
    })
  }
  let moved = () => hidden() ? soon() : draw()
  // Shown, it has its first screen in this frame and the rest after.
  let viewed = () => {
    if (hidden()) return
    if (!root.querySelector(CARD)) draw(AHEAD)
    soon()
  }
  talk?.addEventListener(VIEWED, viewed)
  // A reader down the cards stays at the card they read as cards come above
  // it; one at the top sees them come.
  let list = anchored(scroller(root), {
    content: root,
    rows: () => root.querySelectorAll(CARD),
    key: (card) => card.getAttribute('data-key'),
    edge: 'start',
    idle: hidden,
  })
  let off = watched.map((w) => w.subscribe(moved))
  return () => {
    list.stop()
    talk?.removeEventListener(VIEWED, viewed)
    for (let stop of off) stop()
    for (let w of watched) w.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.updatesView!) as UpdatesView
      let stop = bindUpdates(
        root,
        pageGraph([updateWords, offerWords, sideWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
