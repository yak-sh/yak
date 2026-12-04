// Bounded analysis results validated against every source read, including
// missing resolution targets. Source identity is deliberately not a cache key.
// A result kept on a shelf (./shelf.ts) outlives the container, and is
// validated the same way before it is used.
import { type Shelf, shelve, taken } from './shelf.ts'

type Entry<T> = { value: T; reads: string[]; fingerprint: string }

/** Where a lookup goes beyond memory, and who hears whether it hit and how
 * long finding out took, in ms. */
export type Lookup = {
  shelf?: Shelf
  looked?: (hit: boolean, ms: number) => void
}

export let analysisCache = <T>(
  limit: number,
  digest: (value: unknown) => Promise<string>,
) => {
  let entries = new Map<string, Entry<T> & { bytes: number }>()
  let bytes = 0
  let remember = (key: string, entry: Entry<T>) => {
    let size = JSON.stringify(entry.value).length * 2 +
      entry.reads.reduce((n, p) => n + p.length * 2, 0)
    if (size > limit) return
    bytes -= entries.get(key)?.bytes ?? 0
    entries.delete(key)
    while (bytes + size > limit) {
      let oldest = entries.keys().next().value!
      bytes -= entries.get(oldest)!.bytes
      entries.delete(oldest)
    }
    entries.set(key, { ...entry, bytes: size })
    bytes += size
  }
  let cache = async (
    key: string,
    read: (path: string) => string | null,
    work: (source: { read: typeof read }) => Promise<T>,
    { shelf, looked }: Lookup = {},
  ): Promise<T> => {
    let fingerprint = (paths: string[]) =>
      digest(paths.map((path) => [path, read(path)]))
    let valid = async (entry: Entry<T> | null | undefined) =>
      Array.isArray(entry?.reads) &&
      entry.fingerprint == await fingerprint(entry.reads)
    let began = performance.now()
    let held = entries.get(key)
    let found: Entry<T> | null = await valid(held) ? held! : null
    if (found) {
      entries.delete(key)
      entries.set(key, held!)
    } else if (!held) {
      // What memory held and its sources have since moved past, the shelf
      // holds too: only a key memory never held is looked for there.
      let kept = await taken<Entry<T>>(shelf, key)
      if (await valid(kept)) remember(key, found = kept!)
    }
    looked?.(!!found, performance.now() - began)
    if (found) return found.value
    let reads = new Set<string>()
    let value = await work({
      read: (path) => {
        reads.add(path)
        return read(path)
      },
    })
    // Failed work never replaces a successful entry.
    let paths = [...reads].sort()
    let entry = { value, reads: paths, fingerprint: await fingerprint(paths) }
    remember(key, entry)
    shelve(shelf, key, entry)
    return value
  }
  return Object.assign(cache, {
    /** Forget what memory holds, as a container that restarts does. */
    clear: () => {
      entries.clear()
      bytes = 0
    },
  })
}
