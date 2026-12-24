import { stringify } from '@yaks/vocab/wire'

// The vault a browser has: one IndexedDB object store, keyed by eid, holding
// one record per entity that has a browser-owned component.
//
// IndexedDB is an event-based API, so everything here is a small promise
// wrapper around a request, plus one rule: a write resolves on the
// transaction, not on the request. A request succeeds as soon as the object
// store accepts the value; the transaction is what makes it durable, and a
// caller writing through after a commit wants the second one.
//
// Open lazily: a page that never needs its vault never opens a database.
// If the browser denies access, that vault instead keeps rows in memory.

import { answerCache } from './answers.ts'
import { ask, done, opening } from './idb-requests.ts'
import type { Eid } from '@yaks/graph'
import { type Saved, stash, type Vault } from './vault.ts'
import { recover, removed, type Trashed } from './vault-trash.ts'
import { wireStash, type WireVault } from './wire-vault.ts'

/** How an IndexedDB vault is addressed. */
export type IdbOpts = {
  /** the database name (default: `yaks`) */
  name?: string
  /** the object store inside it (default: `local`) */
  store?: string
  /** the IndexedDB implementation (default: the global `indexedDB`) — a test
   * passes a stand-in, a worker passes its own */
  indexedDB?: IDBFactory
}

// Switch only for a storage access denial. Unexpected open and transaction
// failures still reach the caller rather than silently losing persistence.
let available = <T extends object>(
  db: () => Promise<IDBDatabase>,
  disk: (db: () => Promise<IDBDatabase>) => T,
  memory: () => T,
): T => {
  let kept = disk(db)
  let chosen: Promise<T> | undefined
  let select = () =>
    chosen ??= db().then(() => kept, (error) => {
      if (
        error?.name !== 'SecurityError' && error?.name !== 'NotAllowedError'
      ) {
        chosen = undefined
        throw error
      }
      console.warn('@yaks/client: IndexedDB access denied; using memory', error)
      return memory()
    })
  return Object.fromEntries(
    Object.keys(kept).map((name) => [
      name,
      async (...args: unknown[]) => {
        let vault = await select()
        let call = Reflect.get(vault, name) as (...args: unknown[]) => unknown
        return call(...args)
      },
    ]),
  ) as T
}

/**
 * A {@link Vault} over IndexedDB: where {@link client} stores this browser's
 * own components when it is running in a browser.
 *
 * ```ts ignore
 * let kept = keep(graph, idb({ name: 'recipes' }))
 * ```
 *
 * Give each application its own database name. The object store is created
 * on first open and nothing in it is versioned: a record is an entity's id,
 * its number, and the components it had, which is the same shape the graph
 * reads back.
 */
export let idb = (opts: IdbOpts = {}): Vault => {
  let name = opts.name ?? 'yaks'
  let store = opts.store ?? 'local'
  let trash = store + '-trash'
  let db = opening(opts, name, 2, (db) => {
    if (!db.objectStoreNames.contains(store)) {
      db.createObjectStore(store, { keyPath: 'eid' })
    }
    if (!db.objectStoreNames.contains(trash)) {
      db.createObjectStore(trash, { keyPath: 'id' })
    }
  }, [store, trash])
  return available(db, (db) => local(db, store, trash), stash)
}

