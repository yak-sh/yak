import { inPage } from '@yaks/ui/in-page'
/**
 * A space's blockers in the browser: the corner card (./blockers-view.ts)
 * drawn into its page's slot from the tab's page graph as the rows come and
 * move. A step that turns done while the person looks, whether they pressed
 * it or the provider said so, ticks where it stands, and the next step that
 * can be done opens by itself; a connection, which leaves the rows once
 * connected, stays checked until the page goes. When the last step is done
 * the card says the space is set up, and goes a moment later.
 *
 * A press that does its step here (`NEED`) writes `need_request` through the
 * tab's graph, and the directory does it as the space's owner.
 *
 * What is open is in the address: opening the card puts `?blockers` on it
 * and opening a step `?blocker=<request>` (./blockers.ts `blockersPath`),
 * replacing the address in place, so it can be copied and opened again to
 * the same view. A page opened at either draws it so, as the sheet in the
 * middle of the page. Minimizing the sheet (its press, its head, the page
 * around it, or Escape) shuts it into the corner card, and the corner
 * card's press expands it again where it was, the card moving between the
 * two as it turns.
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import { mint } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { openOverlay } from '@yaks/ui/overlays'
import { copying, shown as copiable } from '@yaks/ui/copy-browser'
import { pageGraph } from './page-graph.ts'
import { actionFailure } from './account-browser.ts'
import {
  type Blocker,
  blockers,
  blockersHeld,
  blockerWords,
  ITEM,
  needRequest,
  OPEN,
  opened,
} from './blockers.ts'
import {
  blockersCard,
  type BlockersView,
  NEED,
  next,
  SIZE,
  SLOT,
  stepId,
} from './blockers-view.ts'

/** The part of a window the card keeps its address in. */
export type Addressed = Pick<Window, 'location' | 'history'>

/** How long the card says the space is set up before it goes. */
export let FINISHED = 4000

/** Keep the card in `slot` drawn from `graph`, and the address of `win`
 * saying what of it is open; the answer lets go. */
