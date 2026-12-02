/** Outside dismissal for native details menus in a server-rendered page. @module */
import { overlays } from './overlays.ts'

/** Follow menus rendered on the page and those drawn into it later. */
export let foldMenus = (doc: Document): void => {
  overlays(doc)
  let outside = (e: Event) => {
    for (
      let menu of doc.querySelectorAll('details[data-menu][open]')
    ) {
      if (!menu.contains(e.target as Node)) menu.removeAttribute('open')
    }
  }
  doc.addEventListener('click', outside)
  doc.addEventListener('focusin', outside)
}
