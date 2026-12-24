/**
 * Friends on an app's page, in the side-car's friends pane (@yaks/operator/app-sidecar):
 * yaks.app's page of the person's friends dock and invite in a frame
 * (./friends-pane.ts), told which of the tabs sharing the pane (friends, the
 * gift) is open, or none. The frame says what the friends tab says and shows
 * (who is online, how many messages wait), which the tab wears as on every
 * yaks.app page, how tall its pane stands (as tall as its friends while it
 * lists them, as tall as it may while a conversation is open), and which tab
 * the person turned it to.
 *
 * Only a page on one of the platform's own hostnames holds it, as only those
 * carry the person's yaks.app session; a page on its own domain has neither
 * tab.
 *
 * @module
 */
import { type Bound, type Change, paneFrame } from '@yaks/ux/sidecar'
import {
  FACE,
  FRIENDS_MESSAGE,
  FRIENDS_TAB,
  paneParent,
  paneUrl,
} from './friends-pane.ts'

// What the frame may ask its window for, of the features the browser knows.
// One that lists them (Chromium's `featurePolicy`) warns in the page's
// console of any other the allow attribute names, as Chrome on Linux does of
// web-share; one that lists none is asked for them all.
let known = (doc: Document, features: string[]) => {
  let listed = (doc as Document & {
    featurePolicy?: { features(): string[] }
  }).featurePolicy?.features()
  return (listed ? features.filter((f) => listed.includes(f)) : features)
    .join('; ')
}

type Corner = {
  /** The side-car's friends pane, which the frame fills, naming each tab it
   * answers. */
  pane: HTMLElement
  /** The friends tab, which wears the frame's face. */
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
  let names = (pane.dataset.pane ?? FRIENDS_TAB).split(/\s+/)
  if (!paneParent(win.location.origin, new URL(platform).hostname)) {
    for (let name of names) {
      let each = side.root.querySelector<HTMLElement>(`[data-item="${name}"]`)
      if (each) each.hidden = true
    }
    return
  }
  let frame = doc.createElement('iframe')
  frame.title = 'Friends'
  frame.setAttribute('allow', known(doc, ['web-share', 'clipboard-write']))
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation',
  )
  let channel = paneFrame(frame, origin, FRIENDS_MESSAGE)
  // Of the tabs sharing the pane, `open` if it is one, and the one open.
  let ours = (open?: string) => open && names.includes(open) ? open : null
  let opened = () => ours(side.state().open)
  let post = () =>
    channel.ready && frame.contentWindow?.postMessage(
      { name: FRIENDS_MESSAGE, type: 'view', open: opened() },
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
        channel.ready = true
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
      case 'open':
        if (opened() && names.includes(d.tab)) {
          side.move({ type: 'open', name: d.tab })
        }
        break
      case 'close':
        if (opened()) side.move({ type: 'close', focus: true })
        break
    }
  }
  let turned = (e: Event) => {
    let { state, was } = (e as CustomEvent<Change>).detail
    if (ours(state.open) != ours(was.open)) post()
  }
  win.addEventListener('message', heard)
  side.root.addEventListener('sidecar', turned)
  frame.src = paneUrl(platform, win.location.origin)
  pane.append(frame)
}
