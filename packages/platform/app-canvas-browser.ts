/**
 * The app open beside the chat, in the browser (D-475 step 5). The server
 * draws it from the side's row of the app (./app-canvas-view.ts), and here it
 * is drawn again from the tab's page graph as its rows move: the app renamed,
 * released or given an icon (`sideApps`), and what it is made of as the
 * Operator works on it (`appMaking`), which fills in the parts the first
 * paint left busy.
 *
 * Drawn again, the canvas keeps what the person did in it: the tab they
 * picked stays until a newer stage of making it is reached, the preview they
 * switched to stays, and a frame keeps where its page has gone (`data-at`)
 * while the frame stays the same.
 *
 * The view is `[data-view="app-canvas"]`, saying what it draws for in
 * `data-canvas-view` (`CanvasRoot`).
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { afterPaint, leaving, morph, PAGE } from '@yaks/ui/navigate'
import { sidecar } from '@yaks/ux/sidecar'
import { SIDECAR } from './sidecar-view.ts'
import { pageGraph } from './page-graph.ts'
import { appsOf, sideApps, sideWords } from './side-rows.ts'
import {
  appCanvasWords,
  appMaking,
  type DraftAction,
  makingOf,
} from './app-canvas.ts'
import {
  appCanvas,
  appQuestion,
  CANVAS_CHANGED,
  canvasAttrs,
  type CanvasChoice,
  type CanvasRoot,
  type CanvasSlot,
  canvasTab,
  showing,
  VIEW,
} from './app-canvas-view.ts'
import type { SideView } from './side-parts.ts'
import { refusal } from './account-browser.ts'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }
let DRAFT_STATUS = '[data-draft-status]'

let OPENING = 'data-canvas-opening'

let element = (doc: Document, node: ReturnType<typeof appCanvas>) =>
  fragment(doc, node).firstElementChild as HTMLElement

/** The rows the canvas is drawn from. */
export type Held = {
  apps: Bundle[]
  making: Bundle[]
  /** The app's page the full chat was opened at (`?page=`), beneath the app. */
  page?: string
}

let radios = (root: Element, name: string) => [
  ...root.querySelectorAll<HTMLInputElement>(`[name=${name}]`),
]

// The value of the radio of `name` that is checked.
let checked = (root: Element, name: string) =>
  radios(root, name).find((i) => i.checked)?.value

// Check the radio of `name` valued `value`, if there is one, and no other.
let check = (root: Element, name: string, value?: string) => {
  let all = radios(root, name)
  let input = all.find((i) => i.value == value)
  if (input) { for (let i of all) i.checked = i == input }
  return input
}

let framesIn = (root: Element) => [
  ...root.querySelectorAll<HTMLIFrameElement>('iframe[data-frame]'),
]

// Where each frame's page has gone (public/frames.js keeps it as `data-at`),
// by which frame, with the address the frame was opened at.
let addresses = (root: Element) =>
  new Map(
    framesIn(root).map((f) => [f.dataset.frame!, {
      at: f.dataset.at,
      src: f.getAttribute('src'),
    }]),
  )

/** The frame's address moved to the app's page at `path`: the live app's page
 * beneath its address, or the draft's page through the preview's `path`. */
let atPage = (frame: HTMLIFrameElement, path: string) => {
  let at = new URL(frame.dataset.at!, frame.ownerDocument.baseURI)
  if (frame.dataset.frame == 'draft') at.searchParams.set('path', path)
  else at = new URL(path, at)
  return at.href
}

/** Draw `root` again from the rows its graph holds; nothing where the app is
 * not among the side's rows. */
