import type { Objects } from './object.ts'
import type { Blobs } from './store.ts'

/** The one key space pinned bytes live in: the sha alone, so two apps holding
 * the same file hold one object (D-34942). */
export let SHA = 'sha/'

/** Where bytes with this address are pinned, for the whole bucket. */
/// addressed('ab12') -> 'sha/ab12'
export let addressed = (sha: string) => SHA + sha

/** A bucket's pinned bytes by their sha. The address is the content, so bytes
 * already there are the bytes being written: one head, and a put only where
 * there is nothing. */
export let pins = (blobs: Objects): Blobs => ({
  has: (sha) => blobs.has(addressed(sha)),
  get: async (sha) => await blobs.read(addressed(sha)) ?? undefined,
  open: (sha) => blobs.open(addressed(sha)),
  put: async (sha, bytes) => {
    if (!(await blobs.has(addressed(sha)))) {
      await blobs.put(addressed(sha), bytes)
    }
  },
})
