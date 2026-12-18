/** The visible page, as the person sees it, made in the app's own page.
 * @module */
import paint from 'html2canvas-pro'
import { OMIT } from '@yaks/ux/screen'
import { snapshotScale } from './limits.ts'
import { fetched, jpegOf, svgPicture } from './svg-image.ts'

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

// How long a picture from another origin may take to come as data.
let PICTURE_WAIT = 1000

/** The copy's pictures from another origin, as data read with the person's
 * credentials, where that origin lets this page read them: an apex page
 * draws a space's app marks from the space's host (@yaks/platform/routes
 * `apexMark`), and the painter's own reload of them asks with none, so a
 * private app's mark came out blank. Read fresh, as a copy the browser kept
 * from the page's own load says nothing of who may read it. One that cannot
 * be read is left to the painter. */
export let ownPictures = async (copy: Document, origin: string) => {
  let away = [...copy.querySelectorAll('img')].filter((i) => {
    try {
      let at = new URL(i.currentSrc || i.src)
      return /^https?:$/.test(at.protocol) && at.origin != origin
    } catch {
      return false
    }
  })
  if (!away.length) return
  let data = await fetched(away.map((i) => i.currentSrc || i.src), {
    credentials: 'include',
    cache: 'no-store',
    signal: AbortSignal.timeout(PICTURE_WAIT),
  })
  await Promise.all(away.map(async (i) => {
    let as = data.get(i.currentSrc || i.src)
    if (!as) return
    i.removeAttribute('srcset')
    i.src = as
    // The painter reads `currentSrc`, which follows once it is decoded.
    await i.decode().catch(() => {})
  }))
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
    onclone: (copy) => {
      restore(copy)
      // The painter waits for what its hook returns.
      let origin = win.location?.origin
      return (origin ? ownPictures(copy, origin) : undefined) as unknown as void
    },
  })
  return await jpegOf(canvas)
}
