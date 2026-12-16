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

import { type Align, place, placeAt } from './placement.ts'
import { resizes } from './resizes.ts'
export { type Align, place, placeAt } from './placement.ts'

let moved = 'yak-float-move'

let followViewport = (doc: Document, put: () => void) => {
  let view = doc.defaultView
  let visible = view?.visualViewport
  view?.addEventListener('resize', put)
  view?.addEventListener('scroll', put, { capture: true, passive: true })
  visible?.addEventListener('resize', put)
  visible?.addEventListener('scroll', put)
  return () => {
    view?.removeEventListener('resize', put)
    view?.removeEventListener('scroll', put, true)
    visible?.removeEventListener('resize', put)
    visible?.removeEventListener('scroll', put)
  }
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
    let ro = resizes(el.ownerDocument.defaultView ?? globalThis, put)
    ro.observe(el)
    return () => ro.disconnect()
  }, [at])

/** What a `Float` is drawn with: the element it springs from, as a ref,
 * which side of it to float on first, and how it lines up across it. */
export type FloatProps = {
  anchor: { current: HTMLElement | null }
  side?: 'above' | 'below' | 'right'
  align?: Align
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
  { anchor, side = 'above', align = 'center', children },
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

  let put = (el: HTMLElement) => {
    if (!anchor.current) return
    let { left, top } = el.style
    place(el, anchor.current.getBoundingClientRect(), side, align)
    if (left != el.style.left || top != el.style.top) {
      let Event = el.ownerDocument.defaultView?.Event ?? globalThis.Event
      el.dispatchEvent(new Event(moved))
    }
  }

  // Live for the life of the component: attach on mount, tear the portal
  // down on unmount. A ResizeObserver re-places when the children resize —
  // a picker's list grows without the parent hearing of it. Window resizes
  // and scrolling containers can also move the anchor.
  useLayoutEffect(() => {
    let el = host.current
    if (!el) return
    let trigger = anchor.current
    let parent = trigger?.closest('.Overlay')
    let layer = trigger?.closest('dialog[open], [popover]') ??
      document.body
    layer.appendChild(el)
    let follow = () => put(el)
    let ro = resizes(el.ownerDocument.defaultView ?? globalThis, follow)
    ro.observe(el)
    if (trigger) ro.observe(trigger)
    parent?.addEventListener(moved, follow)
    let unfollow = followViewport(el.ownerDocument, follow)
    return () => {
      ro.disconnect()
      parent?.removeEventListener(moved, follow)
      unfollow()
      el.remove()
    }
  }, [anchor, side, align])

  // Every commit: re-place, so an anchor that moved is tracked immediately.
  useLayoutEffect(() => {
    let el = host.current
    if (el) put(el)
  })

  return host.current
    ? createPortal(children, host.current)
    : h(Fragment, null, children)
}

// A page runs several independently bundled scripts, each of which may ask
// for the tooltip: the root says it has one.
let tipped = Symbol.for('@yaks/ui/tips')

/** One delegated kit tooltip per document or shadow root, shown on hover or
 * keyboard focus outside clipping ancestors. The anchor may set
 * `--tip-side: right` beside a rail or `none` where its label is visible. */
