import type { Store } from '@yaks/draft/browser'
/**
 * A person's drafts in a space's Operator store, kept in the tab's page
 * graph (./operator-drafts.ts): the store a draft desk asks of
 * (@yaks/draft/browser `browserDrafts`), the line it watches, and whether
 * the page graph's socket is open, which says whether a draft has reached
 * the store or is kept on this device.
 *
 * @module
 */
import { draftDoc } from '@yaks/draft/vocab'
import { type Clock, system } from '@yaks/fp'
import { pageGraph } from '@yaks/dashboard/page-graph'
import {
  draftStore,
  operatorDrafts,
  operatorDraftWords,
} from './operator-drafts.ts'

/** `person`'s drafts in the Operator store of the space `space`. */
export let pageDrafts = (
  space: string,
  person: string,
  open = pageGraph,
): {
  store: Store
  line: () => string
  connected: (fn: (open: boolean) => void) => () => void
} => {
  let graph = open([draftDoc, operatorDraftWords], person)
  return {
    store: draftStore(graph, space, person),
    line: () => operatorDrafts(space),
    /** be told whether the page graph's socket is open now, and each time
     * it opens (true) or closes */
    connected: (fn: (open: boolean) => void): () => void => {
      let off = graph.wire?.onConnection(fn) ?? (() => {})
      fn(graph.wire?.connected() ?? false)
      return off
    },
  }
}

/** What the page says under its box while its drafts cannot reach the store. */
export let KEPT = 'Your draft is kept on this device until syncing returns.'

/** A box that says something under itself (./operator-box-browser.ts). */
type Saying = {
  said: () => string
  set: (change: { said: string; error?: string }) => void
}

/**
 * The page's word under its box (`box`, once it is mounted) while the page
 * graph's socket is closed: once it has stayed closed `wait` ms, that the
 * draft is kept on this device, unless the box says something already; and
 * nothing once the socket opens again. Told by `connected`
 * ({@link pageDrafts}); what it answers stops it.
 */
export let keptOffline = (
  connected: (fn: (open: boolean) => void) => () => void,
  box: () => Saying | undefined,
  { clock = system, wait = 10_000 }: { clock?: Clock; wait?: number } = {},
): () => void => {
  let waiting: (() => void) | undefined
  let off = connected((open) => {
    waiting?.()
    waiting = undefined
    if (!open) {
      waiting = clock.after(wait, () => {
        if (!box()?.said()) box()?.set({ said: KEPT })
      })
    } else if (box()?.said() == KEPT) box()!.set({ said: '', error: '' })
  })
  return () => {
    waiting?.()
    off()
  }
}