export let drawCanvas = (root: HTMLElement, held: Held): void => {
  let view = JSON.parse(root.dataset.canvasView!) as CanvasRoot
  let opening = root.hasAttribute(OPENING)
  let app = appsOf(held.apps, view.space).find((a) => a.eid == view.app.eid)
  if (opening) app ??= view.app
  if (!app) return
  let next: CanvasRoot = { ...view, app }
  let drawn = element(
    root.ownerDocument,
    appCanvas(
      next,
      makingOf(held.making, app.eid),
      canvasAttrs(next),
    ),
  )
  let stage = root.dataset.stage
  let busy = root.querySelector('.Talk_Stage')?.hasAttribute('aria-busy')
  let defaultTab = (el: HTMLElement) =>
    el.querySelector<HTMLInputElement>('[name=made][checked]')?.value
  let initial = defaultTab(root)
  let selected = defaultTab(drawn)
  let picked = {
    made: checked(root, 'made'),
    preview: checked(root, 'preview'),
  }
  let status = root.querySelector<HTMLElement>(DRAFT_STATUS)
  let nextStatus = drawn.querySelector<HTMLElement>(DRAFT_STATUS)
  if (status && nextStatus) {
    nextStatus.textContent = status.textContent
    nextStatus.hidden = status.hidden
  }
  // A full chat opened at a page of the app draws its previews there. The
  // page is in the drawn frames, not the live ones, so a redraw keeps it.
  if (held.page != null) {
    for (let frame of framesIn(drawn)) {
      frame.dataset.at = atPage(frame, held.page)
      frame.setAttribute('src', frame.dataset.at)
    }
  }
  let went = addresses(root)
  morph(root, drawn, KEPT)
  // Opening and hydration honor the address. Once the app is in, follow
  // the build's stages while keeping a tab the address explicitly selected.
  let moved = !busy && root.dataset.stage != stage
  let pinned = view.tab && picked.made == canvasTab(view.tab)
  let tab = moved && !pinned && picked.made != 'drafts'
    ? root.dataset.stage
    : busy && picked.made == initial
    ? selected
    : picked.made
  check(root, 'made', tab) ?? check(root, 'made', selected ?? 'preview')
  check(root, 'preview', picked.preview)
  let frames = framesIn(root)
  for (let frame of frames) {
    let was = went.get(frame.dataset.frame!)
    if (was?.at && was.src == frame.getAttribute('src')) {
      frame.dataset.at = was.at
    }
  }
  let open = root.querySelector<HTMLAnchorElement>('[data-open]')
  let which = checked(root, 'preview') ?? 'live'
  let shown = frames.find((f) => f.dataset.frame == which) ?? frames[0]
  if (open && shown?.dataset.at) open.href = shown.dataset.at
}

let draftActions = (
  root: HTMLElement,
  app: string,
  graph: Pick<Client, 'mutate'>,
) => {
  let pending = false
  let say = (text: string) => {
    let status = root.querySelector<HTMLElement>(DRAFT_STATUS)
    if (!status) return
    status.hidden = !text
    status.textContent = text
  }
  return async (e: Event) => {
    let button = (e.target as Element).closest<HTMLButtonElement>(
      '[data-draft-act]',
    )
    if (!button || pending) return
    let row = button.closest<HTMLElement>('[data-key]')!
    let draft = row.dataset.key!
    let act = button.dataset.draftAct as DraftAction['act']
    let field = row.querySelector<HTMLTextAreaElement>('[data-release-message]')
    let message = act == 'release' ? field?.value : undefined
    if (act == 'release' && !message?.trim()) {
      say('Write what changed and why for the next agent.')
      field?.focus()
      return
    }
    if (
      act == 'discard' &&
      !root.ownerDocument.defaultView?.confirm('Discard this draft?')
    ) return
    pending = true
    button.setAttribute('aria-busy', 'true')
    say(act == 'release' ? 'Releasing draft…' : 'Discarding draft…')
    try {
      let [answer] = await graph.mutate([{
        entity: { eid: mint() },
        appDraftAct: { app, draft, act, ...message ? { message } : {} },
      }], { optimistic: false })
      let said = answer?.appDraftActed as { said: string } | undefined
      say(said?.said ?? '')
    } catch (error) {
      say(
        refusal(
          error,
          'The result is unknown. Check the drafts before trying again.',
        ),
      )
    } finally {
      pending = false
      button.removeAttribute('aria-busy')
    }
  }
}

/** Keep the canvas `root` drawn from `graph`. A page chosen in Commands opens
 * in its frame by itself (its link's target); Preview, and that frame in it,
 * come forward with it. The answer lets go of it all. */
export let bindCanvas = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  page?: string,
): () => void => {
  let view = JSON.parse(root.dataset.canvasView!) as CanvasRoot
  let watches = {
    apps: graph.watch(sideApps(view.space)),
    making: graph.watch(appMaking(view.app.eid)),
  }
  let all = Object.values(watches)
  let draw = () =>
    drawCanvas(root, {
      apps: watches.apps.value,
      making: watches.making.value,
      page,
    })
  let off = all.map((w) => w.subscribe(draw))
  if (root.hasAttribute(OPENING) || all.some((w) => w.value.length)) draw()
  let shows = (e: Event) => {
    let link = (e.target as Element).closest?.('[data-shows]') as
      | HTMLElement
      | null
    if (!link) return
    check(root, 'made', 'preview')
    // Open follows the preview on show (public/frames.js).
    let win =
      (root.ownerDocument.defaultView ?? globalThis) as typeof globalThis
    check(root, 'preview', link.dataset.shows)
      ?.dispatchEvent(new win.Event('change', { bubbles: true }))
  }
  root.addEventListener('click', shows)
  let act = draftActions(root, view.app.eid, graph)
  root.addEventListener('click', act)
  return () => {
    root.removeEventListener('click', shows)
    root.removeEventListener('click', act)
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

/** Keep a new canvas graph-bound after its opening frame has painted. */
export let canvases = (doc: Document) => {
  let bound = new WeakMap<Element, () => void>()
  let bind = (root: HTMLElement) => {
    if (bound.has(root)) return
    let signal = leaving(doc)
    let stop: (() => void) | undefined
    let close = () => {
      bound.delete(root)
      signal.removeEventListener('abort', close)
      stop?.()
    }
    bound.set(root, close)
    signal.addEventListener('abort', close, { once: true })
    let watch = () => {
      if (!bound.has(root) || !root.isConnected) return
      let { person } = JSON.parse(root.dataset.canvasView!) as CanvasRoot
      stop = bindCanvas(
        root,
        pageGraph([sideWords, appCanvasWords], person),
        // The app's page the full chat was opened at (`?page=`).
        URL.parse(doc.URL)?.searchParams.get('page') ?? undefined,
      )
    }
    afterPaint(doc.defaultView, watch)
  }
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) bind(root)
  }
  each()
  doc.addEventListener(PAGE, each)
  return (old: HTMLElement | null, root?: HTMLElement) => {
    if (old) bound.get(old)?.()
    if (root) bind(root)
  }
}

