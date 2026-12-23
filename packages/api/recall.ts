// What a live line takes from outside the graph: a DNS lookup, a provider's
// status. A watch's first answer is a page's load, which reads it. A later ask,
// set off by a write elsewhere, draws from what was read, so a page left open
// asks nobody outside again.

/** The reads made for a watch's first answer, by key, shared by each ask of it
 * until one is answered (./reached.ts). */
export type Load = Map<string, Promise<unknown>>

/** `read`'s answer for `key`, or one kept from an earlier read of it. */
export type Recall = <T>(key: string, read: () => Promise<T>) => Promise<T>

/** Read each time and keep nothing: a read nothing repeats. */
export let afresh: Recall = (_, read) => read()

/** Where answers are kept: a Durable Object's storage, or anything with its
 * two calls. */
export type Shelf = {
  get: <T>(key: string) => Promise<T | undefined> | undefined
  put: (key: string, value: unknown) => unknown
}

/**
 * With a `load`, read each key once for it and keep the answer on `shelf`.
 * Without one, answer what was kept, reading only what nobody has read yet.
 *
 * ```ts
 * import { recallFrom } from '@yaks/api/recall'
 * import { equal } from '@yaks/testing'
 *
 * let kept = new Map<string, unknown>()
 * let shelf = {
 *   get: <T>(key: string) => Promise.resolve(kept.get(key) as T | undefined),
 *   put: (key: string, value: unknown) => void kept.set(key, value),
 * }
 * let reads = 0
 * let read = () => Promise.resolve(++reads)
 * let load = new Map()
 * equal(await recallFrom(shelf, load)('dns', read), 1)
 * equal(await recallFrom(shelf, load)('dns', read), 1)
 * equal(await recallFrom(shelf)('dns', read), 1)
 * equal(await recallFrom(shelf)('mail', read), 2)
 * equal(await recallFrom(shelf, new Map())('dns', read), 3)
 * ```
 */
export let recallFrom =
  (shelf: Shelf, load?: Load): Recall =>
  <T>(key: string, read: () => Promise<T>) => {
    let under = load?.get(key) as Promise<T> | undefined
    if (under) return under
    let work = (async () => {
      let had = load ? undefined : await shelf.get<{ v: T }>(key)
      if (had) return had.v
      let v = await read()
      await shelf.put(key, { v })
      return v
    })()
    load?.set(key, work)
    work.catch(() => load?.delete(key))
    return work
  }
