import type { Bundle } from '@yaks/graph'
import {
  outboxHolds,
  outboxIdb,
  type OutboxStore,
  type Pending,
} from '@yaks/sync'

type Envelope = { entities: Bundle[]; image?: Bundle[] }

/** Keep the existing app/person scope and recover writes from older pages. */
export let appOutbox = (
  scope: string,
  identity: () => Promise<string | null>,
): OutboxStore<Bundle[]> => {
  let disk: OutboxStore<Envelope> | undefined
  let denied = false
  let closed = false
  // Sandboxed pages expose IndexedDB but cannot open a database in their
  // opaque origin. There is no outbox to look up by person there.
  let storable = () => !!globalThis.indexedDB && globalThis.origin != 'null'
  // A browser that refuses the database keeps writes in memory only.
  let refused = (error: unknown) => {
    if (!(error instanceof DOMException) || error.name !== 'SecurityError') {
      throw error
    }
    denied = true
    disk?.close?.()
    disk = undefined
  }
  let open = async () => {
    if (disk) return disk
    let person = await identity()
    if (closed) return
    return disk ??= outboxIdb<Envelope>(`${scope}:${person ?? 'anonymous'}`)
  }
  return {
    load: async () => {
      if (!storable()) return []
      try {
        // Ask who only for a write that is waiting: a sibling store this space
        // lacks refuses the question, and nothing was there to restore.
        if (!await outboxHolds(`${scope}:`)) return []
        return (await (await open())?.load() ?? []).map((
          { sent, ...entry },
        ) => ({ ...entry, sent: sent.entities }))
      } catch (error) {
        refused(error)
        return []
      }
    },
    put: async (entry: Pending<Bundle[]>) => {
      if (!storable() || denied) return
      try {
        await (await open())?.put({ ...entry, sent: { entities: entry.sent } })
      } catch (error) {
        refused(error)
      }
    },
    remove: async (key) => await disk?.remove(key),
    close: () => {
      closed = true
      disk?.close?.()
    },
  }
}
