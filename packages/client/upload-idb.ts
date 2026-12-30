// A file and the row that can find it arrive in one transaction. Checkpoints
// update only the row, and the final receipt replaces the bytes atomically.
import type { Eid } from '@yaks/graph'
import { ask, done } from './idb-requests.ts'
import { missingUpload, type UploadRow } from './upload-rows.ts'

type Entry = { row: UploadRow; file: Blob }
type UploadDisk = {
  list: () => Promise<UploadRow[]>
  add: (entries: Entry[]) => Promise<void>
  remove: (eid: Eid, receipt?: boolean) => Promise<boolean>
  read: (eid: Eid) => Promise<UploadRow | undefined>
  file: (eid: Eid) => Promise<Blob | undefined>
  change: (
    eid: Eid,
    patch: (row: UploadRow) => UploadRow,
  ) => Promise<UploadRow | undefined>
  close: () => void
}

let ROWS = 'rows'
let FILES = 'files'

let clearFinished = (rows: IDBObjectStore, files: IDBObjectStore) => {
  let count = files.count()
  count.onsuccess = () => {
    if (count.result) return
    let pending = rows.getAll() as IDBRequest<UploadRow[]>
    pending.onsuccess = () => {
      if (pending.result.every((row) => row.upload_result)) rows.clear()
    }
  }
}

let PREFIX = 'yaks:uploads:'

/** The IndexedDB a page may keep files in: none on a sandboxed page (a
 * preview, an install), whose opaque origin keeps nothing there. A preview
 * page in Chrome threw an uncaught rejection with no reason at its
 * `databases()` call (bug 3de32811). */
/// keeping({ origin: 'null', indexedDB: {} as IDBFactory }) -> undefined
/// keeping({ origin: 'https://a.yaks.app' }) -> undefined
export let keeping = (
  at: { origin?: string; indexedDB?: IDBFactory } = globalThis,
): IDBFactory | undefined => at.origin == 'null' ? undefined : at.indexedDB

/** The scopes of every queue in this browser still holding a file to send,
 * among those `named` passes: what a page may resume though it never asked
 * for that queue. */
export let unsent = async (
  named: (scope: string) => boolean = () => true,
  factory: IDBFactory | undefined = keeping(),
): Promise<string[]> => {
  let all = await factory?.databases?.() ?? []
  let scopes = all.flatMap(({ name }) =>
    name?.startsWith(PREFIX) && named(name.slice(PREFIX.length))
      ? [name.slice(PREFIX.length)]
      : []
  )
  let held = await Promise.all(scopes.map(async (scope) => {
    let db = await ask(factory!.open(PREFIX + scope))
    try {
      if (!db.objectStoreNames.contains(FILES)) return false
      return await ask(db.transaction(FILES).objectStore(FILES).count()) > 0
    } finally {
      db.close()
    }
  }))
  return scopes.filter((_, i) => held[i])
}

type Kept = { rows: Map<Eid, UploadRow>; files: Map<Eid, Blob> }
let pages = new Map<string, Kept>()

/** Uploads kept for the life of the page, by the rules the browser's disk
 * keeps them by. A queue opened again on its scope finds its files. */
export let pageDisk = (scope: string, keepReceipts = false): UploadDisk => {
  let kept = pages.get(scope)
  if (!kept) pages.set(scope, kept = { rows: new Map(), files: new Map() })
  let { rows, files } = kept
  let settle = () => {
    if (keepReceipts || files.size) return
    if ([...rows.values()].every((row) => row.upload_result)) rows.clear()
  }
  return {
    list: () => {
      settle()
      return Promise.resolve(
        [...rows.values()].map((row) =>
          row.upload_result || files.has(row.eid) ? row : missingUpload(row)
        ),
      )
    },
    read: (eid) => Promise.resolve(rows.get(eid)),
    file: (eid) => Promise.resolve(files.get(eid)),
    add: (entries) => {
      for (let { row, file } of entries) {
        rows.set(row.eid, row)
        files.set(row.eid, file)
      }
      return Promise.resolve()
    },
    remove: (eid, receipt = false) => {
      let row = rows.get(eid)
      if (!row || !receipt && row.upload_result) return Promise.resolve(false)
      rows.delete(eid)
      files.delete(eid)
      settle()
      return Promise.resolve(true)
    },
    change: (eid, patch) => {
      let row = rows.get(eid)
      if (!row || row.upload_result) return Promise.resolve(row)
      let next = patch(row)
      rows.set(eid, next)
      if (next.upload_result) {
        files.delete(eid)
        settle()
      }
      return Promise.resolve(next)
    },
    close: () => {},
  }
}

