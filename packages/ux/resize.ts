import { inPage } from '@yaks/ui/in-page'
/**
 * A pane the person resizes by its edge: a grip (`data-resize`, a focusable
 * `separator`) stands on the edge of the pane it names (`aria-controls`), on
 * the pane's `left` or `right` (`data-resize`'s value, the side the grip is
 * on). Dragging the grip moves the edge with the pointer; with the grip
 * focused, the arrow keys move it a step, a bigger one with Shift, and Home
 * and End take it to its narrowest and widest. The pane's width is its
 * `--shell-aside` (@yaks/ui `Shell`), held between the pane's own computed
 * `min-width` and `max-width`, so its sheet says how narrow and wide it goes.
 *
 * Once a drag ends, or a moment after the last key, the width is kept: posted
 * as the grip's `data-resize-name` to its `data-resize-action`, where the
 * page keeps it for the person and draws it again on every page. A double
 * press on the grip gives the pane back its sheet's width, posting none.
 *
 * ```ts
 * import { held, keyed, widened } from '@yaks/ux/resize'
 * import { equal } from '@yaks/testing'
 *
 * // A pane on the page's right, its grip on its left: moving left widens.
 * equal(widened('left', 320, -40), 360)
 * equal(widened('right', 320, -40), 280)
 * equal(held(500, 256, 480), 480)
 * equal(keyed('left', 'ArrowLeft', false, 320, 256, 640), 336)
 * equal(keyed('left', 'ArrowRight', true, 320, 256, 640), 256)
 * equal(keyed('left', 'End', false, 320, 256, 640), 640)
 * equal(keyed('left', 'a', false, 320, 256, 640), undefined)
 * ```
 *
 * @module
 */

/** The side of its pane a grip stands on. */
export type Side = 'left' | 'right'

/** How far an arrow key moves the edge, and with Shift, px. */
export let STEP = 16
export let LEAP = 64
/** How long after the last key the width is kept, ms. */
export let SETTLE = 400

/** `width` held between `min` and `max`. */
export let held = (width: number, min: number, max: number): number =>
  Math.round(Math.min(Math.max(width, min), max))

/** The width of a pane `from` wide once its grip on `side` has moved `dx`:
 * a grip on the left widens the pane moving left. */
export let widened = (side: Side, from: number, dx: number): number =>
  side == 'left' ? from - dx : from + dx

/** The width a key on a grip on `side` takes a pane `width` wide to, held
 * between `min` and `max`, or nothing for a key that is not the grip's. */
export let keyed = (
  side: Side,
  key: string,
  shift: boolean,
  width: number,
  min: number,
  max: number,
): number | undefined => {
  if (key == 'Home') return min
  if (key == 'End') return max
  let way = key == 'ArrowLeft' ? -1 : key == 'ArrowRight' ? 1 : 0
  if (!way) return undefined
  return held(widened(side, width, way * (shift ? LEAP : STEP)), min, max)
}

/** What the grips read of the window, and post the width with. */
export type Window = Pick<typeof globalThis, 'getComputedStyle' | 'fetch'>

let px = (s: string, or: number) => {
  let n = parseFloat(s)
  return Number.isFinite(n) ? n : or
}

/** Resize `doc`'s panes by their grips, keeping a width `settle` ms after
 * the last key. */
export let resize = (
  doc: Document,
  win: Window,
  settle = SETTLE,
): () => void => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let grip = (e: Event) =>
    (e.target as Element | null)?.closest?.('[data-resize]') as
      | HTMLElement
      | null
  let paneOf = (g: HTMLElement) =>
    doc.getElementById(g.getAttribute('aria-controls') ?? '')
  let bounds = (pane: HTMLElement) => {
    let style = win.getComputedStyle(pane)
    let width = pane.getBoundingClientRect().width
    return {
      width,
      min: px(style.minWidth, 0),
      max: px(style.maxWidth, Infinity),
    }
  }
  // The grip says how wide its pane is, and how narrow and wide it goes.
  let tell = (g: HTMLElement, pane: HTMLElement) => {
    let { width, min, max } = bounds(pane)
    g.setAttribute('aria-valuenow', String(Math.round(width)))
    g.setAttribute('aria-valuemin', String(Math.round(min)))
    if (Number.isFinite(max)) {
      g.setAttribute('aria-valuemax', String(Math.round(max)))
    }
  }
  let put = (g: HTMLElement, pane: HTMLElement, width?: number) => {
    if (width) pane.style.setProperty('--shell-aside', `${width}px`)
    else pane.style.removeProperty('--shell-aside')
    tell(g, pane)
  }
  let keep = (g: HTMLElement, width?: number) => {
    let action = g.dataset.resizeAction
    if (!action) return
    let body = new FormData()
    body.set(g.dataset.resizeName ?? 'width', width ? String(width) : '')
    win.fetch(action, { method: 'POST', body }).catch(() => {})
  }

  let drag:
    | { g: HTMLElement; pane: HTMLElement; x: number; from: number }
    | undefined
  let down = (e: PointerEvent) => {
    let g = grip(e)
    let pane = g && paneOf(g)
    if (!g || !pane || e.button != 0) return
    e.preventDefault()
    g.setPointerCapture?.(e.pointerId)
    drag = { g, pane, x: e.clientX, from: bounds(pane).width }
    doc.documentElement.dataset.resizing = ''
  }
  let move = (e: PointerEvent) => {
    if (!drag) return
    let { min, max } = bounds(drag.pane)
    let side = drag.g.dataset.resize as Side
    put(
      drag.g,
      drag.pane,
      held(widened(side, drag.from, e.clientX - drag.x), min, max),
    )
  }
  let up = () => {
    let d = drag
    drag = undefined
    delete doc.documentElement.dataset.resizing
    // A press that moved nothing keeps nothing, so a double press resets.
    let width = d && Math.round(bounds(d.pane).width)
    if (d && width != Math.round(d.from)) keep(d.g, width)
  }
  let key = (e: KeyboardEvent) => {
    let g = grip(e)
    let pane = g && paneOf(g)
    if (!g || !pane) return
    let { width, min, max } = bounds(pane)
    let to = keyed(
      g.dataset.resize as Side,
      e.key,
      e.shiftKey,
      width,
      min,
      max,
    )
    if (to == undefined) return
    e.preventDefault()
    put(g, pane, to)
    clearTimeout(timer)
    timer = setTimeout(() => keep(g, to), settle)
  }

  let focus = (e: FocusEvent) => {
    let g = grip(e)
    let pane = g && paneOf(g)
    if (g && pane) tell(g, pane)
  }
  let reset = (e: MouseEvent) => {
    let g = grip(e)
    let pane = g && paneOf(g)
    if (!g || !pane) return
    put(g, pane)
    keep(g)
  }

  doc.addEventListener('focusin', focus)
  doc.addEventListener('dblclick', reset)
  doc.addEventListener('pointerdown', down)
  doc.addEventListener('pointermove', move)
  doc.addEventListener('pointerup', up)
  doc.addEventListener('pointercancel', up)
  doc.addEventListener('keydown', key)
  return () => {
    clearTimeout(timer)
    doc.removeEventListener('focusin', focus)
    doc.removeEventListener('dblclick', reset)
    doc.removeEventListener('pointerdown', down)
    doc.removeEventListener('pointermove', move)
    doc.removeEventListener('pointerup', up)
    doc.removeEventListener('pointercancel', up)
    doc.removeEventListener('keydown', key)
  }
}

if (inPage()) resize(document, globalThis)
