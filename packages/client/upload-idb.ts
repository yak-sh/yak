// A file and the row that can find it arrive in one transaction. Checkpoints
// update only the row, and the final receipt replaces the bytes atomically.
import type { Eid } from '@yaks/graph'
import { ask, done } from './idb-requests.ts'
import { missingUpload, type UploadRow } from './upload-rows.ts'

type Entry = { row: UploadRow; file: Blob }
type UploadDisk = {
  list: () => Promise<UploadRow[]>
  add: (entries: Entry[]) => Promise<void>
  remove: (eid: Eid) => Promise<boolean>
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

export let uploadDisk = (scope: string, factory?: IDBFactory): UploadDisk => {
  let held: Promise<IDBDatabase> | undefined
  let db = () =>
    held ??= new Promise<IDBDatabase>((ok, no) => {
      let idb = factory ?? globalThis.indexedDB
      if (!idb) throw new Error('This browser cannot keep uploads for later')
      let req = idb.open('yaks:uploads:' + scope, 1)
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
        finished = listing.result.every((row) => row.upload_result)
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
    remove: async (eid) => {
      let tx = (await db()).transaction([ROWS, FILES], 'readwrite')
      let committed = done(tx)
      let rows = tx.objectStore(ROWS), files = tx.objectStore(FILES)
      let request = rows.get(eid) as IDBRequest<UploadRow | undefined>
      let removed = false
      request.onsuccess = () => {
        if (!request.result || request.result.upload_result) return
        removed = true
        rows.delete(eid)
        files.delete(eid)
        clearFinished(rows, files)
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
          clearFinished(rows, files)
        }
      }
      await committed
      return next
    },
    close: () => void held?.then((db) => db.close(), () => {}),
  }
}
