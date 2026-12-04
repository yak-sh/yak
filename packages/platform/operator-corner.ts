/** The Operator's panel on an app page. @module */
import { dismissOverlay, openOverlay } from '@yaks/ui/overlays'
import { slideAddress } from '@yaks/ui/slide'
import { attentive, editing } from './operator-go-browser.ts'
import { destination, goUrl, type Home } from './operator-go.ts'
import { managed, spaced } from './routes.ts'
import { snapshotOf } from './operator-page-context.ts'
import {
  type PageContext,
  PANEL_MESSAGE,
  PANEL_START,
} from './operator-panel.ts'

let css = `
:host {
  all: initial !important;
  position: fixed !important;
  z-index: 2147483647 !important;
  right: calc(16px + env(safe-area-inset-right, 0px)) !important;
  bottom: calc(118px + env(safe-area-inset-bottom, 0px)) !important;
  width: min(26rem, calc(100vw - 32px)) !important;
  height: min(36rem, calc(100dvh - 134px)) !important;
}
:host([hidden]) { display: none !important }
.Frame {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border: 1px solid #e3d3bf;
  border-radius: 16px;
  background: #fffbf5;
  box-shadow: 0 8px 36px rgb(50 33 25 / 0.25);
}
@media (max-width: 620px), (max-height: 440px), (max-device-width: 620px) {
  :host {
    right: var(--operator-right, 0px) !important;
    bottom: var(--operator-keyboard, 0px) !important;
    width: var(--operator-width, 100%) !important;
    height: min(38rem, var(--operator-height, 85dvh)) !important;
    transform: scale(var(--operator-scale, 1)) !important;
    transform-origin: bottom right !important;
  }
  .Frame { border-radius: 16px 16px 0 0 }
}
@media (prefers-color-scheme: dark) {
  .Frame { background: #2b231f; border-color: #4d3d34 }
}
@media print {
  :host { display: none !important }
}
`

type Corner = {
  button: HTMLButtonElement
  api: string
  /** The app's mount, absolute: a view of this app opens here, in place. */
  at?: string
  ask: string
  context: () => PageContext
  shade: (host: HTMLElement, css: string) => ShadowRoot
}

