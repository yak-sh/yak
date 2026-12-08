/**
 * The friends dock's page framed in an app's side-car (./friends-pane.ts),
 * its half of the talk with the app's page: the dock itself is drawn and
 * moved as on every page (./friends-dock-browser.ts), in a side-car of the
 * frame's own whose pane fills it; this opens and shuts that pane as the
 * app's says, and tells the app's page what its tab says and shows, how tall
 * the pane would stand, and that the person shut it.
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { type Change, sidecar } from '@yaks/ux/sidecar'
import {
  FACE,
  FRIENDS_MESSAGE,
  FRIENDS_TAB,
  paneParent,
  type Told,
} from './friends-pane.ts'

/** Keep the frame's dock answering the app's page that framed it; the
 * answer lets go. */
export let relay = (doc: Document = document): () => void => {
  let win = doc.defaultView!
  let car = doc.querySelector<HTMLElement>('.Sidecar')
  let to = paneParent(
    new URL(win.location.href).searchParams.get('origin'),
    win.location.hostname,
  )
  if (!car || !to || win.parent == win) return () => {}
  let side = sidecar(car)
  let pane = car.querySelector<HTMLElement>(`[data-pane="${FRIENDS_TAB}"]`)!
  let tab = car.querySelector<HTMLElement>(`[data-item="${FRIENDS_TAB}"]`)!
  let wanted = false
  let tell = (told: Told) =>
    win.parent.postMessage({ name: FRIENDS_MESSAGE, ...told }, to)
  // What the tab and the pane's size last said, each said again only once
  // it changed.
  let last = new Map<string, string>()
  let say = (told: Told) => {
    let next = JSON.stringify(told)
    if (last.get(told.type) == next) return
    last.set(told.type, next)
    tell(told)
  }
  let face = () =>
    say({
      type: 'tab',
      label: tab.getAttribute('aria-label') ?? 'Friends',
      face: tab.querySelector(`[${FACE}]`)?.innerHTML ?? '',
    })
  let size = () => {
    if (pane.hidden) return
    say({
      type: 'size',
      tall: !!pane.getAttribute('data-dock-on'),
      height: Math.ceil(pane.getBoundingClientRect().height),
    })
  }
  let heard = (e: MessageEvent) => {
    if (
      e.source != win.parent || e.origin != to ||
      e.data?.name != FRIENDS_MESSAGE || e.data.type != 'view'
    ) return
    wanted = e.data.open === true
    let open = side.state().open == FRIENDS_TAB
    if (wanted != open) {
      side.move(
        wanted ? { type: 'open', name: FRIENDS_TAB } : { type: 'close' },
      )
    }
  }
  let moved = (e: Event) => {
    let { state } = (e as CustomEvent<Change>).detail
    if (state.open != FRIENDS_TAB && wanted) {
      wanted = false
      tell({ type: 'close' })
    }
    size()
  }
  let seen = new win.MutationObserver(() => {
    face()
    size()
  })
  seen.observe(tab, { attributes: true, childList: true, subtree: true })
  seen.observe(pane, {
    attributes: true,
    attributeFilter: ['data-dock-on', 'hidden'],
  })
  let grown = win.ResizeObserver ? new win.ResizeObserver(size) : undefined
  grown?.observe(pane)
  win.addEventListener('message', heard)
  car.addEventListener('sidecar', moved)
  tell({ type: 'ready' })
  face()
  return () => {
    seen.disconnect()
    grown?.disconnect()
    win.removeEventListener('message', heard)
    car.removeEventListener('sidecar', moved)
  }
}

if (inPage()) relay()
