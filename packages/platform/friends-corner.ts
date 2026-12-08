/**
 * Friends on an app's page, in the side-car's friends pane (./app-sidecar.ts):
 * yaks.app's page of the person's friends dock in a frame (./friends-pane.ts),
 * told when the pane opens and shuts. The frame says what the tab says and
 * shows (who is online, how many messages wait), which the tab wears as on
 * every yaks.app page, and how tall its pane stands: as tall as its friends
 * while it lists them, as tall as it may while a conversation is open.
 *
 * Only a page on one of the platform's own hostnames holds it, as only those
 * carry the person's yaks.app session; a page on its own domain has no
 * friends tab.
 *
 * @module
 */
import type { Bound, Change } from '@yaks/ux/sidecar'
import {
  FACE,
  FRIENDS_MESSAGE,
  FRIENDS_TAB,
  paneParent,
  paneUrl,
} from './friends-pane.ts'

type Corner = {
  /** The side-car's friends pane, which the frame fills. */
  pane: HTMLElement
  /** The tab that opens it, which wears the frame's face. */
  tab: HTMLElement
  /** The side-car, which opens and shuts the pane. */
  side: Bound
  /** The platform's address, which the frame is on. */
  platform: string
}

/** Keep the friends pane of an app's side-car framed and its tab current. */
export let friendsCorner = ({ pane, tab, side, platform }: Corner) => {
  let doc = pane.ownerDocument
  let win = doc.defaultView!
  let origin = new URL(platform).origin
  let face = tab.querySelector<HTMLElement>(`[${FACE}]`)
  if (!paneParent(win.location.origin, new URL(platform).hostname)) {
    tab.hidden = true
    return
  }
  let frame = doc.createElement('iframe')
  frame.title = 'Friends'
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation',
  )
  let ready = false
  let open = () => side.state().open == FRIENDS_TAB
  let post = () =>
    ready && frame.contentWindow?.postMessage(
      { name: FRIENDS_MESSAGE, type: 'view', open: open() },
      origin,
    )
  let heard = (e: MessageEvent) => {
    let d = e.data
    if (
      e.source != frame.contentWindow || e.origin != origin ||
      d?.name != FRIENDS_MESSAGE
    ) return
    switch (d.type) {
      case 'ready':
        ready = true
        post()
        break
      case 'tab':
        if (typeof d.label == 'string') tab.setAttribute('aria-label', d.label)
        if (face && typeof d.face == 'string') face.innerHTML = d.face
        break
      case 'size':
        pane.classList.toggle('Sidecar_Pane-tall', d.tall === true)
        frame.style.height = d.tall === true || !(d.height > 0)
          ? ''
          : `${d.height}px`
        break
      case 'close':
        if (open()) {
          side.move({ type: 'close' })
          tab.focus()
        }
        break
    }
  }
  let turned = (e: Event) => {
    let { state, was } = (e as CustomEvent<Change>).detail
    if ((state.open == FRIENDS_TAB) != (was.open == FRIENDS_TAB)) post()
  }
  win.addEventListener('message', heard)
  side.root.addEventListener('sidecar', turned)
  frame.src = paneUrl(platform, win.location.origin)
  pane.append(frame)
}
