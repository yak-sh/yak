/**
 * The friends dock's page framed in an app's side-car (./friends-pane.ts),
 * its half of the talk with the app's page: the dock and the invite are
 * drawn and moved as on every page (./friends-dock-browser.ts), in a
 * side-car of the frame's own whose open pane fills it; this opens the one
 * the app's page says (friends or the gift) and shuts it, and tells the
 * app's page what the friends tab says and shows, how tall the pane would
 * stand, which tab the person turned it to (Add a friend), and that they
 * shut it.
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { type Change, focusFirstField, sidecar } from '@yaks/ux/sidecar'
import {
  FACE,
  FRIENDS_MESSAGE,
  FRIENDS_TAB,
  paneParent,
  type Told,
  viewed,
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
  let panes = [...car.querySelectorAll<HTMLElement>('.Sidecar_Pane')]
  let tab = car.querySelector<HTMLElement>(`[data-item="${FRIENDS_TAB}"]`)!
  let paneOf = (name?: string) => panes.find((p) => p.dataset.pane == name)
  // The tab the app's page has open, as far as this frame knows.
  let wanted: string | undefined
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
    let pane = paneOf(side.state().open)
    if (!pane || pane.hidden) return
    say({
      type: 'size',
      tall: !!pane.getAttribute('data-dock-on'),
      height: Math.ceil(pane.getBoundingClientRect().height),
    })
  }
  let heard = (e: MessageEvent) => {
    if (
      e.source != win.parent || e.origin != to ||
      e.data?.name != FRIENDS_MESSAGE
    ) return
    if (e.data.type == 'focus') {
      let pane = paneOf(side.state().open)
      if (pane) focusFirstField(pane)
      return
    }
    if (e.data.type != 'view') return
    let open = viewed(e.data.open)
    wanted = paneOf(open) ? open : undefined
    if (wanted != side.state().open) {
      // The parent knows when the frame's entrance has finished.
      side.move(
        wanted
          ? { type: 'open', name: wanted, focus: false }
          : { type: 'close' },
      )
    }
  }
  let moved = (e: Event) => {
    let { state } = (e as CustomEvent<Change>).detail
    if (state.open != wanted && wanted) {
      wanted = state.open
      tell(wanted ? { type: 'open', tab: wanted } : { type: 'close' })
    }
    size()
  }
  let seen = new win.MutationObserver(() => {
    face()
    size()
  })
  seen.observe(tab, { attributes: true, childList: true, subtree: true })
  for (let pane of panes) {
    seen.observe(pane, {
      attributes: true,
      attributeFilter: ['data-dock-on', 'hidden'],
    })
  }
  let grown = win.ResizeObserver ? new win.ResizeObserver(size) : undefined
  for (let pane of panes) grown?.observe(pane)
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
