/**
 * What floats, in a browser: the popover primitive (D-58967), whose terminal
 * form is the flow itself. A card on web's canvas lives in a scaled and
 * scrolled plane, and a position:absolute popover is clipped by any overflow
 * ancestor, so tooltips and pickers get cut off. Two escapes are both shut:
 * CSS anchor() won't resolve inside a transformed ancestor (the plane), and
 * position:fixed takes the transformed plane as its containing block, not the
 * viewport.
 *
 * The one door out: getBoundingClientRect() already returns post-transform
 * viewport coordinates, so a node portaled into document.body and fixed at
 * that rect lands on the trigger from anywhere in the plane, and renders at
 * 1:1 whatever the zoom, which is the feature (a picker at zoom 0.4 stays
 * readable). We portal into an `Overlay` within the anchor's native layer
 * or the body. What floats reads the same
 * providers as what stayed.
 *
 * - `Float`: children floated beside an anchor.
 * - `place`, `placeAt`, `usePlaceAt`: a fixed element put on a rect or a
 *   point, clamped to the viewport.
 * - `tips`: the house tooltip, for every `[data-tip]`.
 *
 * @module
 */

import {
  createElement as h,
  Fragment,
  type FunctionComponent,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'
import { type Clock, system } from '@yaks/fp'
import { openOverlay } from './overlays.ts'

let MARGIN = 6 // keep this many px off every viewport edge
let GAP = 4 // between the trigger and the overlay

let viewport = (el: HTMLElement) => {
  let view = el.ownerDocument.defaultView
  if (
    typeof view?.innerWidth != 'number' || typeof view.innerHeight != 'number'
  ) return
  return { width: view.innerWidth, height: view.innerHeight }
}

/** Place a fixed element centered on the anchor rect's chosen edge, clamped
 * into the viewport and flipped when only the other side has room: a
 * `Float`, and the tooltip. */
export let place = (
  el: HTMLElement,
  rect: DOMRect,
  side: 'above' | 'below',
): void => {
  let frame = viewport(el)
  if (!frame) return
  let w = el.offsetWidth
  let h = el.offsetHeight
  let left = rect.left + rect.width / 2 - w / 2
  left = Math.max(MARGIN, Math.min(left, frame.width - w - MARGIN))
  let above = rect.top - h - GAP
  let below = rect.bottom + GAP
  let fits = (top: number) => top >= MARGIN && top + h <= frame.height - MARGIN
  let [first, second] = side == 'above' ? [above, below] : [below, above]
  let top = fits(first) ? first : fits(second) ? second : first
  top = Math.max(MARGIN, Math.min(top, frame.height - h - MARGIN))
  el.style.left = `${Math.round(left)}px`
  el.style.top = `${Math.round(top)}px`
}

/** Put a fixed element at a point (a context menu, a form): its left edge
 * there, or its right edge for align 'right', its top just below, flipped
 * above when below has no room, clamped like `place`. */
export let placeAt = (
  el: HTMLElement,
  x: number,
  y: number,
  align?: 'right',
): void => {
  let frame = viewport(el)
  if (!frame) return
  let w = el.offsetWidth
  let h = el.offsetHeight
  let left = align == 'right' ? x - w : x
  left = Math.max(MARGIN, Math.min(left, frame.width - w - MARGIN))
  let fits = (top: number) => top >= MARGIN && top + h <= frame.height - MARGIN
  let top = fits(y) ? y : fits(y - h) ? y - h : y
  top = Math.max(MARGIN, Math.min(top, frame.height - h - MARGIN))
  el.style.left = `${Math.round(left)}px`
  el.style.top = `${Math.round(top)}px`
}

/** `placeAt` as a hook: placed after mount, and again whenever the box
 * resizes, since a popover's height is not known until it renders. */
export let usePlaceAt = (
  ref: { current: HTMLElement | null },
  at: { x: number; y: number; align?: 'right' } | null,
): void =>
  useLayoutEffect(() => {
    let el = ref.current
    if (!el || !at || typeof ResizeObserver != 'function') return
    let put = () => placeAt(el, at.x, at.y, at.align)
    put()
    let ro = new ResizeObserver(put)
    ro.observe(el)
    return () => ro.disconnect()
  }, [at])

/** What a `Float` is drawn with: the element it springs from, as a ref, and
 * which side of it to float on first. */
export type FloatProps = {
  anchor: { current: HTMLElement | null }
  side?: 'above' | 'below'
  children?: ReactNode
}

/**
 * `<Float anchor={ref} side>{…}</Float>` positions a fixed `Overlay` on the
 * anchor's live rect. The
 * anchor is a ref, not an element: the child that owns it may mount in the
 * same commit as this Float, so `.current` is read in the layout effect,
 * after the DOM exists. The children keep their own focus, keys and state,
 * as any children do.
 */
export let Float: FunctionComponent<FloatProps> = (
  { anchor, side = 'above', children },
) => {
  // A terminal's document has no body: children stay in the flow. Hooks
  // still run in either host, but only the browser attaches a portal.
  let host = useRef<HTMLDivElement | null>(null)
  if (
    !host.current && globalThis.document?.body &&
    typeof ResizeObserver == 'function'
  ) {
    host.current = document.createElement('div')
    host.current.className = 'Overlay'
  }

  let put = (el: HTMLElement) =>
    anchor.current && place(el, anchor.current.getBoundingClientRect(), side)

  // Live for the life of the component: attach on mount, tear the portal
  // down on unmount. A ResizeObserver re-places when the children resize —
  // a picker's list grows without the parent hearing of it. Window resizes
  // and scrolling containers can also move the anchor.
  useLayoutEffect(() => {
    let el = host.current
    if (!el) return
    let layer = anchor.current?.closest('dialog[open], [popover]') ??
      document.body
    layer.appendChild(el)
    let follow = () => put(el)
    let ro = new ResizeObserver(follow)
    ro.observe(el)
    addEventListener('resize', follow)
    addEventListener('scroll', follow, { capture: true, passive: true })
    return () => {
      ro.disconnect()
      removeEventListener('resize', follow)
      removeEventListener('scroll', follow, true)
      el.remove()
    }
  }, [])

  // Every commit: re-place, so an anchor that moved is tracked immediately.
  useLayoutEffect(() => {
    let el = host.current
    if (el) put(el)
  })

  return host.current
    ? createPortal(children, host.current)
    : h(Fragment, null, children)
}

let tipped = new WeakSet<Document>()

/** One delegated kit tooltip per document, shown on hover or keyboard focus,
 * above its anchor and outside clipping ancestors. */
export let tips = (
  doc: Document = globalThis.document,
  clock: Clock = system,
): void => {
  if (!doc?.body || tipped.has(doc)) return
  tipped.add(doc)

  let tip = doc.createElement('div')
  tip.className = 'Overlay Tip'
  tip.id = 'yak-tip'
  tip.setAttribute('role', 'tooltip')
  tip.setAttribute('popover', 'manual')
  let host: Element | null = null
  let cancel: (() => void) | undefined
  let drop: (() => void) | undefined
  let hide = () => {
    drop?.()
    drop = undefined
    cancel?.()
    tip.remove()
    if (host) {
      let ids = (host.getAttribute('aria-describedby') ?? '').split(' ')
        .filter((id) => id && id != tip.id)
      if (ids.length) host.setAttribute('aria-describedby', ids.join(' '))
      else host.removeAttribute('aria-describedby')
    }
    host = null
  }
  let show = (next: Element | null, wait?: number) => {
    hide()
    host = next
    if (!next) return
    let put = () => {
      if (host != next) return
      tip.textContent = next.getAttribute('data-tip') ?? ''
      // Stay in the dialog's or popover's accessible scope, then above it in
      // the top layer.
      let layer = next.closest('dialog[open], [popover]') ?? doc.body
      layer.appendChild(tip)
      drop = openOverlay(tip, hide, { opener: null })
      tip.showPopover?.()
      let ids = next.getAttribute('aria-describedby')
      next.setAttribute(
        'aria-describedby',
        [ids, tip.id].filter(Boolean).join(' '),
      )
      place(tip, next.getBoundingClientRect(), 'above')
    }
    if (wait == null) put()
    else cancel = clock.after(wait, put)
  }
  let target = (e: Event) =>
    (e.target as Element)?.closest?.('[data-tip]') ?? null
  doc.addEventListener('pointerover', (e) => {
    if (e.pointerType != 'mouse') return
    let next = target(e)
    if (next != host) show(next, 300)
  })
  doc.addEventListener('pointerout', (e) => {
    if (
      e.pointerType == 'mouse' && host &&
      !host.contains(e.relatedTarget as Node)
    ) {
      hide()
    }
  })
  // Focus that a dialog or popover moves as it opens arrives while it is
  // still opening, when no other popover may open, and its microtasks run
  // before that is done; so the tip of what took focus opens in the next
  // task, unless focus has left it by then (`hide` cancels it).
  doc.addEventListener('focusin', (e) => show(target(e), 0))
  doc.addEventListener('focusout', hide)
  doc.addEventListener('pointerdown', hide, true)
}
