/**
 * Updates cards in the browser, a space's or every space's together. The page
 * is drawn from the person's rows (./updates-view.ts `cardsView`), and here the
 * cards are drawn again from a page graph the host hands in (@yaks/client) as
 * the rows move: an update written shows at once, and one answered or
 * dismissed elsewhere changes. A card keeps its actions' id and what its
 * person opened, and an update that was new when the page opened stays marked
 * new while it is open. Each redraw is said on the view (@yaks/inbox
 * `REDRAWN`), so the card actions paint again what they hold.
 *
 * A view standing hidden beside another (`Hidden`) draws only its first screen
 * of cards (`AHEAD`), when the tab is idle, so a press shows it in that frame;
 * the rest are drawn once it shows. Drawing all of them as its rows answered
 * held the tab for a third of a second on each open of a page holding both,
 * where a page opened next waits.
 *
 * The view is `[data-view="updates"]`, saying what it draws for in
 * `data-updates-view` (`UpdatesView`).
 *
 * @module
 */
import { type Later, whenIdle } from '@yaks/ui/idle'
import { fragment } from '@yaks/html/dom'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { REDRAWN } from '@yaks/inbox/actions-browser'
import { anchored, scroller } from '@yaks/ux/anchored'
import { type Update, updateCards } from './update-rows.ts'
import {
  type Apps,
  type Cards,
  cardsView,
  type Placed,
  placedIn,
  type UpdatesView,
} from './updates-view.ts'

/** The Updates cards view. */
export let VIEW = '[data-view="updates"]'

/** How many cards a hidden view draws ahead of being shown: a screen of
 * them. */
export let AHEAD = 8

/** A view the cards stand in that can be hidden: whether it is now, and the
 * event `on` hears as it is shown or hidden. */
export type Hidden = { now: () => boolean; on: EventTarget; shown: string }

/** What a host draws its cards again with. */
export type Redrawing = {
  cards: Cards
  /** The host's other words holding updates (`updatesIn`), each with the
   * line that asks for a space's. */
  also?: Record<string, (space: string) => string>
  /** The apps the cards of a space link to: the line asking for them, and
   * them out of its rows. */
  apps?: {
    line: (space: string) => string
    of: (rows: Bundle[], space: string) => Apps
  }
  /** The rows the page was drawn from. */
  drawn?: Bundle[]
  hidden?: Hidden
  later?: Later
}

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

let reading = (updates: Placed<Update>[], apps: Apps[]) =>
  JSON.stringify([updates, apps])

/** Keep the cards view `root` drawn from `graph`; the answer lets go. While
 * hidden, it draws at most `AHEAD` cards, and `later`. */
export let bindUpdates = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  { cards, also = {}, apps, drawn, hidden: beside, later = whenIdle }:
    Redrawing,
): () => void => {
  let view = JSON.parse(root.dataset.updatesView!) as UpdatesView
  let lines = view.spaces.map(({ eid }) => ({
    eid,
    news: [updateCards, ...Object.values(also)].map((line) =>
      graph.watch(line(eid))
    ),
    apps: apps && graph.watch(apps.line(eid)),
  }))
  let watched = lines.flatMap((l) => [...l.news, ...l.apps ? [l.apps] : []])
  let placed = (rows: Bundle[]) =>
    placedIn(rows, view.spaces, ...Object.keys(also))
  let held = () => placed(lines.flatMap((l) => l.news.flatMap((w) => w.value)))
  let linked = (rows: Bundle[], space: string) => apps?.of(rows, space) ?? []
  let opening = drawn ? placed(drawn) : held()
  // New when the page opened, which opening it read.
  let fresh = new Set(opening.filter((u) => u.unread).map((u) => u.eid))
  let last = drawn
    ? reading(opening, lines.map((l) => linked(drawn, l.eid)))
    : ''
  let hidden = () => !!beside?.now()
  let draw = (most = hidden() ? AHEAD : Infinity) => {
    // The cards and their links are drawn together. A refused read keeps
    // what it last said.
    if (!watched.every((w) => w.ready || w.refused)) return
    let updates = held().map((u) =>
      fresh.has(u.eid) ? { ...u, unread: true } : u
    ).slice(0, most)
    let shelves = lines.map((l) => linked(l.apps?.value ?? [], l.eid))
    let said = reading(updates, shelves)
    if (said == last) return
    last = said
    let byId = new Map(lines.map((l, i) => [l.eid, shelves[i]]))
    let next = root.cloneNode(false) as HTMLElement
    next.append(
      fragment(
        root.ownerDocument,
        cardsView(cards, view, updates, (space) => byId.get(space.eid) ?? []),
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
  beside?.on.addEventListener(beside.shown, viewed)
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
    beside?.on.removeEventListener(beside.shown, viewed)
    for (let stop of off) stop()
    for (let w of watched) w.close()
  }
}

/** Keep every cards view of `doc`, and of each page later laid into it,
 * drawn from the graph `host` gives it. */
export let keepUpdates = (
  doc: Document,
  host: (
    root: HTMLElement,
    view: UpdatesView,
  ) => Redrawing & { graph: Pick<Client, 'watch'> },
): void => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { graph, ...redrawing } = host(
        root,
        JSON.parse(root.dataset.updatesView!) as UpdatesView,
      )
      let stop = bindUpdates(root, graph, redrawing)
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}
