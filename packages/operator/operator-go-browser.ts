import { caught } from '@yaks/client/caught'
/** Offer a destination from a live Operator reply. */
import { visit } from '@yaks/ui/navigate'
import { leave } from '@yaks/ui/motion'
import { openEntity } from '@yaks/ux/entity-popup-browser'
import { alreadyShown, type Go, goUrl, nextOffer } from './operator-go.ts'
import { covers } from './operator-talk.ts'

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
  let gone = () => region.remove()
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
    gone()
  }, { once: true })
  let close = doc.createElement('button')
  close.type = 'button'
  close.className = 'Button Button-plain'
  close.textContent = 'Dismiss'
  close.onclick = () => void leave(card).then(gone)
  // By the name the conversation shows, which a person who never met the
  // word Operator knows it by.
  let name = doc.documentElement.dataset.operatorName
  card.append(
    name ? `${name} has something ready for you. ` : 'It’s ready. ',
    link,
    ' ',
    close,
  )
  region.replaceChildren(card)
}

/** Take one navigation per turn in this tab, across in-place view changes
 * and Back. A reconnect or replay of a frame cannot take it again. */
export let goOnce = (
  win: Pick<Window, 'sessionStorage'>,
  space: string,
): (turn: string) => boolean => {
  let key = `yaks:operator-go:${space}`
  let seen = new Set<string>()
  return (turn: string): boolean => {
    let recent: string[] = []
    try {
      let saved = JSON.parse(win.sessionStorage.getItem(key) ?? '[]')
      if (Array.isArray(saved)) recent = saved
    } catch { /* storage may be unavailable */ }
    if (!turn || seen.has(turn) || recent.includes(turn)) return false
    seen.add(turn)
    try {
      win.sessionStorage.setItem(
        key,
        JSON.stringify([...recent.slice(-31), turn]),
      )
    } catch { /* storage may be unavailable */ }
    return true
  }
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
): (moves: Go[] | undefined, recovered?: boolean) => Promise<void> => {
  let win = doc.defaultView?.location ? doc.defaultView : globalThis
  let once = goOnce(win, space)
  let isEditing = editing(doc, signal)
  return async (moves: Go[] | undefined, recovered = false) => {
    if (!moves?.length || signal.aborted) return
    let app = selected()
    let eligible = moves.filter((move) =>
      !move.following || follows && !app &&
        (move.following == 'started' ||
          move.following == 'worked' && follows == 'worked')
    )
    let here = win.location.href
    let phone = win.matchMedia?.('(max-width: 700px)').matches
    let offer = nextOffer(
      recovered ? latestOffers(eligible) : eligible,
      once,
      (to) => goUrl(to, space, here, conversation, phone),
      (to, address) => alreadyShown(to, address, { page: here }),
    )
    if (offer && !offer.shown) {
      let { move, to, address } = offer
      let popup = to.kind == 'entity'
      let opensApp = 'app' in to
      let allowed = () =>
        !signal.aborted && win.location.href == here && showing() &&
        attentive(doc) && !isEditing() &&
        (!move.app || !selected() || move.app == selected())
      if (allowed()) {
        let outcome = popup
          ? openEntity(doc, address) ? 'opened' : 'entity popup unavailable'
          : await visit(
            doc,
            address,
            allowed,
            () => doc.querySelector(opensApp ? '#app' : '#content'),
            'app' in to
              ? (page) =>
                page.querySelector('#app')?.getAttribute('data-app') == to.app
              : undefined,
          )
        if (outcome == 'opened' || outcome == 'superseded') return
        if (outcome != 'deferred' && !signal.aborted) {
          reportMove(doc, move, outcome, recovered)
        }
      }
      if (!signal.aborted && win.location.href == here) {
        goNotice(doc, address, popup)
      }
      return
    }
  }
}

/** Revisit only the newest turn from a reset. Keep the offers for that turn
 * in their original order, including its fallback. */
export let latestOffers = (moves: Go[]): Go[] => {
  let latest = moves.reduce<Go | undefined>(
    (latest, move) => covers(latest?.at, move.at) ? latest : move,
    undefined,
  )
  return moves.filter((move) => move.turn == latest?.turn)
}

let reportMove = (
  doc: Document,
  move: Go,
  reason: string,
  recovered: boolean,
) => {
  let tags = {
    kind: move.to.kind,
    delivery: recovered ? 'replay' : 'live',
    layout: doc.defaultView?.matchMedia?.('(max-width: 700px)').matches
      ? 'phone'
      : 'desktop',
    reason,
  }
  let error = new Error(
    `Navigation missed (${reason})`,
    { cause: new Error(`Reply cursor ${move.at}`) },
  )
  caught(error, 'Operator navigation', tags)
}
