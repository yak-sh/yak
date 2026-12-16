/** The visible page, as the person sees it, made in the app's own page.
 * @module */
import paint from 'html2canvas-pro'
import { OMIT } from '@yaks/ux/screen'
import { snapshotScale } from './limits.ts'
import { jpegOf, svgPicture } from './svg-image.ts'

// The painter traverses closed details, including direct text nodes.
// Popovers lose their open state when cloned, so copy only the open ones.
let restore = (copy: Document) => {
  for (let fold of copy.querySelectorAll('details:not([open])')) {
    let summary = fold.querySelector(':scope > summary')
    fold.replaceChildren(...summary ? [summary] : [])
  }
  for (let layer of copy.querySelectorAll<HTMLElement>('[popover]')) {
    layer.showPopover?.()
  }
}

/** The whole viewport at the device's pixel ratio, so its words read as
 * sharp as on the screen. A page may omit protected assets. Form values and
 * the chat stay out.
 *
 * The copy of the page is laid out at the page's own size (its layout
 * viewport), and the picture is the part the person sees (the visual
 * viewport). A phone's keyboard or a pinch shrinks the window's inner size
 * to what is seen: a copy laid out that small draws a full-height app only
 * that tall, and the part seen, further down, came out white.
 *
 * A page with no origin of its own (a walled app or draft) cannot read back
 * a copy laid out in a frame, so it draws itself as an SVG image
 * (./svg-image.ts). */
export let pageImage = async (
  doc: Document,
  render: typeof paint = paint,
): Promise<Blob | null> => {
  let win = doc.defaultView!
  if (win.origin == 'null') return await svgPicture(doc)
  let width = win.innerWidth, height = win.innerHeight
  if (!width || !height) return null
  let root = doc.documentElement
  let seen = win.visualViewport
  let x = seen?.pageLeft ?? win.scrollX, y = seen?.pageTop ?? win.scrollY
  let scale = snapshotScale(win.devicePixelRatio)
  let canvas = await render(doc.body, {
    x,
    y,
    width,
    height,
    windowWidth: Math.max(width, root?.clientWidth ?? 0),
    windowHeight: Math.max(height, root?.clientHeight ?? 0),
    scrollX: win.scrollX,
    scrollY: win.scrollY,
    scale,
    imageTimeout: 1000,
    useCORS: true,
    logging: false,
    ignoreElements: (el) =>
      el.matches(OMIT) ||
      (el.hasAttribute('popover') &&
        win.getComputedStyle(el).display == 'none'),
    onclone: restore,
  })
  return await jpegOf(canvas)
}