let local = (
  db: () => Promise<IDBDatabase>,
  store: string,
  trash: string,
): Vault => {
  // Capture and remove share one transaction: no tab can update a source
  // between its last recoverable snapshot and its removal.
  let write = async (body: (s: IDBObjectStore, t: IDBObjectStore) => void) => {
    let tx = (await db()).transaction([store, trash], 'readwrite')
    let completed = done(tx)
    body(tx.objectStore(store), tx.objectStore(trash))
    await completed
  }
  let retain = (t: IDBObjectStore, row: Saved) =>
    t.put({ id: crypto.randomUUID(), at: Date.now(), row } satisfies Trashed)

  return {
    load: async () => {
      let tx = (await db()).transaction(store, 'readonly')
      return await ask<Saved[]>(tx.objectStore(store).getAll())
    },
    trash: async () => {
      let tx = (await db()).transaction(trash, 'readonly')
      return await ask<Trashed[]>(tx.objectStore(trash).getAll())
    },
    restore: async (id) => {
      let restored: Saved | undefined
      await write((s, t) => {
        let req = t.get(id) as IDBRequest<Trashed | undefined>
        req.onsuccess = () => {
          if (!req.result) return
          let row = req.result.row
          let current = s.get(row.eid) as IDBRequest<Saved | undefined>
          current.onsuccess = () => {
            restored = recover(row, current.result)
            s.put(restored)
          }
        }
      })
      return restored
    },
    save: (recs: Saved[]) =>
      write((s, t) => {
        for (let row of recs) {
          let req = s.get(row.eid) as IDBRequest<Saved | undefined>
          req.onsuccess = () => {
            if (req.result && removed(req.result.comps, row.comps)) {
              retain(t, req.result)
            }
            s.put(row)
          }
        }
      }),
    drop: (eids: Eid[]) =>
      write((s, t) => {
        for (let eid of eids) {
          let req = s.get(eid) as IDBRequest<Saved | undefined>
          req.onsuccess = () => {
            if (req.result) retain(t, req.result)
            s.delete(eid)
          }
        }
      }),
    clear: () =>
      write((s, t) => {
        let req = s.openCursor()
        req.onsuccess = () => {
          let cursor = req.result
          if (!cursor) return
          retain(t, cursor.value)
          cursor.delete()
          cursor.continue()
        }
      }),
    take: async (rows) => {
      let changed: Saved[] = []
      let tx = (await db()).transaction(store, 'readwrite')
      let completed = done(tx), table = tx.objectStore(store)
      // Reads and conditional deletes share a transaction, so an older tab's
      // newer text can never fall between a comparison and its delete.
      for (let row of rows) {
        let req = table.get(row.eid) as IDBRequest<Saved | undefined>
        req.onsuccess = () => {
          let current = req.result
          if (!current) return
          if (stringify(current) == stringify(row)) {
            table.delete(row.eid)
          } else changed.push(current)
        }
      }
      await completed
      return changed
    },
  }
}

/** IndexedDB for the server-synchronized rows, scoped to one server epoch. It
 * uses a separate database (default: `yaks-wire`), so discarding the rows on
 * an epoch mismatch cannot erase this browser's own {@link Vault}. Reads walk
 * an index cursor rather than calling getAll, and both what is kept on disk
 * and the array returned are bounded. The name passed must differ from the
 * vault's database name. */
export let wireIdb = (opts: IdbOpts = {}): WireVault => {
  let db = opening(opts, opts.name ?? 'yaks-wire', 1, (db) => {
    let rows = db.createObjectStore('rows', { keyPath: 'eid' })
    rows.createIndex('order', 'order')
    db.createObjectStore('meta')
  })
  return available(db, wire, wireStash)
}