/** The app a sidebar link would open, where the page already holds its row. */
export let canvasAt = (doc: Document, here: string) => {
  let link = [...doc.querySelectorAll<HTMLElement>('[data-side-app]')]
    .find((a) => a.getAttribute('href') == here)
  return link && JSON.parse(link.dataset.sideApp!) as CanvasRoot['app']
}

let introduce = (doc: Document, operator: string, app?: CanvasRoot['app']) => {
  let hello = doc.querySelector<HTMLElement>('[data-canvas-greeting]')
  if (!hello) return
  let [title, words] = JSON.parse(hello.dataset.canvasGreeting!) as string[]
  hello.querySelector('h2')!.textContent = app ? appQuestion(app) : title
  hello.querySelector('p')!.textContent = app
    ? `Ask ${operator} for a change and watch the app preview update beside the chat.`
    : words
  let slot = doc.querySelector<HTMLTemplateElement>('[data-talk-starts]')
  if (!slot) return
  let starts = slot.nextElementSibling
  if (app && starts?.matches('.Talk_Starts')) slot.content.append(starts)
  else if (!app) slot.after(slot.content)
}

/** Show just the app's shell on the opening frame. The conversation stays
 * mounted, and the stage and its frames fill in from the page graph. */
export let chooseCanvas = (
  doc: Document,
  slot: HTMLElement,
  at: string,
  app: CanvasRoot['app'] | undefined,
  bind: ReturnType<typeof canvases>,
  tab: string | null,
) => {
  let old = doc.querySelector<HTMLElement>(VIEW)
  let same = old?.dataset.app == app?.slug
  if (old && same) {
    let view = JSON.parse(old.dataset.canvasView!) as CanvasRoot
    old.dataset.canvasView = JSON.stringify({ ...view, tab })
    check(old, 'made', canvasTab(tab)) ?? check(old, 'made', 'preview')
  } else if (!old && !app) return
  let { here, ...scope } = JSON.parse(slot.dataset.canvasSlot!) as CanvasSlot
  let frame = slot.parentElement!
  let side = frame.querySelector<HTMLElement>('[data-side-view]')
  if (side?.dataset.sideView) {
    let view = JSON.parse(side.dataset.sideView) as SideView
    if (view.talk) {
      view.talk.app = app?.slug
      side.dataset.sideView = JSON.stringify(view)
    }
  }
  if (!same) {
    frame.querySelector('.Talk_Show')?.remove()
    old?.remove()
    frame.classList.toggle('Talk-app', !!app)
    // The app owns its whole pane, its corner too: the side-car tucks into
    // the yak, a press away.
    let car = app && doc.getElementById(SIDECAR)
    if (car) sidecar(car).move({ type: 'tuck' })
    let root: HTMLElement | undefined
    if (app) {
      let view: CanvasRoot = { ...scope, app, tab }
      root = element(
        doc,
        appCanvas(
          view,
          undefined,
          { ...canvasAttrs(view), [OPENING]: '' },
          true,
        ),
      )
      slot.before(root)
      let bar = frame.querySelector('.Frame_Bar .Toolbar_Actions')
      bar?.insertBefore(
        element(doc, showing(app)),
        bar.querySelector('.Frame_AsideTools'),
      )
    }
    bind(old, root)
    introduce(doc, scope.operator, app)
  }
  let back = doc.querySelector<HTMLInputElement>('.Talk_Keep [name=return]')
  if (back) back.value = app ? at : here
  for (
    let input of doc.querySelectorAll<HTMLInputElement>(
      'form[data-side] input[name=back]',
    )
  ) {
    input.value = at
  }
  let win = doc.defaultView ?? globalThis
  doc.dispatchEvent(
    new win.CustomEvent<CanvasChoice>(CANVAS_CHANGED, {
      detail: { here: app ? at : here, app },
    }),
  )
}