export let bindBlockers = (
  slot: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  win: Addressed | null = slot.ownerDocument.defaultView,
  wait: (go: () => void, ms: number) => unknown = setTimeout,
): () => void => {
  let doc = slot.ownerDocument
  let view = JSON.parse(slot.getAttribute(SLOT)!) as BlockersView
  let rows = graph.watch(blockers(view.space))
  let open = win ? opened(win.location.href) : undefined
  // An address naming something open draws it as the sheet.
  let sheet = open != undefined
  // Each step as last drawn, and whether the card says it is all done.
  let last = new Map<string, Blocker>()
  let finished: string | undefined
  let gone = false
  let paint = (all: Blocker[], fresh: Set<string>) => {
    let drawn = slot.cloneNode(false) as HTMLElement
    let card = gone ? null : blockersCard(all, open, { fresh, finished, sheet })
    drawn.append(fragment(doc, card))
    morph(slot, drawn)
    copiable(slot)
    // A browser shuts a fold put in open beside an open one of its name,
    // which a step moving up the list as it is done leaves for a moment;
    // opening it once in place shuts the other instead.
    let want = open === true ? next(all)?.request : open
    let step = want && doc.getElementById(stepId(want))
    if (step && !step.hasAttribute('open')) step.setAttribute('open', '')
  }
  let draw = () => {
    let held = blockersHeld(rows.value, view.space)
    let here = new Set(held.map((b) => b.request))
    // A step that left the rows while shown was done: it stays, checked.
    let left = [...last.values()].filter((b) => !here.has(b.request))
      .map((b): Blocker => ({ ...b, state: 'done', after: undefined }))
    let all = [
      ...held.filter((b) => b.state == 'done'),
      ...left,
      ...held.filter((b) => b.state != 'done'),
    ]
    let fresh = new Set(
      all.filter((b) =>
        b.state == 'done' && last.has(b.request) &&
        last.get(b.request)!.state != 'done'
      ).map((b) => b.request),
    )
    last = new Map(all.map((b) => [b.request, b]))
    // The step the person had open is done: the next one opens instead.
    if (fresh.size && (open === true || fresh.has(open as string))) {
      open = true
    }
    if (fresh.size && all.every((b) => b.state == 'done')) {
      finished = view.title ?? view.slug
      wait(() => {
        gone = true
        paint([], new Set())
      }, FINISHED)
    }
    paint(all, fresh)
  }
  // What the card shows open, read from its folds once one turned.
  let shown = (): true | string | undefined => {
    let card = slot.querySelector('details.Setup')
    if (!card?.hasAttribute('open')) return undefined
    let step = card.querySelector<HTMLElement>('details[data-blocker][open]')
    return step?.dataset.blocker ?? true
  }
  let toggled = () => {
    let was = open
    open = shown()
    // The card opened by hand opens on the next step that can be done.
    let step = open === true && was === undefined &&
      next([...last.values()])?.request
    if (step) doc.getElementById(stepId(step))?.setAttribute('open', '')
    address()
  }
  // The address saying what is open.
  let address = () => {
    if (!win) return
    let to = new URL(win.location.href)
    to.searchParams.delete(OPEN)
    to.searchParams.delete(ITEM)
    if (open === true) to.searchParams.set(OPEN, '')
    else if (open) to.searchParams.set(ITEM, open)
    let href = to.href.replace(`${OPEN}=`, OPEN).replace(/[?&]$/, '')
    if (href != win.location.href) {
      win.history.replaceState(win.history.state, '', href)
    }
  }
  // The sheet turned into the corner card, shut, or the card into the
  // sheet, open on the step open in the card, else the one open when it was
  // minimized, else the next to do; the card moving from one place to the
  // other where the browser can show it.
  let kept: true | string | undefined
  let resize = (to: boolean) => {
    if (to == sheet) return
    sheet = to
    if (!sheet) kept = open
    let still = typeof kept == 'string' && last.get(kept)?.state != 'done'
    open = sheet ? open ?? (still ? kept : true) : undefined
    let redraw = () => paint([...last.values()], new Set())
    let move = doc.startViewTransition
    if (move) move.call(doc, redraw)
    else redraw()
    address()
  }
  // A press on what turns it, or, in the sheet, on its head (which would
  // otherwise shut it in place).
  let sized = (e: Event) => {
    let at = e.target as Element
    let to = at.closest(`[${SIZE}]`)?.getAttribute(SIZE) ??
      (sheet && at.closest('.Setup_Head') ? 'corner' : undefined)
    if (!to) return
    e.preventDefault()
    resize(to == 'sheet')
  }
  // A press doing its step here: the rows say when it is done.
  let pressed = async (e: Event) => {
    sized(e)
    let go = (e.target as Element).closest<HTMLButtonElement>(`[${NEED}]`)
    if (!go || go.disabled) return
    go.disabled = true
    let said = go.parentElement?.querySelector('[role=alert]')
    said?.remove()
    try {
      await graph.mutate([
        needRequest(mint(), view.space, go.getAttribute(NEED)!),
      ], { optimistic: false })
    } catch (error) {
      let alert = doc.createElement('p')
      alert.setAttribute('role', 'alert')
      alert.textContent = actionFailure(
        error,
        'That did not go through. Try again.',
      )
      go.after(alert)
    }
    go.disabled = false
  }
  // A fold's toggle does not bubble, so the slot hears it on the way down.
  slot.addEventListener('toggle', toggled, true)
  slot.addEventListener('click', pressed)
  let uncopy = copying(slot)
  // On the page's stack of what Escape closes, while it is the sheet.
  let unstack = openOverlay(slot, () => resize(false), {
    opener: null,
    shown: () => sheet && !!slot.querySelector('.Setup-sheet'),
  })
  let off = rows.subscribe(draw)
  draw()
  return () => {
    slot.removeEventListener('toggle', toggled, true)
    slot.removeEventListener('click', pressed)
    uncopy()
    unstack()
    off()
    rows.close()
  }
}

/** Bind each slot a page brings, once, and let it go as its page leaves. */
export let start = (
  doc: Document = document,
  graphOf: (person: string) => Pick<Client, 'watch' | 'mutate'> = (person) =>
    pageGraph([blockerWords], person),
) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let slot of doc.querySelectorAll<HTMLElement>(`[${SLOT}]`)) {
      if (bound.has(slot)) continue
      bound.add(slot)
      let { person } = JSON.parse(slot.getAttribute(SLOT)!) as BlockersView
      let stop = bindBlockers(slot, graphOf(person))
      leaving(doc).addEventListener('abort', () => {
        bound.delete(slot)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
