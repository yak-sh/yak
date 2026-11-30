import { idb, stash, type Vault } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { outboxIdb, type OutboxStore, type Pending } from '@yaks/sync'

type Envelope = { entities: Bundle[]; image?: Bundle[] }

/** Keep the existing app/person scope and recover writes from older pages. */
export let appOutbox = (
  scope: string,
  identity: () => Promise<string | null>,
): OutboxStore<Bundle[]> => {
  let disk: OutboxStore<Envelope> | undefined
  return {
    load: async () => {
      if (!globalThis.indexedDB) return []
      let person = await identity()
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
    close: () => disk?.close?.(),
  }
}

/** The browser's own durable components use the same person boundary. */
export let appVault = (
  scope: string,
  identity: () => Promise<string | null>,
): Vault => {
  let open = identity().then((person) => ({
    disk: idb({ name: `yaks-local:${scope}:${person ?? 'anonymous'}` }),
  }))
  let vault = open.then(async ({ disk }) => {
    try {
      return { disk, rows: await disk.load() }
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'SecurityError') {
        throw error
      }
      return { disk: stash(), rows: [] }
    }
  })
  return {
    load: async () => (await vault).rows,
    save: async (rows) => (await vault).disk.save(rows),
    drop: async (eids) => (await vault).disk.drop(eids),
    clear: async () => (await vault).disk.clear(),
  }
}
