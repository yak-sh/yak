/** Viewport placement for anchored overlays. @module */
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
