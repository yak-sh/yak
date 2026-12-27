// What a started store still owes and has no run for: calls an earlier
// incarnation claimed and never answered, texts queued with no vector, and a
// lexicon never told whole. Each is looked for by one row. The host lends its
// graph and what it knows of its queues.
import { enqueue, onceOwed } from '@yaks/effects'
import type { Eid, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { line, sub } from '@yaks/query'
import { OPEN } from '@yaks/tools'

/** What a store lends to find what it still owes. */
export type StoreResumingHost = {
  /** whether this is an app's store, which alone runs calls */
  app: () => boolean
  dormant: () => boolean
  /** its graph, written as the kernel */
  graph: () => Graph
  /** the calls claimed by an incarnation that has died */
  abandoned: () => Promise<Eid[]>
  /** whether queued texts wait for a vector it can ask for */
  texts: () => boolean
  /** whether its lexicon was never told whole */
  lexicon: () => boolean
}

export type StoreResuming = {
  /** owes a run for each thing left without one */
  resume: () => Promise<void>
  /** owes a run of `handler` unless one is still to start */
  owe: (handler: 'embed_texts' | 'tell_lexicon') => Promise<void>
}

/** Finds what one incarnation of a store was left owing. */
export let storeResuming = (host: StoreResumingHost): StoreResuming => {
  let owe: StoreResuming['owe'] = async (handler) => {
    if (host.dormant()) return
    let g = host.graph()
    let run = await onceOwed(g, handler)
    if (!run) return
    try {
      await g.apply([run], { trusted: true })
    } catch (error) {
      // A write owed it first.
      if (!(error instanceof Stale)) throw error
    }
  }

  // A claimed call owes no effect any more: its run was spent when the
  // incarnation died. It looks first among the calls still open, never the
  // ones that ended: a store whose schedule fires every minute holds 100,000
  // of those (bug 8c264d7a).
  let reclaim = async () => {
    let g = host.graph()
    let held = await g.read(
      line`${sub(OPEN)}&.execution.state=running&.limit=1`,
    )
    if (!held.length) return
    for (let eid of await host.abandoned()) await enqueue(g, 'call_ready', eid)
  }

  return {
    owe,
    resume: async () => {
      if (host.app()) await reclaim()
      if (host.texts()) await owe('embed_texts')
      if (host.lexicon()) await owe('tell_lexicon')
    },
  }
}
