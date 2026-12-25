/**
 * yaks.app's sidebar drawn again in the browser from the tab's page graph
 * (D-475 step 2). The server draws the side with the person's spaces and the
 * apps of the space it is in (./side-parts.ts `sideParts`) and writes what it
 * needs to draw them again on it (`data-side-view`). Here the page graph
 * watches the same rows (./side-rows.ts) and the Updates waiting on the
 * person (./update-waiting.ts), and each time they change the side's
 * selector, its Updates across spaces and its apps are drawn from them and
 * laid over the ones on screen (@yaks/ui/navigate `morph`), and every
 * Updates badge on the page, the space's Updates and the phone's Menu among
 * them, is counted again (`countAcross`). An app's menu is drawn here when
 * its link first wants it. The rest of the side is the page's.
 *
 * A watch that has not answered leaves what the server drew: the badges
 * keep the counts the page was drawn with (`SideView` `counts`) until the
 * count watch answers. On reconnect, they keep its last answer while it
 * resyncs.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { fragment } from '@yaks/html/dom'
import { present, type Sidebar } from '@yaks/ux/sidebar'
import type { Bundle } from '@yaks/graph'
import type { Client, Watch } from '@yaks/client'
import { afterPaint, morph, PAGE, SHOWN, type Swapped } from '@yaks/ui/navigate'
import { countOf, type Counts, section } from './places.ts'
import { sideMenu, sideParts, type SideView } from './side-parts.ts'
import { ActionMenu, WANTED } from '@yaks/ux/context-menu'
import type { MarkedApp } from '@yaks/platform/routes'
import { appsOf, pickedOf, SIDE_SPACES, sideApps } from './side-rows.ts'
import { spaceTrash } from './space-pages.ts'
import { UPDATE_WAITING, waitingCounts } from './update-waiting.ts'
import { askTarget } from '@yaks/ux/context-menu-browser'
import type { MenuEntity } from '@yaks/ux/context-menu'
import { switchPage } from './space-switch.ts'

// Keep an open selector and its placement when its rows redraw.
let OPEN = {
  keeps: (node: Element, name: string) =>
    name == 'open' || name == 'style' && node.matches('.Menu-popover'),
}

/** The side drawn from rows: the element that says how. */
export let SIDE = '[data-side-view]'

// The element `node` draws, in `doc`.
let made = (doc: Document, node: ReactNode) =>
  fragment(doc, node).firstElementChild!

// Lay `next` over the region `part` of `root`, or put it in before `before`
// where the page has none, or take the region away where `next` is none.
let place = (
  root: Element,
  part: string,
  next: Element | null,
  before?: string,
) => {
  let was = root.querySelector(`[data-side-part="${part}"]`)
  if (was && next) morph(was, next)
  else if (was) was.remove()
  else if (next && before) {
    let at = root.querySelector(before)
    at?.parentNode?.insertBefore(next, at)
  }
}

/** Count each Updates badge in `doc` again from `counts` (@yaks/dashboard/places
 * `acrossBadge`): its space's, or every space's where it names none, and the
 * lists' rows the page added to it. */
export let countAcross = (doc: ParentNode, counts: Counts): void => {
  for (let badge of doc.querySelectorAll<HTMLElement>('[data-across]')) {
    let count = countOf(counts, badge.dataset.across)!
    let n = count + Number(badge.dataset.plus ?? 0)
    let text = n ? String(n) : ''
    // What the lists' rows are added to as they come in (`data-plus`,
    // @yaks/operator/operator-lists-browser). Only what moved is written, so a count
    // said again leaves the side as it was.
    if (badge.dataset.plus != null && badge.dataset.count != String(count)) {
      badge.dataset.count = String(count)
    }
    if (badge.textContent != text) badge.textContent = text
    if (badge.hidden != !n) badge.hidden = !n
  }
}

// Say how many of `what` there are on the side's plain count of them.
let tallied = (root: ParentNode, what: string, n: number) => {
  let badge = root.querySelector<HTMLElement>(`[data-tally=${what}]`)
  if (!badge) return
  if (badge.textContent != String(n)) badge.textContent = String(n)
  if (badge.hidden != !n) badge.hidden = !n
}

/** Draw `root`'s parts again from `rows`: the spaces, the apps of its space,
 * and the Updates waiting, each where its watch has answered, then count
 * every Updates badge on the page from them. */
export let drawSide = (
  root: HTMLElement,
  view: SideView,
  rows: {
    spaces?: Bundle[]
    apps?: Bundle[]
    waiting?: Bundle[]
    binned?: Bundle[]
  },
  choice?: Sidebar,
): void => {
  drawParts(root, view, rows, choice)
  if (choice) present(root, choice)
  if (rows.binned) tallied(root, 'binned', rows.binned.length)
  if (rows.waiting) {
    countAcross(root.ownerDocument, waitingCounts(rows.waiting))
  }
}

