import { inPage } from '@yaks/ui/in-page'
/**
 * A space's blockers in the browser: the corner card (./blockers-view.ts)
 * drawn into its page's slot from the tab's page graph as the rows come and
 * move, so a step done anywhere leaves the card, and the last one done
 * leaves no card.
 *
 * What is open is in the address: opening the card puts `?blockers` on it
 * and opening a step `?blocker=<request>` (./blockers.ts `blockersPath`),
 * replacing the address in place, so it can be copied and opened again to
 * the same view. A page opened at either draws the card so.
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import type { Client } from '@yaks/client'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { pageGraph } from './page-graph.ts'
import {
  blockers,
  blockersHeld,
  blockerWords,
  ITEM,
  OPEN,
  opened,
} from './blockers.ts'
import { blockersCard, type BlockersView, SLOT } from './blockers-view.ts'

/** The part of a window the card keeps its address in. */
export type Addressed = Pick<Window, 'location' | 'history'>

/** Keep the card in `slot` drawn from `graph`, and the address of `win`
 * saying what of it is open; the answer lets go. */
export let bindBlockers = (
  slot: HTMLElement,
  graph: Pick<Client, 'watch'>,
  win: Addressed | null = slot.ownerDocument.defaultView,
): () => void => {
  let doc = slot.ownerDocument
  let view = JSON.parse(slot.getAttribute(SLOT)!) as BlockersView
  let rows = graph.watch(blockers(view.space))
  let open = win ? opened(win.location.href) : undefined
  let draw = () => {
    let next = slot.cloneNode(false) as HTMLElement
    let all = blockersHeld(rows.value, view.space)
    next.append(fragment(doc, blockersCard(all, open)))
    morph(slot, next)
  }
  // What the card shows open, read from its folds once one turned.
  let shown = (): true | string | undefined => {
    let card = slot.querySelector('details.Setup')
    if (!card?.hasAttribute('open')) return undefined
    let step = card.querySelector<HTMLElement>('details[data-blocker][open]')
    return step?.dataset.blocker ?? true
  }
  let toggled = () => {
    open = shown()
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
  // A fold's toggle does not bubble, so the slot hears it on the way down.
  slot.addEventListener('toggle', toggled, true)
  let off = rows.subscribe(draw)
  draw()
  return () => {
    slot.removeEventListener('toggle', toggled, true)
    off()
    rows.close()
  }
}

/** Bind each slot a page brings, once, and let it go as its page leaves. */
export let start = (
  doc: Document = document,
  graphOf: (person: string) => Pick<Client, 'watch'> = (person) =>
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
