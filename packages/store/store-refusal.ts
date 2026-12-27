// A store whose start failed. Its rows are as they were, since the start ran
// in one transaction and it unwound, and nothing above the storage was raised
// to read them, so it says why and answers nothing else. Fixed code arrives as
// a new incarnation, which starts again.
import { opaque, unserved } from '@yaks/durable-object/resets'
import { Closed } from '@yaks/durable-object/rewind'
import { stopped } from '@yaks/workerd/defects'

/** What a store lends its refusal. */
export type StoreRefusalHost = {
  now: () => number
  /** how long a start the runtime failed is held off, in ms */
  restart: () => number
  /** has the next request start the store again */
  forget: () => void
  name: () => string
  report: (error: unknown, store: string) => void
}

export type StoreRefusal = {
  /** why the store would not start, or null where it did */
  why: () => string | null
  /** keeps why a start failed, and reports it */
  failed: (error: unknown) => void
  /** lifts the refusal, once a start has built the graph */
  clear: () => void
  /** whether a held-off start is still to come */
  waits: () => boolean
  /** starts again where a held-off start is due */
  retry: () => void
  /** the answer of every door while refused */
  answer: () => Response
}

/** The refusal of one incarnation of a store. */
export let storeRefusal = (host: StoreRefusalHost): StoreRefusal => {
  let refused: string | null = null
  // Null where the schema refused, which waits for fixed code.
  let again: number | null = null
  return {
    why: () => refused,
    clear: () => {
      refused = null
    },
    waits: () => again != null,
    // The refusal stands until the new start has built the graph, so nothing
    // meanwhile reads a store half started.
    retry: () => {
      if (!refused || again == null || host.now() < again) return
      again = null
      host.forget()
    },
    failed: (error) => {
      // A statement refused for the rows this object already spent is a wait,
      // not a schema that refused: the start runs again once the window ends,
      // and whoever met it is answered as stopped.
      // So is a directory put back and not yet reconciled.
      if (stopped(error) || error instanceof Closed) {
        host.forget()
        throw error
      }
      let message = 'the schema refused'
      try {
        message = (error instanceof Error ? error.message : String(error)) ||
          message
      } catch { /* a thrown value need not be printable */ }
      refused = message
      // The runtime failing a call the start made (its serving copy's object
      // moving, bug e1871a99) says nothing of the schema. The store refuses
      // for a moment, keeping the writes it is sent, and then starts again:
      // held off, so the works of one alarm do not each spend a start's
      // retries.
      let passing = opaque(error) || unserved(error)
      again = passing ? host.now() + host.restart() : null
      // A refused store answers nothing, so it is a defect, not an answer:
      // the tracker hears it named by the store.
      let store = ''
      try {
        store = host.name()
      } catch { /* a store too broken to read its own name */ }
      host.report(error, store)
      console.warn(
        passing ? 'store: start failed' : 'store: schema refused',
        refused,
      )
    },
    answer: () =>
      Response.json({
        error: 'Refused',
        message: refused ?? 'this store could not start',
      }, { status: 503, headers: { 'x-yak-migration': 'refused' } }),
  }
}