/** The app's panel persists across document loads in the same tab. */
export let operatorCorner = (
  { button, api, at: mount, ask, context, shade }: Corner,
) => {
  let doc = button.ownerDocument
  let win = doc.defaultView!
  let chat = new URL(ask)
  let platform = chat.origin
  let at = spaced(chat.pathname) ?? managed(chat.pathname)
  let space = at && 'space' in at ? at.space : undefined
  let app = chat.searchParams.get('app')
  let home: Home | undefined = app && mount ? { app, at: mount } : undefined
  let isEditing = editing(doc, new AbortController().signal)
  let key = 'yaks:operator-panel:' + ask
  let snapshot = snapshotOf(doc, ask)
  let host = doc.createElement('yaks-operator-chat')
  let root = shade(host, css)
  let frame = doc.createElement('iframe')
  frame.className = 'Frame'
  frame.title = 'Chat with the Operator'
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
  )
  let open = false
  let ready = false
  let restored = false
  let page = context()
  let off: (() => void) | undefined
  let post = () =>
    frame.contentWindow?.postMessage({
      name: PANEL_MESSAGE,
      type: 'view',
      open,
      page,
      chat: ask,
    }, platform)
  let launch = () => {
    ready = false
    frame.src = api + 'api' + PANEL_START
  }
  let show = (next: boolean, at = page) => {
    page = at
    open = next
    host.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (open) {
      button.removeAttribute('data-unread')
      button.setAttribute('aria-label', button.title)
      off ??= openOverlay(host, () => show(false), {
        opener: button,
        blur: false,
      })
    } else {
      off?.()
      off = undefined
    }
    try {
      win.sessionStorage.setItem(key, String(open))
    } catch { /* optional storage */ }
    if (ready) post()
  }
  let capture = async (id: string) => {
    let current = context()
    let detail = snapshot.capture(
      current.page == page.page ? { ...page, ...current } : current,
    )
    let image = await Promise.race([
      import(new URL(api + 'api/_operator-page-image.js', doc.baseURI).href)
        .then(({ pageImage }) => pageImage(doc)).catch((error) => {
          globalThis.reportError?.(error)
          return null
        }),
      new Promise<null>((done) => setTimeout(() => done(null), 2400)),
    ])
    frame.contentWindow?.postMessage({
      name: PANEL_MESSAGE,
      type: 'snapshot',
      id,
      detail,
      image,
    }, platform)
  }
  let tell = (event: MessageEvent) => {
    if (
      event.source != frame.contentWindow || event.origin != platform ||
      event.data?.name != PANEL_MESSAGE
    ) return
    switch (event.data.type) {
      case 'ready':
        restored = false
        ready = true
        post()
        break
      case 'restore':
        if (!restored) {
          restored = true
          launch()
          break
        }
        post()
        break
      case 'problem':
        post()
        break
      case 'escape':
        dismissOverlay(doc)
        break
      case 'close':
        show(false)
        button.focus()
        break
      case 'unread':
        button.toggleAttribute(
          'data-unread',
          !open && event.data.unread === true,
        )
        button.setAttribute(
          'aria-label',
          button.hasAttribute('data-unread')
            ? 'Chat with the Operator, unread reply'
            : button.title,
        )
        break
      case 'snapshot':
        if (open && typeof event.data.id == 'string') {
          void capture(event.data.id)
        }
        break
      case 'go': {
        let to = destination(event.data.to)
        if (!open || !space || !to || !attentive(doc)) break
        let chosen = event.data.chosen === true
        if (!chosen && (doc.activeElement != host || isEditing())) break
        let phone = win.matchMedia?.('(max-width: 700px)').matches
        let address = goUrl(to, space, platform, undefined, phone, home)
        // A view of this app opens in it, and the panel stays open across
        // the load. Already in the app, a press shows its newest release.
        if (address.href != home?.at) win.location.assign(slideAddress(address))
        else if (!win.location.href.startsWith(home.at)) {
          win.location.assign(address)
        } else if (chosen) win.location.reload()
        break
      }
      case 'renew':
        launch()
        break
      case 'signin': {
        let signIn = new URL('/login', platform)
        signIn.searchParams.set('return', win.location.href)
        win.location.assign(signIn.href)
        break
      }
    }
  }
  let moved = () => {
    snapshot.moved()
    let next = context()
    if (next.page == page.page && next.title == page.title) return
    page = next
    if (ready) post()
  }
  let resize = () => {
    let view = win.visualViewport
    if (!view) return
    // Some apps leave their layout viewport zoomed out on a phone. Size the
    // sheet in screen pixels while leaving the app and its viewport alone.
    let scale = Math.min(view.scale, 1)
    if (view.scale > 1) return
    let covered = Math.max(0, win.innerHeight - view.height - view.offsetTop)
    let right = Math.max(0, win.innerWidth - view.width - view.offsetLeft)
    host.style.setProperty('--operator-right', right + 'px')
    host.style.setProperty(
      '--operator-width',
      Math.round(view.width * scale) + 'px',
    )
    host.style.setProperty('--operator-scale', String(1 / scale))
    host.style.setProperty('--operator-keyboard', covered + 'px')
    host.style.setProperty(
      '--operator-height',
      Math.round(view.height * scale * .85) + 'px',
    )
  }
  win.addEventListener('message', tell)
  win.addEventListener('popstate', moved)
  win.addEventListener('hashchange', moved)
  let navigation = (win as Window & { navigation?: EventTarget }).navigation
  navigation?.addEventListener('currententrychange', () => setTimeout(moved))
  doc.addEventListener('yak-page', moved)
  win.visualViewport?.addEventListener('resize', resize)
  let title = doc.querySelector('title')
  let Observe = win.MutationObserver
  if (title && Observe) {
    new Observe(moved).observe(title, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  }
  launch()
  root.append(frame)
  try {
    open = win.sessionStorage.getItem(key) == 'true'
  } catch { /* optional storage */ }
  doc.documentElement.append(host)
  show(open)
  resize()
  return { toggle: (at: PageContext) => show(!open, at) }
}
