/** An anchored kit overlay for plain HTML pages. @module */
import css from './Overlay.css' with { type: 'text' }
import { openOverlay } from './overlays.ts'
import { place } from './placement.ts'
import { resizes } from './resizes.ts'

/** Open a palette below its trigger, with native light dismissal and a
 * single Escape even while the search field has focus. */
export let openPalette = (
  panel: HTMLElement,
  anchor: HTMLElement,
  dismissed: () => void,
): () => void => {
  let doc = panel.ownerDocument
  if (!doc.getElementById('yak-overlay-sheet')) {
    let sheet = doc.createElement('style')
    sheet.id = 'yak-overlay-sheet'
    sheet.textContent = css
    doc.head.prepend(sheet)
  }
  panel.classList.add('Overlay')
  panel.setAttribute('popover', 'auto')
  panel.style.margin = '0'
  doc.body.append(panel)
  let opener = doc.activeElement as HTMLElement | null
  panel.showPopover?.()
  let put = () => place(panel, anchor.getBoundingClientRect(), 'below')
  put()
  let view = doc.defaultView
  let observer = resizes(view ?? globalThis, put)
  observer.observe(panel)
  view?.addEventListener('resize', put)
  view?.addEventListener('scroll', put, true)

  let finish = () => {
    observer.disconnect()
    view?.removeEventListener('resize', put)
    view?.removeEventListener('scroll', put, true)
    drop()
    panel.remove()
    dismissed()
  }
  let close = () => {
    if (panel.hidePopover && panel.matches(':popover-open')) {
      panel.hidePopover()
    }
    finish()
  }
  let drop = openOverlay(panel, close, { opener, blur: false })
  panel.addEventListener('toggle', (event) => {
    if ((event as ToggleEvent).newState == 'closed' && panel.isConnected) {
      finish()
    }
  })
  return close
}
