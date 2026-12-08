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
 * Only the reader moves themselves away from the edge: a scroll is theirs
 * within `GESTURE` of their own touch, wheel, key or press, and any other (the
 * browser clamping the pane as the list shrank, a redraw) is a change it puts
 * them back from. Their scroll moves their place by as far as they scrolled,
 * so an item above changing size meanwhile moves nothing they read, and a
 * change heard before their scroll is told of takes it as theirs first, so it
 * never puts them back at an edge they are leaving. A reader whose view
 * reaches the edge follows it, so a list that shrank to fit its pane, or never
 * filled it, is followed.
 *
 * Its owner brings older items at the far edge (`older`): it is told whenever
 * the reader's view is within a screen of that edge, a list too short to
 * scroll included, so they come before the reader reaches it.
 *
 * It watches what the list holds (`content`) and the place that scrolls it
 * (`pane`), and puts the reader back after every change. A reader away from
 * the edge is put back from a reported resize before the frame paints; the
 * rest of the hold comes in the next animation frame. The browser's own scroll
 * anchoring is turned off while it holds the pane, since the two would both
 * move the reader. It draws nothing and works on any list drawn into the
 * page, by a renderer or by hand.
 *
 * @module
 */

import {
  anchorAt,
  follows,
  type Laid,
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
  /** Told, after a change or a scroll, while the reader's view is within a
   * screen of the edge away from the newest: its owner brings older items
   * there if it has any. */
  older?: () => void
}

/** How long, in ms, after the reader's own touch, wheel, key or press a
 * scroll is theirs; each scroll in that time keeps it theirs, through a
 * fling's glide. */
export let GESTURE = 500

// What a key typed into is: keys pressed there move no list.
let EDITABLE = 'input, textarea, select, [contenteditable]'

