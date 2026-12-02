/** Offer a destination from a live Operator reply. */
import { visit } from '@yaks/ui/navigate'
import { openEntity } from '@yaks/ux/entity-popup-browser'
import {
  type Destination,
  destination,
  type Go,
  goPath,
} from './operator-go.ts'

/** The page can move only while it has the person's attention. */
export let attentive = (doc: Document): boolean =>
  doc.visibilityState != 'hidden' && (doc.hasFocus?.() ?? true)

/** Defer navigation while the person is editing, including IME input. */
export let editing = (doc: Document, signal: AbortSignal): () => boolean => {
  let composing: Element | null = null
  doc.addEventListener('compositionstart', (event) => {
    composing = event.target as Element
  }, { signal })
  doc.addEventListener('compositionend', () => composing = null, { signal })
  return () => {
    let field = doc.activeElement
    return !!(composing?.isConnected || field?.closest(
          'textarea, input:not([type]), input[type=text], input[type=search], [contenteditable=true]',
        ) && ((field as HTMLInputElement).value || field.textContent))
  }
}

let notices = new WeakMap<Document, HTMLElement>()

/** Keep the destination available until the person takes it or a later offer
 * takes its place. In a background tab it is there when they return. */
export let goNotice = (
  doc: Document,
  to: URL,
  popup = false,
  choose?: () => void,
): void => {
  let region = notices.get(doc)
  if (!region?.isConnected) {
    region = doc.createElement('div')
    region.className = 'Toast'
    region.setAttribute('role', 'status')
    region.style.setProperty('--toast-offset', '5rem')
    doc.body.append(region)
    notices.set(doc, region)
  }
  let card = doc.createElement('div')
  card.className = 'Toast_Item Surface Surface-raised'
  card.style.pointerEvents = 'auto'
  let link = doc.createElement('a')
  link.href = to.href
  link.textContent = 'Open it'
  if (popup) link.setAttribute('data-entity-popup', '')
  link.addEventListener('click', (event) => {
    if (choose) {
      event.preventDefault()
      choose()
    }
    region.remove()
  }, { once: true })
  let close = doc.createElement('button')
  close.type = 'button'
  close.className = 'Button Button-plain'
  close.textContent = 'Dismiss'
  close.onclick = () => region.remove()
  card.append('The Operator has a view ready. ', link, ' ', close)
  region.replaceChildren(card)
}

/** Take one navigation per turn in this tab, across in-place view changes
 * and Back. A reconnect or replay of a frame cannot take it again. */
export let goOnce = (win: Pick<Window, 'sessionStorage'>, space: string) => {
  let key = `yaks:operator-go:${space}`
  let seen: string[] = []
  return (turn: string): boolean => {
    try {
      let saved = JSON.parse(win.sessionStorage.getItem(key) ?? '[]')
      if (Array.isArray(saved)) seen = [...new Set([...seen, ...saved])]
    } catch { /* storage may be unavailable */ }
    if (!turn || seen.includes(turn)) return false
    seen = [...seen.slice(-31), turn]
    try {
      win.sessionStorage.setItem(key, JSON.stringify(seen))
    } catch { /* storage may be unavailable */ }
    return true
  }
}

export let goUrl = (
  to: Destination,
  space: string,
  base: string,
  conversation?: string,
  phone = false,
): URL => {
  let address = new URL(goPath(to, space, conversation), base)
  if (phone && (to.kind == 'app' || to.kind == 'chat')) address.hash = 'app'
  return address
}

/** Follow the reply on the Operator's page, using the same navigator and
 * view drawing as its own links. */
export let pageGo = (
  doc: Document,
  space: string,
  conversation: string,
  signal: AbortSignal,
  showing: () => boolean,
  selected: () => string | undefined,
  follows: 'started' | 'worked' | null,
) => {
  let win = doc.defaultView?.location ? doc.defaultView : globalThis
  let once = goOnce(win, space)
  let isEditing = editing(doc, signal)
  return async (moves: Go[] | undefined) => {
    if (!moves?.length || signal.aborted) return
    let app = selected()
    for (let move of moves) {
      let to = destination(move.to)
      if (
        !to || move.following && (!follows || app ||
            move.following == 'worked' && follows != 'worked') ||
        !once(move.turn)
      ) continue
      let phone = win.matchMedia?.('(max-width: 700px)').matches
      let address = goUrl(to, space, win.location.href, conversation, phone)
      let here = win.location.href
      let popup = to.kind == 'entity'
      let allowed = () =>
        !signal.aborted && win.location.href == here && showing() &&
        attentive(doc) && !isEditing() &&
        (!move.app || !selected() || move.app == selected())
      if (address.href == here) return
      if (allowed()) {
        if (popup && openEntity(doc, address)) return
        if (
          !popup &&
          await visit(
            doc,
            address,
            allowed,
            () =>
              to.kind == 'app' || to.kind == 'chat'
                ? doc.querySelector('#app')
                : doc.querySelector('#content'),
          )
        ) return
      }
      if (!signal.aborted && win.location.href == here) {
        goNotice(doc, address, popup)
      }
      return
    }
  }
}
