/**
 * An Operator page's views shown in place (./talk-views.ts): a press on the
 * side's link to another view of the page, or Back to one, is drawn by
 * showing it (@yaks/ui/navigate `DRAW`), with nothing fetched. Showing a
 * view hides the others, names the page and says what its bar says under
 * the name, lights the side's link to it,
 * stands the aside and the frame's parts that are its own (`PART`) beside it
 * or not, marks the frame as it, points the page's back fields at it, and
 * puts back where it was scrolled: at its foot where it was left at its
 * foot, as a conversation never shown opens at its newest line. The bar's
 * title it wore comes back with it, as it was drawn.
 *
 * What a view does once shown is no part of what the press shows, so it
 * runs after the frame that shows it: each view shown or hidden hears
 * `VIEWED` then. Every view keeps running while hidden, save the
 * conversation's watch, which says the tab is on its Operator
 * (./operator-talk-browser.ts); one whose script stood hidden since the page
 * came starts when first shown (a script that started says so with
 * `STARTED`). Updates shown this way are read, as opening their page reads
 * them: each space's are marked through the tab's page graph (@yaks/inbox
 * `seen`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import {
  afterPaint,
  DRAW,
  type Drawing,
  PAGE,
  rerun,
  SHOWN,
  type Swapped,
} from '@yaks/ui/navigate'
import { chooseSideLink } from '@yaks/ux/sidebar-browser'
import { actionWords } from '@yaks/inbox/actions-browser'
import type { UpdatesView } from '@yaks/dashboard/updates-view'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { SIDE } from '@yaks/dashboard/side-browser'
import { canvasAt, canvases, chooseCanvas } from './app-canvas-browser.ts'
import {
  type CanvasRoot,
  type CanvasSlot,
  SLOT,
  VIEW as CANVAS,
} from './app-canvas-view.ts'
import { PART, type TalkView, viewAt } from './talk-views.ts'
import { VIEW, VIEWED } from '@yaks/platform/names'

/** The mark a view's script sets on itself once it started. */
export let STARTED = 'data-started'

let said = (el: Element) => JSON.parse(el.getAttribute(VIEW)!) as TalkView

// The bar's title each view wore as it was hidden, as drawn (a helper's
// wears how it stands), and the title it said then.
let worn = new WeakMap<Element, { nodes: Node[]; title: string }>()

// The bar titled for `next`, after `was`: as it was left, where its title is
// the same since, else in words.
let title = (bar: Element, was: Element | undefined, next: Element) => {
  if (was) worn.set(was, { nodes: [...bar.childNodes], title: said(was).title })
  let { title } = said(next), kept = worn.get(next)
  if (kept?.title == title) bar.replaceChildren(...kept.nodes)
  else bar.textContent = title
}

// Keep the across-space Updates selection for the sidebar's next redraw.
let across = (doc: Document, view: TalkView) => {
  let side = doc.querySelector<HTMLElement>(SIDE)
  let drawn = side && JSON.parse(side.dataset.sideView!)
  if (drawn?.talk) {
    drawn.talk.all = view.all
    side!.dataset.sideView = JSON.stringify(drawn)
  }
}

// Each space's Updates in `view` read, as opening their page reads them.
let read = (view: Element) => {
  for (let root of view.querySelectorAll<HTMLElement>('[data-updates-view]')) {
    let { person, spaces } = JSON.parse(
      root.dataset.updatesView!,
    ) as UpdatesView
    let graph = pageGraph(actionWords, person)
    for (let { eid } of spaces) {
      Promise.resolve(graph.mutate([{
        entity: { eid: crypto.randomUUID() },
        inboxAction: { kind: 'seen', space: eid, target: eid, answer: '' },
      }])).catch((e: unknown) => globalThis.reportError?.(e))
    }
  }
}

/** Show `next` of the page's `views` in `doc`, the others hidden, and make
 * the press's other changes (`also`, such as letting go of the app beside
 * the chat) with them. The page's layout is read once, before anything
 * changes, and laid out once, by putting the scroll back after every other
 * change: a read or a write between two changes lays the whole page out
 * again, which is most of a press's time on a long conversation. */
