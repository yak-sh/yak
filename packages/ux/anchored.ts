/**
 * A list in a browser that stays where its reader left it while things load:
 * where they are is an item and how far into it their view begins
 * (./anchor.ts), so earlier items put above,
 * an image or a code block above sizing in, a fold opening and items arriving
 * below all leave the item they were reading where it was on the screen. A
 * reader at the end follows it, and stays at it as items arrive and a reply
 * grows, until they scroll up from it. A list whose newest come at its top
 * (`edge: 'start'`) is followed at its top the same way. Items that arrive at
 * the edge while the reader is away from it are unseen until they come back
 * to it, those the owner says count (`counts`): a conversation counts the
 * words written to its reader, not the steps taken meanwhile.
 *
 * It watches what the list holds (`content`) and the place that scrolls it
 * (`pane`), and puts the reader back after every change, before it is
 * painted. The browser's own scroll anchoring is turned off on the pane while
 * it holds it, since the two would both move the reader. It draws nothing,
 * and works on any list drawn into the page, by a renderer or by hand.
 *
 * @module
 */

import {
  anchorAt,
  type Box,
  follows,
  rekey,
  topOf,
  type ViewportState,
} from './anchor.ts'

/** What it holds the reader in. */
export type AnchoredOptions = {
  /** What holds the list: its changes and its size are watched. */
  content: Element
  /** The list's items in order. */
  rows: () => Iterable<Element>
  /** What an item is known by: its `id`, unless told otherwise. */
  key?: (row: Element) => string | null
  /** The edge its newest items come at, which a reader standing there
   * follows: its end (a conversation), unless told its start. */
  edge?: 'start' | 'end'
  /** Whether it starts following that edge (it does). */
  follow?: boolean
  /** Told when the reader comes to the edge, or leaves it. */
  onFollow?: (follow: boolean) => void
  /** Whether an item arriving at the edge the reader is away from is one
   * they haven't seen: every one, unless told. */
  counts?: (row: Element) => boolean
  /** Told when an item that counts arrives at the edge the reader is away
   * from, and when they come back to it. */
  onUnseen?: (unseen: boolean) => void
  /** While true it neither moves the reader nor reads where they are: the
   * list is hidden, or something is shown over it. */
  idle?: () => boolean
}

/** A list holding its reader. */
export type Anchored = {
  /** Take the reader to the edge, to follow it; sliding there, unless they
   * asked for less motion. */
  newest: (slide?: boolean) => void
  /** Take where the reader is now as their place, after something else moved
   * them: following the edge if they are at it, unless told otherwise. */
  read: (follow?: boolean) => void
  /** Put the reader back where they were, after the list changed. Changes it
   * can see are held at once; this is for one it can't. */
  hold: () => void
  /** Whether the reader follows the edge. */
  follows: () => boolean
  /** Whether an item that counts arrived at the edge since the reader left
   * it. */
  unseen: () => boolean
  /** Let the reader go. */
  stop: () => void
}

/** The nearest place around `at` that scrolls, or the page. */
export let scroller = (at: Element): HTMLElement => {
  let doc = at.ownerDocument
  let win = doc.defaultView
  for (let p = at.parentElement; p; p = p.parentElement) {
    let y = win?.getComputedStyle?.(p).overflowY
    if (y == 'auto' || y == 'scroll') return p
  }
  return (doc.scrollingElement ?? doc.documentElement) as HTMLElement
}

