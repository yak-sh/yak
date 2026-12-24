/**
 * The Operator's chat on an app's page, in the side-car's chat pane
 * (./app-sidecar.ts): the platform's chat page in a frame, told what the
 * person sees and asked for a picture of it. The pane stays open across the
 * tab's loads of the app, and its tab says when a reply waits.
 *
 * @module
 */
import { heard, replied } from '@yaks/extension/frame'
import { camera } from '@yaks/feedback/capture'
import { bindHighlights } from '@yaks/ux/highlight'
import { screenSummary } from '@yaks/ux/screen'
import { askTarget, contextMenus } from '@yaks/ux/context-menu-browser'
import { type Bound, type Change, paneFrame } from '@yaks/ux/sidecar'
import { slideAddress } from '@yaks/ui/slide'
import { attentive, editing } from './operator-go-browser.ts'
import { destination, goUrl, type Home } from './operator-go.ts'
import { managed, spaced } from '@yaks/platform/routes'
import { snapshotOf, viewportOf } from './operator-page-context.ts'
import { screenAnswer } from './screen-browser.ts'
import type { Eye } from '@yaks/platform/draft-frame-browser'
import {
  CHAT_OPEN,
  type PageContext,
  PANEL_MESSAGE,
  PANEL_START,
} from './operator-panel.ts'

type Corner = {
  /** The side-car's chat pane, which the chat's frame fills. */
  pane: HTMLElement
  /** The tab that opens it, which says when a reply waits. */
  tab: HTMLElement
  /** The side-car, which opens and shuts the pane. */
  side: Bound
  /** What holds the side-car in the page, which has the focus while the
   * chat does. */
  host: HTMLElement
  api: string
  /** The app's mount, absolute: a view of this app opens here, in place. */
  at?: string
  ask: string
  context: () => PageContext
}

