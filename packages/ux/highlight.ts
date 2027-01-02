/** Point into a rendered page, directly or from its address. @module */
import { parseUrl } from '@yaks/fp'
import { mark, paint } from '@yaks/ui/highlight-browser'
import { PAGE, SHOWN } from '@yaks/ui/navigate'
import { screenTarget } from './screen.ts'

const active = Symbol.for('@yaks/ux/highlight')
type Page = Document & { [active]?: () => void }

/** A link names only the reference. The note belongs to this conversation. */
export let highlightLink = (url: string, ref: string): string => {
  let to = new URL(url)
  to.hash = new URLSearchParams({ highlight: ref }).toString()
  return to.href
}

let reveal = (target: Element, note?: string) => {
  for (let el = target.parentElement; el; el = el.parentElement) {
    if (el.matches('details')) el.setAttribute('open', '')
  }
  return paint(target, note)
}

// A link may arrive before a lazy view, and live renders can replace the
// target. Only look it up again while the highlighted node is absent.
let show = (doc: Document, ref: string, note?: string, wait = false) => {
  let page = doc as Page
  let target = screenTarget(doc, ref)
  if (!target && !wait) return null
  page[active]?.()
  let clear = target && reveal(target, note)
  let win = doc.defaultView!
  let watch = new win.MutationObserver(() => {
    if (target?.isConnected && target.hasAttribute(mark)) return
    clear?.()
    target = screenTarget(doc, ref)
    clear = target && reveal(target, note)
  })
  watch.observe(doc, {
    subtree: true,
    childList: true,
    attributeFilter: [mark],
  })
  let key = (e: KeyboardEvent) => {
    if (e.key == 'Escape') stop()
  }
  let stop = () => {
    watch.disconnect()
    clear?.()
    doc.removeEventListener('click', stop, true)
    doc.removeEventListener('keydown', key, true)
    delete page[active]
  }
  page[active] = stop
  doc.addEventListener('click', stop, true)
  doc.addEventListener('keydown', key, true)
  return highlightLink(doc.URL, ref)
}

/** Reveal and mark an item. Return its shareable URL, or null if absent. */
export let highlight = (
  doc: Document,
  ref: string,
  note?: string,
): string | null => show(doc, ref, note?.trim().slice(0, 180))

/** Follow highlight links on load, on a fragment change and on page swaps.
 * Other fragments keep their native behavior. */
export let bindHighlights = (doc: Document): () => void => {
  let page = doc as Page
  let win = doc.defaultView!
  let follow = () => {
    page[active]?.()
    let hash = parseUrl(doc.URL)?.hash ?? ''
    if (!hash.startsWith('#highlight=')) return
    let ref = new URLSearchParams(hash.slice(1)).get('highlight')
    if (ref) show(doc, ref, undefined, true)
  }
  win.addEventListener('hashchange', follow)
  doc.addEventListener(PAGE, follow)
  doc.addEventListener(SHOWN, follow)
  follow()
  return () => {
    win.removeEventListener('hashchange', follow)
    doc.removeEventListener(PAGE, follow)
    doc.removeEventListener(SHOWN, follow)
    page[active]?.()
  }
}