let drawParts = (
  root: HTMLElement,
  view: SideView,
  rows: { spaces?: Bundle[]; apps?: Bundle[]; waiting?: Bundle[] },
  choice?: Sidebar,
) => {
  if (!rows.spaces) return
  let doc = root.ownerDocument
  let counts = rows.waiting && waitingCounts(rows.waiting)
  let collapsed = choice?.collapsed ?? false
  let apps = view.talk && rows.apps ? appsOf(rows.apps, view.talk.space) : []
  let spaces = pickedOf(rows.spaces)
  let operator = spaces.find((s) => s.slug == view.here.slug)?.operator ??
    view.here.operator
  if (operator && root.dataset.operatorName != operator) {
    root.dataset.operatorName = operator
  }
  let parts = sideParts(view, spaces, apps, counts)
  let whose = root.querySelector('.Sidebar_Whose')
  if (whose) {
    morph(
      whose,
      made(doc, h('div', { className: 'Sidebar_Whose' }, parts.picker)),
      OPEN,
    )
  }
  if (!view.talk) return
  place(
    root,
    'side-personal',
    parts.personal ? made(doc, section(parts.personal, collapsed)) : null,
    '.Sidebar_Space',
  )
  if (rows.apps && parts.apps) {
    place(root, 'side-apps', made(doc, section(parts.apps, collapsed)))
  }
}

/** Keep the side of each page the navigator lays in drawn from the tab's
 * page graph, `graph` for the person the page was drawn for. */
export let bindSide = (
  doc: Document,
  graph: (person: string) => Pick<Client, 'watch'>,
  choice?: (person: string) => Sidebar | undefined,
  /** Attach an item to the conversation of the space `here`, where the page
   * has one. */
  askAbout?: (doc: Document, item: MenuEntity, here: string) => unknown,
): () => void => {
  let held: { key: string; watches: Watch[]; waiting?: Bundle[] } | undefined
  let close = () => {
    for (let w of held?.watches ?? []) w.close()
    held = undefined
  }
  let viewOf = (root: HTMLElement | null): SideView | undefined => {
    let said = root?.dataset.sideView
    return said ? JSON.parse(said) : undefined
  }
  let draw = () => {
    let root = doc.querySelector<HTMLElement>(SIDE)
    let view = viewOf(root)
    if (!root || !view || !held) return
    let [spaces, apps, waiting, binned] = held.watches
    let rows = (w?: Watch) => w?.ready ? w.value : undefined
    if (waiting?.ready) held.waiting = waiting.value
    drawSide(root, view, {
      spaces: rows(spaces),
      apps: rows(apps),
      waiting: held.waiting,
      binned: rows(binned),
    }, choice?.(view.person))
  }
  let ask = (e: Event) => {
    let item = askTarget(e.target)
    if (!item) return
    let view = viewOf(doc.querySelector<HTMLElement>(SIDE))
    if (view) void askAbout?.(doc, item, view.here.slug)
  }
  let page = () => {
    let root = doc.querySelector<HTMLElement>(SIDE)
    let view = viewOf(root)
    if (root && view?.here.operator) {
      root.dataset.operatorName = view.here.operator
    }
    let lines = view
      ? [
        SIDE_SPACES,
        ...view.talk ? [sideApps(view.talk.space), UPDATE_WAITING] : [],
        // Only its owner is shown the space's trash.
        ...view.talk && view.here.owner ? [spaceTrash(view.talk.space)] : [],
      ]
      : []
    let key = view ? [view.person, ...lines].join(' ') : ''
    if (key != held?.key) {
      close()
      if (view) {
        // In the order `draw` takes them: spaces, apps, waiting, trash.
        let watches = lines.map((line) => graph(view.person).watch(line))
        held = { key, watches }
        for (let w of watches) w.subscribe(draw)
      }
    }
    draw()
  }
  // The navigator can show a different chat, app or list in the same frame.
  // Its switch links follow even before the spaces watch answers.
  let shown = (event: Event) => {
    let root = doc.querySelector<HTMLElement>(SIDE)
    let view = viewOf(root)
    if (!root || !view?.talk) return
    let { pathname, search } = new URL(
      (event as CustomEvent<Swapped>).detail.url,
    )
    let href = view.talk.here = pathname + search
    root.dataset.sideView = JSON.stringify(view)
    for (
      let link of root.querySelectorAll<HTMLAnchorElement>(
        '[data-space-choice]',
      )
    ) {
      link.setAttribute(
        'href',
        switchPage({ href }, { slug: link.dataset.spaceChoice! }),
      )
    }
  }
  // An app's menu, drawn as its link first wants it (./side-parts.ts
  // `sideMenu`), beside the side's parts, which its redraws leave alone.
  let wanted = (event: Event) => {
    let item = (event.target as Element).closest('[data-side-app]') as
      | HTMLElement
      | null
    let root = item?.closest<HTMLElement>(SIDE)
    let view = viewOf(root ?? null)
    if (!item || !root || !view) return
    let menu = sideMenu(view, JSON.parse(item.dataset.sideApp!) as MarkedApp)
    if (menu?.id == (event as CustomEvent<string>).detail) {
      root.append(made(doc, h(ActionMenu, menu)))
    }
  }
  // A swap draws the side its page came with, and the side is drawn again
  // from the rows in the task after the frame that shows it (@yaks/ui/navigate
  // `afterPaint`): drawn in the press, it held up the first frame of a press
  // from one Operator conversation to another (bug 3453fc6a).
  let bound = true
  let swapped = () => afterPaint(doc.defaultView, () => bound && page())
  page()
  doc.addEventListener(PAGE, swapped)
  doc.addEventListener(SHOWN, shown)
  doc.addEventListener(WANTED, wanted)
  doc.addEventListener('click', ask)
  return () => {
    bound = false
    doc.removeEventListener(PAGE, swapped)
    doc.removeEventListener(SHOWN, shown)
    doc.removeEventListener(WANTED, wanted)
    doc.removeEventListener('click', ask)
    close()
  }
}
