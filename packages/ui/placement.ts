/** Viewport placement for anchored overlays. @module */
let MARGIN = 6 // keep this many px off every viewport edge
let GAP = 4 // between the trigger and the overlay

let viewport = (el: HTMLElement) => {
  let view = el.ownerDocument.defaultView
  if (
    typeof view?.innerWidth != 'number' || typeof view.innerHeight != 'number'
  ) return
  let visible = view.visualViewport
  return visible
    ? new DOMRect(
      visible.offsetLeft,
      visible.offsetTop,
      visible.width,
      visible.height,
    )
    : new DOMRect(0, 0, view.innerWidth, view.innerHeight)
}

let clamp = (at: number, start: number, end: number, size: number) =>
  Math.max(start + MARGIN, Math.min(at, end - size - MARGIN))

let fits = (frame: DOMRect, top: number, height: number) =>
  top >= frame.top + MARGIN && top + height <= frame.bottom - MARGIN

/** Where a floating element lines up across its anchor: centered on it (a
 * tooltip), or from its start edge (a field's suggestions). */
export type Align = 'center' | 'start'

/** Place a fixed element on the anchor rect's chosen edge, centered on it or
 * from its start, clamped into the viewport and flipped when only the other
 * side has room: a `Float`, and the tooltip. The overlay can cap its height
 * using the room available below the anchor (`--float-space-below`) and size
 * itself to the anchor (`--float-anchor-width`) or the visible viewport
 * (`--float-viewport-width`). A right-hand hint wraps in the space beside
 * its anchor (`--float-space-right`) so it never covers the rail. */
export let place = (
  el: HTMLElement,
  rect: DOMRect,
  side: 'above' | 'below' | 'right',
  align: Align = 'center',
  gap = GAP,
): void => {
  let frame = viewport(el)
  if (!frame) return
  let below = rect.bottom + gap
  el.style.setProperty(
    '--float-space-below',
    `${Math.max(0, Math.floor(frame.bottom - below - MARGIN))}px`,
  )
  el.style.setProperty('--float-anchor-width', `${Math.round(rect.width)}px`)
  el.style.setProperty('--float-viewport-width', `${frame.width}px`)
  if (side == 'right') {
    let left = Math.max(frame.left + MARGIN, rect.right + gap)
    el.style.setProperty(
      '--float-space-right',
      `${Math.max(0, Math.floor(frame.right - left - MARGIN))}px`,
    )
    let h = el.offsetHeight
    let y = align == 'start' ? rect.top : rect.top + (rect.height - h) / 2
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(clamp(y, frame.top, frame.bottom, h))}px`
    return
  }
  el.style.removeProperty('--float-space-right')
  let w = el.offsetWidth
  let h = el.offsetHeight
  let left = clamp(
    align == 'start' ? rect.left : rect.left + rect.width / 2 - w / 2,
    frame.left,
    frame.right,
    w,
  )
  let above = rect.top - h - gap
  let [first, second] = side == 'above' ? [above, below] : [below, above]
  let y = fits(frame, first, h)
    ? first
    : fits(frame, second, h)
    ? second
    : first
  let top = clamp(y, frame.top, frame.bottom, h)
  el.style.left = `${Math.round(left)}px`
  el.style.top = `${Math.round(top)}px`
}

/** Put a fixed element at a point (a context menu, a form): its left edge
 * there, or its right edge for align 'right', its top just below; each
 * flipped to the other side of the point when only that side has room, and
 * clamped like `place`. */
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
  let [first, second] = align == 'right' ? [x - w, x] : [x, x - w]
  let wide = (left: number) =>
    left >= frame.left + MARGIN && left + w <= frame.right - MARGIN
  let across = wide(first) ? first : wide(second) ? second : first
  let left = clamp(across, frame.left, frame.right, w)
  let at = fits(frame, y, h) ? y : fits(frame, y - h, h) ? y - h : y
  let top = clamp(at, frame.top, frame.bottom, h)
  el.style.left = `${Math.round(left)}px`
  el.style.top = `${Math.round(top)}px`
}
