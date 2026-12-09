import { inPage } from '@yaks/ui/in-page'
import { PAGE } from '@yaks/ui/navigate'

let MARK = 'data-app-mark-image'
let READY = 'data-app-mark-ready'

let ready = (image: HTMLImageElement) =>
  image.toggleAttribute(
    READY,
    image.complete && image.naturalWidth > 0 && image.currentSrc == image.src,
  )

/** Hide an image's backdrop once its current source can be shown. A swap or
 * a redraw (@yaks/ui/navigate `morph`) keeps the node, its pixels and the
 * mark where its backdrop owns the mark (`OWNS`); one that takes the mark
 * away, as the server never drew it, has it put back while the image can
 * still be shown. An image a redraw adds, which the browser already
 * holds, is shown as it comes in, before the frame its load event would wait
 * for. */
export let imageFallbacks = (doc: Document): void => {
  let scan = () =>
    doc.querySelectorAll<HTMLImageElement>(`img[${MARK}]`).forEach(ready)
  let loaded = (event: Event) => {
    let image = event.target as HTMLImageElement | null
    if (image?.tagName == 'IMG' && image.hasAttribute(MARK)) ready(image)
  }
  doc.addEventListener('load', loaded, true)
  doc.addEventListener('error', loaded, true)
  doc.addEventListener(PAGE, scan)
  let Observer = doc.defaultView?.MutationObserver ??
    globalThis.MutationObserver
  new Observer((changes) => {
    for (let { target, addedNodes } of changes) {
      let image = target as HTMLImageElement
      if (image.hasAttribute?.(MARK) && !image.hasAttribute(READY)) ready(image)
      for (let added of addedNodes) {
        let part = added as Element
        if (part.nodeType != 1) continue
        if (part.matches(`img[${MARK}]`)) ready(part as HTMLImageElement)
        part.querySelectorAll<HTMLImageElement>(`img[${MARK}]`).forEach(ready)
      }
    }
  }).observe(doc.documentElement, {
    subtree: true,
    childList: true,
    attributeFilter: [READY],
  })
  scan()
}

if (inPage()) imageFallbacks(document)
