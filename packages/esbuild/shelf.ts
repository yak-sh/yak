// The compiler's shelf: what one container fetched and built, kept outside it
// for the next. A container keeps its caches in memory (./npm.ts, ./shared.ts,
// ./analysis.ts) and loses them when it sleeps, so the first compile after a
// quiet spell fetched every package again and rebuilt every shared module.
// The shelf is a plain key-value door over HTTP that the host answers
// (yak-esbuild's `Shelf`). Nothing on it is trusted more than what is
// in memory: a package is checked against its SHA-256, and a build against
// every source it read, before it is used.
import { spans } from './timing.ts'

/** Bytes by key, kept beyond one container. A shelf out of reach is empty. */
export type Shelf = {
  take(key: string): Promise<Uint8Array<ArrayBuffer> | null>
  /** Kept in the background: a compile never waits on it. */
  put(key: string, bytes: Uint8Array<ArrayBuffer>): void
}

/** The compiler's two shelves: `packages`, registry releases, which never
 * change, kept across compiler releases; `builds`, what this compiler made,
 * which another compiler might make differently. */
export type Shelves = { packages: Shelf; builds: Shelf }

// How long a take may take before it counts as a miss, and how long a shelf
// that failed is left alone, in ms.
let WAIT = 5_000
let REST = 60_000

/** The shelf a host answers at `origin`: GET a key for its bytes, 404 when
 * there are none, PUT to keep them. */
export let shelf = (
  origin: string,
  get: typeof fetch = fetch,
  now = Date.now,
): Shelf => {
  let down = -Infinity
  let failed = () => void (down = now())
  return {
    take: async (key) => {
      if (now() - down < REST) return null
      try {
        let r = await get(`${origin}/${key}`, {
          signal: AbortSignal.timeout(WAIT),
        })
        if (r.ok) return new Uint8Array(await r.arrayBuffer())
        await r.body?.cancel()
        if (r.status != 404) failed()
      } catch {
        failed()
      }
      return null
    },
    // A put that fails is lost, and says nothing of whether takes work.
    put: (key, bytes) => {
      if (now() - down < REST) return
      get(`${origin}/${key}`, { method: 'PUT', body: bytes }).then(
        (r) => r.body?.cancel(),
        () => {},
      )
    },
  }
}

/** A shelf whose keys sit under `prefix`. */
export let under = (shelf: Shelf, prefix: string): Shelf => ({
  take: (key) => shelf.take(`${prefix}/${key}`),
  put: (key, bytes) => shelf.put(`${prefix}/${key}`, bytes),
})

/** Shelves whose takes report their wall time, overlapping takes once. */
export let timed = (
  shelves: Shelves,
  report?: (ms: number) => void,
): Shelves => {
  let span = spans(report)
  let watched = (shelf: Shelf): Shelf => ({
    take: (key) => span(() => shelf.take(key)),
    put: shelf.put,
  })
  return {
    packages: watched(shelves.packages),
    builds: watched(shelves.builds),
  }
}

/** A JSON value taken from a shelf, or null. */
export let taken = async <T>(
  shelf: Shelf | undefined,
  key: string,
): Promise<T | null> => {
  let bytes = await shelf?.take(key)
  if (!bytes) return null
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } catch {
    return null
  }
}

/** Put a JSON value on a shelf. */
export let shelve = (shelf: Shelf | undefined, key: string, value: unknown) =>
  shelf?.put(key, new TextEncoder().encode(JSON.stringify(value)))

/** A shelf in memory, for tests and local hosts. */
export let memory = (
  kept = new Map<string, Uint8Array<ArrayBuffer>>(),
): Shelf & { kept: Map<string, Uint8Array<ArrayBuffer>> } => ({
  kept,
  take: (key) => Promise.resolve(kept.get(key) ?? null),
  put: (key, bytes) => void kept.set(key, bytes),
})
