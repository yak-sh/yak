export let ask = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((ok, no) => {
    req.onsuccess = () => ok(req.result)
    req.onerror = () => no(req.error)
  })

export let done = (tx: IDBTransaction): Promise<void> =>
  new Promise((ok, no) => {
    tx.oncomplete = () => ok()
    tx.onabort = () => no(tx.error)
  })

export let opening = (
  opts: { indexedDB?: IDBFactory },
  name: string,
  version: number,
  upgrade: (db: IDBDatabase) => void,
  stores: string[] = [],
): () => Promise<IDBDatabase> => {
  let held: Promise<IDBDatabase> | undefined
  let open = (next?: number) =>
    new Promise<IDBDatabase>((ok, no) => {
      let factory = opts.indexedDB ?? globalThis.indexedDB
      if (!factory) {
        throw new Error('@yaks/client — no indexedDB in this environment')
      }
      let request = factory.open(name, next)
      let blocked = false
      request.onblocked = () => {
        blocked = true
        no(new Error('Close older tabs to upgrade the vault'))
      }
      request.onupgradeneeded = () => upgrade(request.result)
      request.onsuccess = () => {
        if (blocked) request.result.close()
        else ok(request.result)
      }
      request.onerror = () => no(request.error)
    })
  // An earlier vault could open the same name at the same version with a
  // different set of stores. Add missing stores without rewriting any rows.
  let fitted = async (next: number): Promise<IDBDatabase> => {
    let db = await open(next).catch((error) => {
      if (error?.name !== 'VersionError' || !stores.length) throw error
      return open()
    })
    if (stores.every((store) => db.objectStoreNames.contains(store))) return db
    db.close()
    return fitted(db.version + 1)
  }
  return () =>
    held ??= fitted(version).then((db) => {
      db.onclose = () => held = undefined
      db.onversionchange = () => {
        held = undefined
        db.close()
      }
      return db
    }, (error) => {
      held = undefined
      throw error
    })
}
