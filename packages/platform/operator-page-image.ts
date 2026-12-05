/** A reduced viewport image made in the app's own page. @module */
import paint from 'html2canvas-pro'
import { PRIVATE } from './operator-page-context.ts'
import { snapshotScale } from './operator-panel.ts'

/** A page may omit protected assets. Form values and the chat stay out. */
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
    scale: snapshotScale(width, height),
    imageTimeout: 1000,
    useCORS: true,
    logging: false,
    ignoreElements: (el) =>
      el.matches(
        PRIVATE + ', iframe, yaks-corner, yaks-operator-chat',
      ),
  })
  let jpeg = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, 'image/jpeg', .66)
  )
  return jpeg && jpeg.size <= 72_000 ? jpeg : null
}