export let show = (
  doc: Document,
  views: HTMLElement[],
  next: HTMLElement,
  { link, also = () => {} }: { link?: string; also?: () => void } = {},
): void => {
  let view = said(next)
  let body = doc.getElementById('content')
  let was = views.find((v) => !v.hidden)
  // Where the view left was scrolled: its foot, where it was at its end,
  // so what came while it stood hidden is in sight when it shows again.
  if (body && was) {
    let end = body.scrollTop + body.clientHeight >= body.scrollHeight - 2
    was.dataset.scroll = end ? 'end' : String(body.scrollTop)
  }
  let frame = doc.querySelector('.Frame')
  if (frame) {
    if (was) frame.classList.remove(...said(was).marks)
    frame.classList.add(...view.marks)
  }
  for (let part of doc.querySelectorAll<HTMLElement>(`[${PART}]`)) {
    part.hidden = part.getAttribute(PART) != view.here
  }
  let changed = views.filter((v) => v.hidden != (v != next))
  for (let v of changed) v.hidden = v != next
  doc.title = view.page
  let bar = doc.querySelector('[data-title]')
  if (bar) title(bar, was, next)
  let sub = doc.querySelector('.Frame_Sub')
  if (sub && view.sub) sub.textContent = view.sub
  let skip = doc.querySelector('a.Skip')
  if (skip) {
    skip.setAttribute('href', view.skip[0])
    skip.textContent = view.skip[1]
  }
  for (
    let at of doc.querySelectorAll<HTMLElement>('#aside, .Frame_AsideTools')
  ) {
    at.hidden = !view.aside
  }
  for (
    let back of doc.querySelectorAll<HTMLInputElement>(
      'form[data-side] input[name=back]',
    )
  ) back.value = view.here
  chooseSideLink(doc, link ?? view.link)
  across(doc, view)
  also()
  if (body) {
    let kept = next.dataset.scroll ??
      (next.querySelector('[data-conversation]') ? 'end' : '0')
    body.scrollTop = kept == 'end' ? body.scrollHeight : Number(kept)
  }
  let shown = () => {
    // The scripts that stood in the view before it heard it was shown: one
    // a view's own showing swapped out (an opening conversation laid over by
    // its page, @yaks/ui/navigate `swap`) ran in that swap already, and run
    // again here it ran twice over one page.
    let scripts = [
      ...next.querySelectorAll(`script:not([src]):not([${STARTED}])`),
    ]
    for (let v of changed) {
      v.dispatchEvent(new (doc.defaultView ?? globalThis).Event(VIEWED))
    }
    for (let s of scripts) {
      if (s.isConnected && s.getAttribute('type') == 'module') rerun(s)
    }
    read(next)
  }
  afterPaint(doc.defaultView, shown)
}

/** Draw the views of each page in `doc` in place when a press or Back
 * leads to one. */
export let switching = (
  doc: Document,
  bind: (old: HTMLElement | null, root?: HTMLElement) => void = canvases(doc),
): void => {
  doc.addEventListener(DRAW, (e) => {
    let asked = (e as CustomEvent<Drawing>).detail
    let to = new URL(asked.to)
    let here = to.pathname + to.search
    let tab = to.searchParams.get('tab')
    if (to.searchParams.has('app')) to.searchParams.delete('tab')
    let appLink = to.pathname + to.search
    let slot = doc.querySelector<HTMLElement>(`[${SLOT}]`)
    let chat = slot && JSON.parse(slot.dataset.canvasSlot!) as CanvasSlot
    let slug = to.searchParams.get('app')
    let app = slug ? canvasAt(doc, appLink) : undefined
    if (slug && !app && chat && asked.from) {
      let next = asked.from.querySelector<HTMLElement>(CANVAS)
      let data = next && JSON.parse(next.dataset.canvasView!) as CanvasRoot
      if (
        data && data.person == chat.person && data.space == chat.space &&
        data.app.slug == slug
      ) {
        app = data.app
      }
    }
    if (slug && !app) return
    if (app) to.searchParams.delete('app')
    let views = [...doc.querySelectorAll<HTMLElement>(`[${VIEW}]`)]
    let at = viewAt(
      views.flatMap((el) => {
        let view = said(el)
        return view.snapshot ? [] : [{ here: view.here, el }]
      }),
      to.pathname + to.search,
    )
    let sameChat = chat && chat.here == to.pathname + to.search
    if (app ? !sameChat : !at && !sameChat) return
    asked.focusAfterPaint = !!sameChat && (!!app || !at?.el.hidden)
    asked.draw = () => {
      let choose = () => slot && chooseCanvas(doc, slot, here, app, bind, tab)
      let link = app ? appLink : at ? said(at.el).link : here
      if (at?.el.hidden) show(doc, views, at.el, { link, also: choose })
      else {
        chooseSideLink(doc, link)
        choose()
      }
    }
  })

  let openApp = (event?: Event) => {
    let win = doc.defaultView
    if (!win?.matchMedia?.('(max-width: 700px)').matches) return
    if ((event as CustomEvent<Swapped> | undefined)?.detail?.from == 'fresh') {
      return
    }
    let app = doc.querySelector(CANVAS)
    let hash = win.location.hash
    if (app && (!hash || hash == '#app') && !app.matches(':target')) {
      win.location.replace('#app')
    }
  }
  openApp()
  doc.addEventListener(PAGE, openApp)
  doc.addEventListener(SHOWN, openApp)
}

if (inPage()) switching(document)