export let tips = (
  root: Document | ShadowRoot = globalThis.document,
  clock: Clock = system,
): void => {
  if (!root) return
  let doc = 'host' in root ? root.ownerDocument : root
  let main = root == doc ? doc.body : root
  let marked = root as typeof root & { [tipped]?: true }
  if (!main || marked[tipped]) return
  marked[tipped] = true

  let tip = doc.createElement('div')
  tip.className = 'Surface_Raised Overlay Tip'
  tip.id = 'yak-tip'
  tip.setAttribute('role', 'tooltip')
  tip.setAttribute('popover', 'manual')
  let host: Element | null = null
  let cancel: (() => void) | undefined
  let drop: (() => void) | undefined
  let visible = (node: Element) =>
    node.isConnected && node.checkVisibility?.() !== false
  let sideOf = (node: Element) =>
    doc.defaultView?.getComputedStyle?.(node).getPropertyValue('--tip-side')
      ?.trim()
  let follow = () => {
    if (!host) return
    let side = sideOf(host)
    if (!visible(host) || side == 'none') return hide()
    place(tip, host.getBoundingClientRect(), side == 'right' ? side : 'above')
  }
  let describe = (node: Element, on: boolean) => {
    let before = node.getAttribute('aria-describedby')
    let ids = (before ?? '').split(' ').filter((id) => id && id != tip.id)
    if (on) ids.push(tip.id)
    let after = ids.join(' ') || null
    if (before == after) return
    if (after) node.setAttribute('aria-describedby', after)
    else node.removeAttribute('aria-describedby')
  }
  let hide = () => {
    drop?.()
    drop = undefined
    cancel?.()
    tip.remove()
    if (host) describe(host, false)
    host = null
  }
  let paint = (node: Element) => {
    let label = node.getAttribute('data-tip') ?? ''
    if (tip.textContent != label) tip.textContent = label
    describe(node, true)
    follow()
  }
  let show = (next: Element | null, wait: number) => {
    if (next == host) return
    hide()
    host = next
    if (!next) return
    cancel = clock.after(wait, () => {
      if (!host || !visible(host) || sideOf(host) == 'none') return hide()
      // Stay in the dialog's or popover's accessible scope, then above it in
      // the top layer.
      let layer = host.closest('dialog[open], [popover]') ?? main
      layer.appendChild(tip)
      let close = openOverlay(tip, hide, { opener: null })
      tip.showPopover?.()
      paint(host)
      let unfollow = followViewport(doc, follow)
      // Scroll events inside a shadow tree stay in that tree.
      if (root != doc) root.addEventListener('scroll', follow, true)
      drop = () => {
        close()
        unfollow()
        if (root != doc) root.removeEventListener('scroll', follow, true)
      }
    })
  }
  let target = (node: EventTarget | null) =>
    (node as Element)?.closest?.('[data-tip]:not([data-tip=""])') ?? null

  let hover: { node: Element; x: number; y: number; steady: boolean } | null =
    null
  let dismissed: Element | null = null
  let activated: Element | null = null
  let Observer = doc.defaultView?.MutationObserver
  // A redraw can replace the hovered button or rewrite its hint. Keep the
  // same popover open and move its description to the element under the mouse.
  let observer = Observer && new Observer((changes) => {
    if (!hover) return
    let { node, x, y } = hover
    if (!node.isConnected) {
      let next = target(root.elementFromPoint?.(x, y) ?? null)
      if (!next) return point(null, x, y)
      hover.node = next
      if (activated == node) activated = next
      if (dismissed == node) dismissed = next
      if (host == node) {
        describe(node, false)
        host = next
      }
    } else if (
      !changes.some((change) =>
        change.target == node ||
        change.attributeName == 'class' && change.target.contains(node)
      )
    ) return
    if (host == hover.node && tip.isConnected) paint(host)
  })
  let point = (node: Element | null, x: number, y: number) => {
    let previous = hover?.node
    if (previous == node) return
    if (dismissed == previous || dismissed == node) dismissed = null
    if (node) {
      hover = { node, x, y, steady: false }
      observer?.observe(main, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'data-tip', 'aria-describedby'],
      })
      show(node, 300)
    } else {
      hover = null
      observer?.disconnect()
      if (host == previous) hide()
    }
  }
  let pointer = (event: Event) => {
    let e = event as PointerEvent
    if (e.pointerType != 'mouse') return
    let { clientX: x, clientY: y } = e
    let still = hover?.x == x && hover?.y == y
    // Press styling and redraws can dispatch out/over without moving the mouse.
    if (
      hover?.steady && still && (e.type != 'pointerout' || e.relatedTarget) &&
      visible(hover.node)
    ) {
      return
    }
    if (e.type != 'pointermove' || hover?.steady) {
      point(target(e.type == 'pointerout' ? e.relatedTarget : e.target), x, y)
    }
    if (hover) {
      hover.x = x
      hover.y = y
      hover.steady = false
    }
  }
  for (let event of ['pointerover', 'pointerout', 'pointermove']) {
    root.addEventListener(event, pointer)
  }

  let dismiss = (node: Element | null) => {
    if (!node) return
    dismissed = node
    if (hover?.node == node) hover.steady = true
    if (host == node) hide()
  }
  root.addEventListener('click', (e) => activated = target(e.target), true)
  root.addEventListener('toggle', (event: Event) => {
    let e = event as ToggleEvent
    let layer = e.target as Element
    if (layer == tip) return
    if (layer.matches('details.Menu_Fold[open], details[data-menu][open]')) {
      dismiss(target(layer.querySelector(':scope > summary')))
    } else if (e.newState == 'open' && layer.matches('dialog, [popover]')) {
      let source = target(e.source)
      let invoker = [activated, hover?.node, host].find((node) =>
        layer.id &&
        ['popovertarget', 'commandfor'].some((name) =>
          node?.getAttribute(name) == layer.id
        )
      )
      dismiss(source ?? invoker ?? null)
    }
  }, true)
  root.addEventListener('menu-open', (event: Event) => {
    dismiss(target((event as CustomEvent<Element>).detail))
  }, true)

  // Focus that a dialog or popover moves as it opens arrives while it is
  // still opening, when no other popover may open, and its microtasks run
  // before that is done; so the tip of what took focus opens in the next
  // task, unless focus has left it by then (`hide` cancels it).
  // Focus a press gave shows no tip: a tap or click says what it pressed.
  let pressed = false
  root.addEventListener('focusin', (e) => {
    let node = target(e.target)
    if (!pressed && node && node != dismissed) show(node, 0)
  })
  root.addEventListener('focusout', (event: Event) => {
    let e = event as FocusEvent
    if (
      host && host != hover?.node && host == target(e.target) &&
      host != target(e.relatedTarget)
    ) hide()
  })
  root.addEventListener('pointerdown', (event: Event) => {
    let e = event as PointerEvent
    pressed = true
    if (hover && hover.node == target(e.target)) {
      hover.steady = true
      hover.x = e.clientX
      hover.y = e.clientY
    }
  }, true)
  root.addEventListener('keydown', (e: Event) => {
    pressed = false
    if ((e as KeyboardEvent).key == 'Tab' && dismissed != hover?.node) {
      dismissed = null
    }
  }, true)
}
