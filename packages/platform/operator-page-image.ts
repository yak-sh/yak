/** The visible page, as the person sees it, made in the app's own page.
 * @module */
import paint from 'html2canvas-pro'
import { PRIVATE } from './operator-page-context.ts'
import { SNAPSHOT_BYTES, snapshotScale } from './operator-panel.ts'

// The qualities a snapshot is kept at, the first whose bytes fit.
let QUALITIES = [.85, .7, .5]

/** The whole viewport at the device's pixel ratio, so its words read as
 * sharp as on the screen. A page may omit protected assets. Form values and
 * the chat stay out. */
export let pageImage = async (doc: Document): Promise<Blob | null> => {
  let win = doc.defaultView!
  let width = win.innerWidth, height = win.innerHeight
  if (!width || !height) return null
  let canvas = await paint(doc.body, {
    x: win.scrollX,
    y: win.scrollY,
    width,
    height,
    windowWidth: width,
    windowHeight: height,
    scrollX: win.scrollX,
    scrollY: win.scrollY,
    scale: snapshotScale(win.devicePixelRatio),
    imageTimeout: 1000,
    useCORS: true,
    logging: false,
    ignoreElements: (el) =>
      el.matches(
        PRIVATE + ', iframe, yaks-corner, yaks-operator-chat',
      ),
  })
  for (let quality of QUALITIES) {
    let jpeg = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, 'image/jpeg', quality)
    )
    if (jpeg && jpeg.size <= SNAPSHOT_BYTES) return jpeg
  }
  return null
}
