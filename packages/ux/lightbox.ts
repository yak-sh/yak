/**
 * A picture opened over the page (@yaks/ui `Lightbox`): the shell a page
 * draws once, and the arithmetic of zooming, panning and stepping that
 * `lightboxes` (./lightbox-browser.ts) moves it by.
 *
 * Opening a picture flies it from its place on the page to the frame, and
 * closing flies it back (`flight`).
 *
 * A `View` is the picture's scale and its offset from the stage's middle, in
 * pixels. Zooming keeps the point under the finger or pointer where it is,
 * and the picture never leaves an empty edge it could have covered.
 *
 * ```ts
 * import { bounded, stepped, zoomAt } from '@yaks/ux/lightbox'
 * import { equal } from '@yaks/testing'
 *
 * // Twice as large about a point 100px right of the middle: the middle
 * // moves left, so the point stays put.
 * equal(zoomAt({ scale: 1, x: 0, y: 0 }, 2, 100, 0), { scale: 2, x: -100, y: 0 })
 * // Back to its fit, it is centred again.
 * equal(zoomAt({ scale: 2, x: -100, y: 0 }, .25, 0, 0), { scale: 1, x: 0, y: 0 })
 * // A 400×300 picture twice as large on a 500×700 stage pans 150px across
 * // and not at all down, where it still fits.
 * equal(bounded({ scale: 2, x: -400, y: 80 }, 400, 300, 500, 700), { scale: 2, x: -150, y: 0 })
 * equal([stepped(0, 3, -1), stepped(0, 3, 1), stepped(2, 3, 1)], [0, 1, 2])
 * // A 400×200 picture drawn instead over a 100px square thumbnail at the
 * // page's corner: half its size, covering the square, its sides cut off.
 * equal(
 *   flight(
 *     { left: 0, top: 0, width: 100, height: 100 },
 *     { left: 100, top: 100, width: 400, height: 200 },
 *   ),
 *   {
 *     transform: 'translate(-250px, -150px) scale(0.5)',
 *     clipPath: 'inset(0px 100px round 0px)',
 *   },
 * )
 * ```
 *
 * @module
 */
import { createElement as h, type ReactElement } from 'react'
import { icons, Lightbox } from '@yaks/ui/Lightbox'

/** How a picture is shown: its scale and its offset from the middle. */
export type View = { scale: number; x: number; y: number }

/** The picture fit to the stage. */
export let FIT: View = { scale: 1, x: 0, y: 0 }
/** The largest a picture is drawn, over its fit. */
export let MOST = 8
/** How far a finger moves sideways on a fit picture to step to the next. */
export let SWIPE = 48

/** `view` scaled by `factor` about the point `px`, `py` from the middle. */
export let zoomAt = (
  { scale, x, y }: View,
  factor: number,
  px: number,
  py: number,
): View => {
  let next = Math.min(MOST, Math.max(1, scale * factor))
  if (next == 1) return FIT
  let k = next / scale
  return { scale: next, x: px - (px - x) * k, y: py - (py - y) * k }
}

/** `view` kept over the stage: a `width`×`height` picture (as fit) on a
 * `w`×`h` stage pans no further than its edges, and stays centred along a
 * side it does not fill. */
export let bounded = (
  view: View,
  width: number,
  height: number,
  w: number,
  h: number,
): View => {
  let keep = (at: number, size: number, room: number) => {
    let most = Math.max(0, (size * view.scale - room) / 2)
    return Math.min(most, Math.max(-most, at)) + 0
  }
  return {
    scale: view.scale,
    x: keep(view.x, width, w),
    y: keep(view.y, height, h),
  }
}

/** The picture `by` from `at` among `count`, going no further than the
 * first or the last. */
export let stepped = (at: number, count: number, by: number): number =>
  Math.min(count - 1, Math.max(0, at + by))

/** A box on the screen, in pixels from the viewport's top left. */
export type Box = { left: number; top: number; width: number; height: number }

/** How a picture laid out at `to` is drawn to stand at `from` instead, as
 * the small picture it was opened from: moved, scaled evenly until it
 * covers `from`, and cut to it with `from`'s `round` corners, as a
 * thumbnail crops it. */
export let flight = (
  from: Box,
  to: Box,
  round = 0,
): { transform: string; clipPath: string } => {
  let s = Math.max(from.width / to.width, from.height / to.height)
  let dx = from.left + from.width / 2 - (to.left + to.width / 2)
  let dy = from.top + from.height / 2 - (to.top + to.height / 2)
  let y = Math.max(0, (to.height - from.height / s) / 2)
  let x = Math.max(0, (to.width - from.width / s) / 2)
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${s})`,
    clipPath: `inset(${y}px ${x}px round ${round / s}px)`,
  }
}

/** The one picture frame a page draws, filled by `lightboxes`. */
export let LightboxShell = (): ReactElement =>
  h(
    Lightbox,
    { id: 'lightbox', 'aria-label': 'Picture' },
    h(Lightbox.Stage, { tabIndex: -1 }, h(Lightbox.Image, { alt: '' })),
    h(Lightbox.Close, {
      of: icons.close,
      label: 'Close',
      'data-lightbox-close': '',
    }),
    h(Lightbox.Prev, {
      of: icons.prev,
      label: 'Previous picture',
      hidden: true,
      'data-lightbox-step': '-1',
    }),
    h(Lightbox.Next, {
      of: icons.next,
      label: 'Next picture',
      hidden: true,
      'data-lightbox-step': '1',
    }),
    h(Lightbox.Count, { 'aria-live': 'polite' }),
  )