/** Hold `pane`'s reader in place as its list changes. */
export let anchored = (pane: HTMLElement, o: AnchoredOptions): Anchored => {
  let doc = pane.ownerDocument
  let win = doc.defaultView
  let page = pane == (doc.scrollingElement ?? doc.documentElement)
  let state: ViewportState = { follow: o.follow ?? true }
  let ids: string[] = []
  let y = pane.scrollTop
  // Sliding to the edge: the end it slides to moves as the list grows.
  let sliding = false
  let unseen = false
  let idle = () => o.idle?.() ?? false
  let key = o.key ?? ((row: Element) => row.id)
  let start = o.edge == 'start'
  let edge = () =>
    !pane.clientHeight ||
    (start
      ? pane.scrollTop <= 2
      : pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2)
  // Each item where it is, measured from the top of what the pane shows.
  let laid = (): Box[] => {
    let top = page ? 0 : pane.getBoundingClientRect().top + pane.clientTop
    let boxes: Box[] = []
    for (let el of o.rows()) {
      let id = key(el)
      if (!id) continue
      let r = el.getBoundingClientRect()
      boxes.push({ id, top: r.top - top, height: r.height })
    }
    return boxes
  }
  let see = (now: boolean) => {
    if (now == unseen) return
    unseen = now
    o.onUnseen?.(now)
  }
  // The list's ids are now `now`: any that came at the edge while the reader
  // was away from it, past the ids they knew, may be unseen.
  let known = (now: string[]) => {
    let was = new Set(ids)
    let had = (id: string) => was.has(id)
    let first = start ? now.findLastIndex(had) : now.findIndex(had)
    let came = new Set(
      first < 0
        ? []
        : now.filter((id, i) => !had(id) && (start ? i < first : i > first)),
    )
    ids = now
    if (state.follow || unseen || !came.size) return
    let counts = o.counts ?? (() => true)
    for (let el of o.rows()) {
      let id = key(el)
      if (id && came.has(id) && counts(el)) return see(true)
    }
  }
  let follow = (now: boolean) => {
    if (!now) sliding = false
    else see(false)
    if (now == state.follow) return
    state.follow = now
    o.onFollow?.(now)
  }
  let read = () => {
    let boxes = laid()
    state.anchor = anchorAt(boxes)
    known(boxes.map((b) => b.id))
    y = pane.scrollTop
  }
  let toEdge = (slide: boolean) => {
    let top = start ? 0 : pane.scrollHeight
    if (pane.scrollTo) {
      pane.scrollTo({ top, behavior: slide ? 'smooth' : 'instant' })
    } else pane.scrollTop = top
    sliding = slide
    y = pane.scrollTop
  }
  let hold = () => {
    if (idle()) return
    if (state.follow) {
      if (!edge()) toEdge(sliding)
      return
    }
    if (!state.anchor) return read()
    let boxes = laid()
    let now = boxes.map((b) => b.id)
    state.anchor = rekey(state.anchor, ids, now)
    known(now)
    let by = state.anchor && topOf(state.anchor, boxes)
    if (by && Math.abs(by) >= 1) pane.scrollTop += by
    y = pane.scrollTop
  }
  let scrolled = () => {
    if (idle()) return
    let now = pane.scrollTop
    let was = y
    let at = edge()
    if (at) sliding = false
    // Where they are first: their owner may draw again when told they left
    // the edge. A slide moves toward the edge; any move away leaves it.
    read()
    let way = start ? -1 : 1
    follow(follows(state.follow, { was: was * way, now: now * way, end: at }))
  }
  let heard = page ? doc : pane
  heard.addEventListener('scroll', scrolled, { passive: true })
  let anchoring = pane.style.overflowAnchor
  pane.style.overflowAnchor = 'none'
  let changes = win?.MutationObserver ? new win.MutationObserver(hold) : null
  changes?.observe(o.content, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  let sizes = win?.ResizeObserver ? new win.ResizeObserver(hold) : null
  sizes?.observe(o.content)
  if (!page) sizes?.observe(pane)
  win?.addEventListener('resize', hold)
  read()
  hold()
  return {
    newest: (slide = false) => {
      if (idle()) return
      follow(true)
      let smooth = slide &&
        !!win?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
      toEdge(smooth)
    },
    read: (to?: boolean) => {
      if (idle()) return
      read()
      follow(to ?? edge())
    },
    hold,
    follows: () => state.follow,
    unseen: () => unseen,
    stop: () => {
      heard.removeEventListener('scroll', scrolled)
      win?.removeEventListener('resize', hold)
      changes?.disconnect()
      sizes?.disconnect()
      pane.style.overflowAnchor = anchoring
    },
  }
}