/** The app's panel persists across document loads in the same tab. */
export let operatorCorner = (
  { pane, tab, side, host, api, at: mount, ask, context }: Corner,
  picture: Eye = camera(pane.ownerDocument, api),
): void => {
  let doc = pane.ownerDocument
  let win = doc.defaultView!
  let chat = new URL(ask)
  let platform = chat.origin
  let at = spaced(chat.pathname) ?? managed(chat.pathname)
  let space = at && 'space' in at ? at.space : undefined
  let app = chat.searchParams.get('app')
  let home: Home | undefined = app && mount ? { app, at: mount } : undefined
  let isEditing = editing(doc, new AbortController().signal)
  let key = 'yaks:operator-panel:' + ask
  bindHighlights(doc)
  let snapshot = snapshotOf(doc, ask)
  let unread = tab.querySelector<HTMLElement>('.Sidecar_Unread')
  let label = tab.getAttribute('aria-label') ?? ''
  let frame = doc.createElement('iframe')
  frame.className = 'Frame'
  frame.title = 'Chat with the Operator'
  frame.referrerPolicy = 'no-referrer'
  // The chat's voice call hears the person and may see their camera or
  // screen (./operator-voice-browser.ts).
  frame.allow = 'microphone; camera; display-capture'
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
  )
  let open = false
  let channel = paneFrame(frame, platform, PANEL_MESSAGE)
  let restored = false
  let page = context()
  // Hold the selection until the chat is ready, including across a renewed
  // ticket. Later view changes must leave the person's draft alone.
  let selected: ReturnType<typeof askTarget>
  let post = () => {
    let entity = channel.ready && open && selected
    frame.contentWindow?.postMessage({
      name: PANEL_MESSAGE,
      type: 'view',
      open,
      ...entity ? { entity } : {},
      // Its size, so the panel draws a message's picture at once.
      page: { ...page, viewport: viewportOf(win) },
      chat: ask,
    }, platform)
    if (entity) selected = undefined
  }
  let launch = () => {
    channel.ready = false
    frame.src = new URL(api + 'api' + PANEL_START, win.location.href).href
  }
  let waiting = (on: boolean) => {
    if (unread) unread.hidden = !on
    tab.setAttribute(
      'aria-label',
      on ? 'Chat with the Operator, unread reply' : label,
    )
  }
  let show = (next: boolean, at = page) => {
    page = at
    open = next
    if (open) {
      void picture.warm()
      waiting(false)
    }
    try {
      win.sessionStorage.setItem(key, String(open))
    } catch { /* optional storage */ }
    if (channel.ready) post()
  }
  let capture = async (id: string, screen: boolean) => {
    let current = context()
    let detail = current.page == page.page ? { ...page, ...current } : current
    // A picture of the page goes with each message, drawn small under it.
    // A screen-aware frame takes the page's outline beside it; an older one
    // takes the page's details instead.
    let [image, summary] = await Promise.all([
      picture.take(),
      screen ? picture.summary?.() ?? screenSummary(doc) : undefined,
    ])
    let seen = screen
      ? { detail, summary, image }
      : { detail: snapshot.capture(detail), image }
    frame.contentWindow?.postMessage({
      name: PANEL_MESSAGE,
      type: 'snapshot',
      id,
      ...seen,
    }, platform)
  }
  let tell = (event: MessageEvent) => {
    if (
      event.source != frame.contentWindow || event.origin != platform ||
      event.data?.name != PANEL_MESSAGE
    ) return
    switch (event.data.type) {
      case 'ready':
        if (event.data.operator) {
          doc.documentElement.dataset.operatorName = event.data.operator
        }
        restored = false
        channel.ready = true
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
      case 'close':
        if (open) side.move({ type: 'close', focus: true })
        break
      case 'unread':
        waiting(!open && event.data.unread === true)
        break
      case 'snapshot':
        if (open && typeof event.data.id == 'string') {
          void capture(event.data.id, event.data.screen === true)
        }
        break
      case 'call': {
        let call = heard(event.data)?.call
        if (!call) break
        let send = (answer: Parameters<typeof replied>[0]) =>
          frame.contentWindow?.postMessage(replied(answer), platform)
        if (open) {
          // A draft in the frame page reads its own screen.
          void (picture.answer
            ? picture.answer(call, snapshot.details())
            : screenAnswer(doc, call, {
              context: snapshot.details,
              take: picture.take,
            }))
            .then(send)
        } else send({ id: call.id, error: 'The app panel is closed.' })
        break
      }
      case 'go': {
        let to = destination(event.data.to)
        if (!open || !space || !to || !attentive(doc)) break
        let chosen = event.data.chosen === true
        // Unasked, the page moves only while the person is in the side-car.
        // Its host stands in the corner's own shadow root (corner.js), where
        // the document's focused element is the corner, never the host.
        if (!chosen && (!host.matches(':focus-within') || isEditing())) break
        let phone = win.matchMedia?.('(max-width: 700px)').matches
        let address = goUrl(
          to,
          space,
          platform,
          undefined,
          phone,
          home && { ...home, here: win.location.href },
        )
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
      case 'full': {
        // The frame is sandboxed without top navigation, so the page that
        // holds the pane opens the full chat.
        let full = new URL(event.data.to, platform)
        if (full.origin == platform) win.location.assign(full.href)
        break
      }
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
    if (channel.ready) post()
  }
  // The side-car opened the pane or shut it: the context is the page as it
  // stood when its tab was pressed.
  let turned = (e: Event) => {
    let { state, was } = (e as CustomEvent<Change>).detail
    let now = state.open == CHAT
    if (now != (was.open == CHAT)) show(now, now ? context() : page)
  }
  win.addEventListener('message', tell)
  contextMenus(doc)
  doc.addEventListener('click', (e) => {
    let entity = askTarget(e.target)
    if (!entity) return
    selected = entity
    if (open) show(true, context())
    else side.move({ type: 'open', name: CHAT })
  })
  win.addEventListener('popstate', moved)
  win.addEventListener('hashchange', moved)
  let navigation = (win as Window & { navigation?: EventTarget }).navigation
  navigation?.addEventListener('currententrychange', () => setTimeout(moved))
  doc.addEventListener('yak-page', moved)
  side.root.addEventListener('sidecar', turned)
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
  pane.append(frame)
  let kept = false
  try {
    kept = win.sessionStorage.getItem(key) == 'true'
  } catch { /* optional storage */ }
  // An alert's link asks for the chat once; the address is then the page's own.
  let asked = new URL(win.location.href)
  if (asked.searchParams.has(CHAT_OPEN)) {
    asked.searchParams.delete(CHAT_OPEN)
    win.history.replaceState(win.history.state, '', asked.href)
    kept = true
  }
  if (kept) side.move({ type: 'open', name: CHAT, focus: false })
  else show(false)
}

/** The side-car's tab and pane the chat draws into. */
export let CHAT = 'chat'