export let uploadDisk = (
  scope: string,
  factory?: IDBFactory,
  keepReceipts = false,
): UploadDisk => {
  // A walled page (a draft's preview, an install) has an `indexedDB` that
  // refuses every call, handed in by its app or not.
  if (globalThis.origin == 'null') return pageDisk(scope, keepReceipts)
  let held: Promise<IDBDatabase> | undefined
  let db = () =>
    held ??= new Promise<IDBDatabase>((ok, no) => {
      let idb = factory ?? keeping()
      if (!idb) throw new Error('This browser cannot keep uploads for later')
      let req = idb.open(PREFIX + scope, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(ROWS, { keyPath: 'eid' })
        req.result.createObjectStore(FILES)
      }
      req.onsuccess = () => {
        let opened = req.result
        opened.onclose = () => held = undefined
        opened.onversionchange = () => {
          held = undefined
          opened.close()
        }
        ok(opened)
      }
      req.onerror = () => no(req.error)
    }).catch((error) => {
      held = undefined
      throw error
    })

  let read = async <T>(store: string, eid: Eid): Promise<T | undefined> =>
    await ask((await db()).transaction(store).objectStore(store).get(eid))
  return {
    list: async () => {
      let tx = (await db()).transaction([ROWS, FILES], 'readwrite')
      let committed = done(tx)
      let rows = tx.objectStore(ROWS), files = tx.objectStore(FILES)
      let listing = rows.getAll() as IDBRequest<UploadRow[]>
      let keys = files.getAllKeys()
      let finished = false
      listing.onsuccess = () => {
        finished = !keepReceipts &&
          listing.result.every((row) => row.upload_result)
        if (finished) {
          rows.clear()
          files.clear()
        }
      }
      await committed
      if (finished) return []
      let present = new Set(keys.result)
      return listing.result.map((row) =>
        row.upload_result || present.has(row.eid) ? row : missingUpload(row)
      )
    },
    read: (eid) => read<UploadRow>(ROWS, eid),
    file: (eid) => read<Blob>(FILES, eid),
    add: async (entries) => {
      let tx = (await db()).transaction([ROWS, FILES], 'readwrite', {
        durability: 'strict',
      })
      let committed = done(tx)
      let rows = tx.objectStore(ROWS), files = tx.objectStore(FILES)
      for (let { row, file } of entries) {
        files.add(file, row.eid)
        rows.put(row)
      }
      await committed
    },
    remove: async (eid, receipt = false) => {
      let tx = (await db()).transaction([ROWS, FILES], 'readwrite')
      let committed = done(tx)
      let rows = tx.objectStore(ROWS), files = tx.objectStore(FILES)
      let request = rows.get(eid) as IDBRequest<UploadRow | undefined>
      let removed = false
      request.onsuccess = () => {
        if (!request.result || !receipt && request.result.upload_result) return
        removed = true
        rows.delete(eid)
        files.delete(eid)
        if (!keepReceipts) clearFinished(rows, files)
      }
      await committed
      return removed
    },
    change: async (eid, patch) => {
      let tx = (await db()).transaction([ROWS, FILES], 'readwrite')
      let committed = done(tx)
      let rows = tx.objectStore(ROWS)
      let request = rows.get(eid) as IDBRequest<UploadRow | undefined>
      let next: UploadRow | undefined
      request.onsuccess = () => {
        let row = request.result
        if (!row) return
        if (row.upload_result) {
          next = row
          return
        }
        next = patch(row)
        rows.put(next)
        if (next.upload_result) {
          let files = tx.objectStore(FILES)
          files.delete(eid)
          if (!keepReceipts) clearFinished(rows, files)
        }
      }
      await committed
      return next
    },
    close: () => void held?.then((db) => db.close(), () => {}),
  }
}