/** A list holding its reader. */
export type Anchored = {
  /** Take the reader to the edge, to follow it; sliding there, unless they
   * asked for less motion. */
  newest: (slide?: boolean) => void
  /** Take where the reader is now as their place, after something else moved
   * them: following the edge if they are at it, unless told otherwise. */
  read: (follow?: boolean) => void
  /** Put the reader back where they were, after the list changed. Changes it
   * can see are held automatically; this is for one it can't. */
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
  let ids: readonly string[] = []
  let y = pane.scrollTop
  // Sliding to the edge: the end it slides to moves as the list grows.
  let sliding = false
  let unseen = false
  // When the reader last touched, wheeled, pressed or keyed the list.
  let touched = -Infinity
  let clock = () => win?.performance?.now() ?? Date.now()
  let idle = () => o.idle?.() ?? false
  let key = o.key ?? ((row: Element) => row.id)
  let start = o.edge == 'start'
  let edge = () =>
    !pane.clientHeight ||
    (start
      ? pane.scrollTop <= 2
      : pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2)
  // The items, each measured from the top of what the pane shows when it is
  // asked for: a long list is read a few rows a hold, not all of them. One
  // with no size at all is not laid out.
  let laid = (): Laid => {
    let top = page ? 0 : pane.getBoundingClientRect().top + pane.clientTop
    let rows: Element[] = [], ids: string[] = []
    for (let el of o.rows()) {
      let id = key(el)
      if (!id) continue
      rows.push(el)
      ids.push(id)
    }
    let box = (at: number) => {
      let r = rows[at].getBoundingClientRect()
      if (r.width || r.height) return { top: r.top - top, height: r.height }
    }
    return { ids, box }
  }
  let see = (now: boolean) => {
    if (now == unseen) return
    unseen = now
    o.onUnseen?.(now)
  }
  // The list's ids are now `now`: any that came at the edge while the reader
  // was away from it, past the last of the ids they knew, may be unseen. One
  // new among those they knew (items regrouped as earlier ones loaded) came
  // at no edge.
  let known = (now: readonly string[]) => {
    let was = new Set(ids)
    let had = (id: string) => was.has(id)
    let last = start ? now.findIndex(had) : now.findLastIndex(had)
    let came = new Set(
      last < 0
        ? []
        : now.filter((id, i) => !had(id) && (start ? i < last : i > last)),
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
    let now = laid()
    state.anchor = anchorAt(now)
    known(now.ids)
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
  // The owner told, once a turn, while the view is within a screen of the
  // far edge.
  let asking = false, stopped = false
  let near = () => {
    if (!o.older || asking) return
    asking = true
    queueMicrotask(() => {
      asking = false
      if (stopped || idle()) return
      let { scrollHeight = 0, clientHeight = 0, scrollTop = 0 } = pane
      let gap = start ? scrollHeight - clientHeight - scrollTop : scrollTop
      if ((gap || 0) <= (clientHeight || 0)) o.older?.()
    })
  }
  // The view put where the reader's place is in the list as it lies now,
  // and the items that came meanwhile seen, unless told to leave them.
  let settle = (tell = true) => {
    let now = laid()
    state.anchor = rekey(state.anchor, ids, now.ids)
    if (tell) known(now.ids)
    let by = state.anchor && topOf(state.anchor, now)
    if (by && Math.abs(by) >= 1) pane.scrollTop += by
    y = pane.scrollTop
  }
  let place = () => {
    if (state.follow) {
      if (!edge()) toEdge(sliding)
      return
    }
    if (!state.anchor) return read()
    settle()
    // Nothing left past the view: they are at the edge, and follow it.
    if (edge() && !fresh.size) follow(true)
  }
  // Rows put in that the browser has not laid out yet. Until it has, a row
  // drawn with `content-visibility: auto` stands at its guessed height, so a
  // list read meanwhile is shorter than it will be, and the browser clamps
  // the pane to it. Its first size, reported once it is laid out whole,
  // holds the reader again; meanwhile, a reader at the clamped edge is not
  // taken to follow it.
  let fresh = new Set<Element>()
  let watch = (records: MutationRecord[]) => {
    if (!sizes || !records.length) return
    let added = new Set(records.flatMap((r) => [...r.addedNodes]))
    let isNew = (row: Element) => {
      for (
        let at: Node | null = row;
        at && at != o.content;
        at = at.parentNode
      ) {
        if (added.has(at)) return true
      }
      return false
    }
    for (let row of o.rows()) {
      if (fresh.has(row) || !isNew(row)) continue
      let r = row.getBoundingClientRect()
      if (!r.width && !r.height) continue
      fresh.add(row)
      sizes.observe(row)
    }
  }
  // Whether the reader is touching, wheeling or flinging the list now.
  let theirs = () => clock() - touched <= GESTURE
  // Whether the reader scrolled the pane since it was last held or read,
  // and the page has not told of it yet: it moved while they are scrolling,
  // and not to its foot, where the browser clamps a pane whose list shrank.
  let unheard = () =>
    theirs() && Math.abs(pane.scrollTop - y) >= 1 &&
    pane.scrollTop + pane.clientHeight < pane.scrollHeight - 2
  // The reader scrolled the pane from where it was last held: their place
  // moves as far as they scrolled, and whatever moved under them meanwhile
  // (an item above laid out taller, items put in) is put back. A reader
  // following the edge is just where they are.
  let moved = () => {
    let was = y
    let now = pane.scrollTop
    if (!state.follow && state.anchor) {
      let { id, offset } = state.anchor
      state.anchor = { id, offset: offset + now - was }
      settle()
    }
    let at = edge()
    if (at) sliding = false
    // Where they are first: their owner may draw again when told they left
    // the edge. A slide moves toward the edge; any move away leaves it.
    read()
    let way = start ? -1 : 1
    follow(follows(state.follow, { was: was * way, now: now * way, end: at }))
  }
  let hold = () => {
    if (idle()) return
    watch(changes?.takeRecords?.() ?? [])
    // A scroll of the reader's not yet told of (its event comes with the
    // next frame) is theirs: a change heard first would put them back.
    if (unheard()) moved()
    place()
    near()
  }
  let scrolled = () => {
    if (idle()) return
    let t = clock()
    if (t - touched > GESTURE) {
      // Not the reader: the browser clamped the pane, or a slide or a hold
      // moved it. They stay where they were.
      if (sliding && edge()) sliding = false
      if (!sliding) hold()
      return
    }
    touched = t
    moved()
    near()
  }
  // A touch while the list is idle is on what is shown over it, not this
  // list's reader.
  let reader = (ev: Event) => {
    if (idle()) return
    if (ev.type == 'keydown' && (ev.target as Element)?.matches?.(EDITABLE)) {
      return
    }
    touched = clock()
  }
  let heard = page ? doc : pane
  let inputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown']
  for (let type of inputs) {
    heard.addEventListener(type, reader, { passive: true })
  }
  heard.addEventListener('scroll', scrolled, { passive: true })
  let anchoring = pane.style.overflowAnchor
  pane.style.overflowAnchor = 'none'
  let changes = win?.MutationObserver
    ? new win.MutationObserver((records) => {
      if (idle()) return
      watch(records)
      hold()
    })
    : null
  changes?.observe(o.content, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  let resizeFrame: number | null = null
  let sizes = win?.ResizeObserver
    ? new win.ResizeObserver(() => {
      for (let row of fresh) sizes?.unobserve(row)
      fresh.clear()
      // A reader away from the edge is put back before this frame paints
      // what moved them, unless they are scrolling it now. Nothing they are
      // told of changes here, so nothing is drawn while sizes are delivered.
      if (
        !stopped && !idle() && !state.follow && state.anchor &&
        !unheard()
      ) settle(false)
      // Holding can bring other lazy rows into view or have onFollow/onUnseen
      // redraw the transcript. Either can resize a box during delivery.
      resizeFrame ??= win.requestAnimationFrame(() => {
        resizeFrame = null
        if (!stopped) hold()
      })
    })
    : null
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
      near()
    },
    read: (to?: boolean) => {
      if (idle()) return
      read()
      follow(to ?? edge())
      near()
    },
    hold,
    follows: () => state.follow,
    unseen: () => unseen,
    stop: () => {
      stopped = true
      heard.removeEventListener('scroll', scrolled)
      for (let type of inputs) heard.removeEventListener(type, reader)
      win?.removeEventListener('resize', hold)
      changes?.disconnect()
      sizes?.disconnect()
      if (resizeFrame != null) win?.cancelAnimationFrame(resizeFrame)
      pane.style.overflowAnchor = anchoring
    },
  }
}
