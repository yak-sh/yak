// A nightly backup's private progress, in a bucket of its own: never the
// buckets it copies, and never needed to restore. Give the bucket a lifecycle
// rule that deletes what is older than the destination's lock, after which
// nothing here can be reused.
import type { Objects } from '@yaks/blob'
import type { Night, Saved } from './nightly.ts'
import { decode, encode } from './objects.ts'
import type { Checkpoints } from './paged-types.ts'
import type { Payload, Reuse } from './types.ts'

type Store = Pick<Objects, 'load' | 'put' | 'swap'>

let json = (at: Store, prefix: string): Checkpoints => ({
  get: async <T>(name: string) => {
    let held = await at.load(prefix + name)
    return held ? decode<T>(held.bytes) : undefined
  },
  put: (name, value) => at.put(prefix + name, encode(value)),
})

// Each write has a name of its own and is read back: a swap whose answer was
// lost is refused when it is sent again, though it landed.
let saving = <T>(at: Store, key: string): Saved<T> => {
  type Held = { by: string; value: T }
  let read = async () => {
    let held = await at.load(key)
    return held && { tag: held.version, ...decode<Held>(held.bytes) }
  }
  return {
    read: async () => (await read()) ?? undefined,
    write: async (value, tag) => {
      let by = crypto.randomUUID()
      await at.swap(
        key,
        new Uint8Array(encode({ by, value } satisfies Held)),
        tag ?? null,
      )
      let now = await read()
      return now?.by == by ? now.tag : undefined
    },
  }
}

/** What `step` (./nightly.ts) keeps, under `prefix` in a private bucket. */
export let stateIn = (at: Store, prefix = ''): {
  saved: Saved<Night>
  work(night: string, source: string): Checkpoints
  reuse: Reuse
} => {
  let parts = json(at, `${prefix}parts/`)
  return {
    saved: saving<Night>(at, `${prefix}night`),
    work: (night, source) =>
      json(at, `${prefix}work/${night}/${encodeURIComponent(source)}/`),
    reuse: { get: (key) => parts.get<Payload>(key), put: parts.put },
  }
}