let wire = (db: () => Promise<IDBDatabase>): WireVault => {
  let transaction = async <T>(
    mode: IDBTransactionMode,
    body: (rows: IDBObjectStore, meta: IDBObjectStore) => Promise<T>,
  ): Promise<T> => {
    let tx = (await db()).transaction(['rows', 'meta'], mode)
    let finish = done(tx)
    try {
      let out = await body(tx.objectStore('rows'), tx.objectStore('meta'))
      await finish
      return out
    } catch (error) {
      try {
        tx.abort()
      } catch { /* already aborted */ }
      await finish.catch(() => {})
      throw error
    }
  }
  // Every put is given a fresh `order` number, so the newest `limit` order
  // numbers cover at most `limit` rows: prune walks the oldest keys up to
  // that bound, takes one step when there is nothing to delete, and never
  // counts the object store.
  let prune = (rows: IDBObjectStore, order: number, limit: number) =>
    new Promise<void>((ok, no) => {
      if (order <= limit) {
        ok()
        return
      }
      let req = rows.index('order').openKeyCursor()
      req.onerror = () => no(req.error)
      req.onsuccess = () => {
        let cursor = req.result
        if (!cursor || Number(cursor.key) > order - limit) {
          ok()
          return
        }
        rows.delete(cursor.primaryKey)
        cursor.continue()
      }
    })
  let bounded = (rows: IDBObjectStore, limit: number): Promise<Saved[]> =>
    new Promise((ok, no) => {
      if (!limit) {
        ok([])
        return
      }
      let req = rows.index('order').openCursor(null, 'prev')
      let saved: Saved[] = []
      req.onerror = () => no(req.error)
      req.onsuccess = () => {
        let cursor = req.result
        if (!cursor) {
          ok(saved.reverse())
          return
        }
        let r = cursor.value
        saved.push({ eid: r.eid, num: r.num, prefix: r.prefix, comps: r.comps })
        if (saved.length === limit) {
          ok(saved.reverse())
          return
        }
        cursor.continue()
      }
    })
  let check = (limit: number) => {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new Error('invalid retention limit')
    }
  }
  // Whether what is kept is `epoch`'s; if not, it is cleared and starts as
  // `epoch`'s, empty.
  let claimed = async (
    rows: IDBObjectStore,
    meta: IDBObjectStore,
    epoch: string,
  ) => {
    if (await ask(meta.get('epoch')) === epoch) return true
    rows.clear()
    meta.delete('answers')
    meta.delete('answerBytes')
    meta.put(epoch, 'epoch')
    meta.put(0, 'order')
    return false
  }
  return {
    peek: (epoch, eid) =>
      transaction('readonly', async (rows, meta) => {
        if (await ask(meta.get('epoch')) !== epoch) return
        let row = await ask(rows.get(eid))
        if (row) {
          let { num, prefix, comps } = row
          return { eid, num, prefix, comps }
        }
      }),
    loadAnswers: async (epoch, bytes) => {
      let bounded = answerCache(bytes)
      let oversized = await transaction('readonly', async (_rows, meta) => {
        if (await ask(meta.get('epoch')) !== epoch) return false
        // Read the recorded size before reading the saved results
        // themselves. A budget smaller than last time's discards them whole
        // rather than reading an oversized record in.
        let size = await ask(meta.get('answerBytes'))
        if (typeof size !== 'number' || size > bytes) return true
        for (let answer of await ask(meta.get('answers')) ?? []) {
          bounded.put(answer)
        }
        return false
      })
      if (oversized) {
        await transaction('readwrite', (_rows, meta) => {
          meta.delete('answers')
          meta.delete('answerBytes')
          return Promise.resolve()
        })
      }
      return bounded.values()
    },
    saveAnswers: (epoch, answers, bytes) =>
      transaction('readwrite', async (_rows, meta) => {
        let bounded = answerCache(bytes)
        for (let answer of answers) bounded.put(answer)
        if (await ask(meta.get('epoch')) === epoch) {
          meta.put(bounded.values(), 'answers')
          meta.put(bounded.bytes(), 'answerBytes')
        }
      }),
    load: (epoch, limit) => {
      check(limit)
      return transaction('readwrite', async (rows, meta) => {
        if (!await claimed(rows, meta, epoch)) return []
        await prune(rows, Number(await ask(meta.get('order')) ?? 0), limit)
        return await bounded(rows, limit)
      })
    },
    claim: (epoch) =>
      transaction('readwrite', async (rows, meta) => {
        await claimed(rows, meta, epoch)
      }),
    save: (epoch, saved, limit) => {
      check(limit)
      return transaction('readwrite', async (rows, meta) => {
        if (await ask(meta.get('epoch')) !== epoch) return
        let order = Number(await ask(meta.get('order')) ?? 0)
        for (let r of saved) rows.put({ ...r, order: ++order })
        meta.put(order, 'order')
        await prune(rows, order, limit)
      })
    },
    drop: (epoch, eids) =>
      transaction('readwrite', async (rows, meta) => {
        if (await ask(meta.get('epoch')) !== epoch) return
        for (let eid of eids) rows.delete(eid)
      }),
  }
}
