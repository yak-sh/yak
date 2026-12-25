/**
 * The person's lists that were not in when the page was drawn, read from the
 * tab's page graph (./operator-lists.ts) and drawn where they belong, their
 * waiting rows added to the side's Updates badges and the installed page's
 * icon.
 *
 * @module
 */
import type { Client } from '@yaks/client'
import { fragment } from '@yaks/html/dom'
import { createElement as h, Fragment, type ReactNode } from 'react'
import { inPage } from '@yaks/ui/in-page'
import { leaving, PAGE } from '@yaks/ui/navigate'
import { listsIn, listWords, operatorLists, waitsOf } from './operator-lists.ts'
import {
  listsOf,
  PART,
  SLOT,
  type Slot,
  Unread,
} from './operator-lists-view.ts'
import { pageGraph } from '@yaks/dashboard/page-graph'

// `waiting` more rows need the person: on each Updates badge, beside its own
// count (@yaks/dashboard/side-browser `countAcross`), and on the installed page's icon.
let count = (doc: Document, waiting: number) => {
  for (let badge of doc.querySelectorAll<HTMLElement>('[data-plus]')) {
    let plus = Number(badge.dataset.plus) + waiting
    badge.dataset.plus = String(plus)
    if (badge.dataset.count == null) continue
    let n = Number(badge.dataset.count) + plus
    badge.textContent = n ? String(n) : ''
    badge.hidden = !n
  }
  let offer = doc.querySelector<HTMLElement>('[data-alerts-offer][data-badge]')
  if (!offer) return
  let n = Number(offer.dataset.badge) + waiting
  offer.dataset.badge = String(n)
  globalThis.navigator?.setAppBadge?.(n)?.catch(() => {})
}

/** Draw the lists in `slots`, all of one page, once `graph` answers them; the
 * answer lets go. */
export let bindLists = (
  slots: HTMLElement[],
  graph: Pick<Client, 'watch'>,
): () => void => {
  let doc = slots[0].ownerDocument
  let asked = (slot: HTMLElement) =>
    JSON.parse(slot.getAttribute(SLOT)!) as Slot
  let { space } = asked(slots[0])
  let watch = graph.watch(operatorLists(space))
  let done = false
  let draw = () => {
    if (done || !watch.ready && !watch.refused) return
    done = true
    let lists = watch.refused ? undefined : listsIn(watch.value, space)
    for (let slot of slots) {
      let waits = slot.getAttribute(PART) == 'waits'
      let { action, back } = asked(slot)
      let nodes: ReactNode[] = lists
        ? listsOf(lists, waits, action, back)
        : waits
        ? [h(Unread, null)]
        : []
      let column = slot.closest<HTMLElement>('.Talk_Lists')
      slot.replaceWith(fragment(doc, h(Fragment, null, ...nodes)))
      if (column?.children.length) column.hidden = false
    }
    if (lists) count(doc, waitsOf(lists))
    watch.close()
  }
  watch.subscribe(draw)
  draw()
  return () => {
    if (!done) watch.close()
    done = true
  }
}

let begin = (doc: Document = document) => {
  let bound = new WeakSet<Element>()
  let each = () => {
    let slots = [...doc.querySelectorAll<HTMLElement>(`[${SLOT}]`)]
      .filter((slot) => !bound.has(slot))
    if (!slots.length) return
    for (let slot of slots) bound.add(slot)
    let { person } = JSON.parse(slots[0].getAttribute(SLOT)!) as Slot
    let stop = bindLists(slots, pageGraph([listWords], person))
    leaving(doc).addEventListener('abort', stop, { once: true })
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) begin()
