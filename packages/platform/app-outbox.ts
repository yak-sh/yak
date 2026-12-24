import type { Bundle } from '@yaks/graph'
import {
  hasOutboxIdb,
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
  let closed = false
  return {
    load: async () => {
      // Sandboxed pages expose IndexedDB but cannot open a database in their
      // opaque origin. There is no outbox to look up by person there.
      if (!globalThis.indexedDB || globalThis.origin == 'null') return []
      if (await hasOutboxIdb() === false) return []
      let person = await identity()
      if (closed) return []
      disk = outboxIdb<Envelope>(`${scope}:${person ?? 'anonymous'}`)
      try {
        return (await disk.load()).map(({ sent, ...entry }) => ({
          ...entry,
          sent: sent.entities,
        }))
      } catch (error) {
        if (
          !(error instanceof DOMException) || error.name !== 'SecurityError'
        ) {
          throw error
        }
        disk.close?.()
        disk = undefined
        return []
      }
    },
    put: async (entry: Pending<Bundle[]>) => {
      await disk?.put({ ...entry, sent: { entities: entry.sent } })
    },
    remove: async (key) => await disk?.remove(key),
    close: () => {
      closed = true
      disk?.close?.()
    },
  }
}
