/** The visible page, as the person sees it, made in the app's own page.
 * @module */
import paint from 'html2canvas-pro'
import { OMIT } from '@yaks/ux/screen'
import { SNAPSHOT_BYTES, snapshotScale } from './limits.ts'

// The qualities a snapshot is kept at, the first whose bytes fit.
let QUALITIES = [.85, .7, .5]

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
 * that tall, and the part seen, further down, came out white. */
export let pageImage = async (
  doc: Document,
  render: typeof paint = paint,
): Promise<Blob | null> => {
  let win = doc.defaultView!
  let width = win.innerWidth, height = win.innerHeight
  if (!width || !height) return null
  let root = doc.documentElement
  let seen = win.visualViewport
  let canvas = await render(doc.body, {
    x: seen?.pageLeft ?? win.scrollX,
    y: seen?.pageTop ?? win.scrollY,
    width,
    height,
    windowWidth: Math.max(width, root?.clientWidth ?? 0),
    windowHeight: Math.max(height, root?.clientHeight ?? 0),
    scrollX: win.scrollX,
    scrollY: win.scrollY,
    scale: snapshotScale(win.devicePixelRatio),
    imageTimeout: 1000,
    useCORS: true,
    logging: false,
    ignoreElements: (el) =>
      el.matches(OMIT) ||
      (el.hasAttribute('popover') &&
        win.getComputedStyle(el).display == 'none'),
    onclone: restore,
  })
  for (let quality of QUALITIES) {
    let jpeg = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, 'image/jpeg', quality)
    )
    if (jpeg?.type == 'image/jpeg' && jpeg.size <= SNAPSHOT_BYTES) return jpeg
  }
  return null
}
