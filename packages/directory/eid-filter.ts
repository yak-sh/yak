// Which eids an app's store may hold (D-501), as the directory and the reach
// read it: the store keeps its filter (./eid-keeper.ts) and tells the
// directory its key (its `/eids` door), with bytes for small filters. A
// read across a reach asks the directory which filters the stores name as it
// begins (`namedFilters`), so an invalidated filter costs a read, never an eid.
import { type Clock, within } from '@yaks/fp'
import { mayHold, type Probe, probe } from '@yaks/reach/filter'
import { minted } from '@yaks/graph'
import { aliasEid, namedEid } from '@yaks/alias'
import { type Stored, storedBytes } from '@yaks/workerd/cache'
import type { Bucket } from '@yaks/blob/object'
import type { Door } from '@yaks/durable-object/door'
import { answered, KERNEL } from '@yaks/store/meta'
import { background, failing } from '@yaks/workerd/defects'
import { elapsed, hop } from '@yaks/workerd/hops'
import {
  EIDS_INLINE,
  filterKey,
  inlineBytes,
  matches,
  type Published,
  published,
} from './directory-eid-filter.ts'
export type { Published } from './directory-eid-filter.ts'

/** How long a write's answer waits for the directory to hear its store's eid
 * filter (eid-keeper `after`). Past it the answer goes, and the call goes on
 * behind it. */
export let EIDS_WAIT: number = 3_000

/** How long the directory has to take a store's eid filter (`tell`) before the
 * call is a failure. A directory still starting took one in 3.2 s and in 5 s
 * (bug 67ebe7f3). */
export let EIDS_LOST: number = 10_000

/** The directory, at its store's `door`, told which filter app `app`'s store `store` holds, or null
 * for none (its `/eids`). A store the app's row no longer names is not
 * the app's to speak for, and is told nothing. */
export let tell = async (
  door: Door,
  app: string,
  store: string,
  filter: Published | null,
): Promise<boolean> => {
  let call = door.consume(
    '/eids',
    async (res) => {
      if (!res.ok && res.status != 404) throw await answered(res)
      await res.body?.cancel()
      return filter?.inline == null || res.status == 404 ||
        res.headers.has(EIDS_INLINE)
    },
    {
      method: 'POST',
      body: JSON.stringify({
        eid: app,
        store,
        filter: filter?.filter ?? null,
        inline: filter?.inline,
      }),
    },
    KERNEL,
  )
  let told = await within(call, EIDS_LOST)
  if (told == null) {
    throw new DOMException(
      `The directory did not take the eid filter in ${EIDS_LOST} ms`,
      'TimeoutError',
    )
  }
  return told
}

/** The filter each of these apps' stores names now, by app: what the
 * directory holds as this is asked, so a read across a reach trusts what
 * the stores say as it begins, however long ago the reach itself was read.
 * An app whose store names none is absent. */
export let namedFilters = (
  door: Door,
  apps: string[],
): Promise<Map<string, Published>> =>
  apps.length
    ? door.consume(
      `/eids?apps=${apps.join(',')}&inline=1`,
      async (res) => {
        if (!res.ok) throw await answered(res)
        return new Map(
          Object.entries(await res.json() as Record<string, unknown>)
            .flatMap(([app, value]) => {
              let named = published(
                typeof value == 'string' ? { filter: value } : value,
              )
              return named ? [[app, named] as const] : []
            }),
        )
      },
      {},
      KERNEL,
    )
    : Promise.resolve(new Map<string, Published>())

/** A filter's bytes by its digest, or null where they cannot be read: from
 * the colo's cache of immutable bytes, which every isolate there shares
 * (`FILE_CACHE`), and from the bucket where it holds none. A cold
 * isolate reads a filter for every store in its caller's reach before it asks
 * any, and from the bucket that was a second or two. */
export let filterBytes = (
  env: {
    BLOBS?: Bucket
    FILE_CACHE?: () => Promise<Stored>
    CLOCK?: Clock
  },
): ((filter: string) => Promise<Uint8Array | null>) | undefined => {
  let bucket = env.BLOBS
  if (!bucket) return
  let kept = (filter: string) => {
    hop('r2.get')
    return elapsed('eid_filter_wait', async () => {
      let object = await bucket.get(filterKey(filter))
      return object && new Uint8Array(await object.arrayBuffer())
    }).catch(() => null)
  }
  let cache = env.FILE_CACHE
  if (!cache) return kept
  return (filter) =>
    storedBytes(
      cache,
      `https://files.invalid/${filterKey(filter)}`,
      () => kept(filter),
      {
        hold: background,
        failed: failing('eid filter cache'),
        clock: env.CLOCK,
        patience: 30,
      },
    ).catch(() => null)
}

// The filters this isolate has read, by digest: their bytes never change.
// Bytes, never the reading's promise, which settles only in the request that
// made it. The oldest go once they pass `READ` bytes: a store of a hundred
// thousand eids keeps a filter of a quarter megabyte.
let read = new Map<string, Uint8Array>()
let size = 0
let READ = 16 << 20

// The probes of the eids an id may be held under, by id, or null for an id no
// filter says: a read across a reach tests each id against every store's
// filter, and working out an id's eids (two SHA-256s) and whether it was
// minted once per store was seconds of compute for a read of a few thousand
// ids across a hundred stores, holding every request sent meanwhile (bug
// 9e9b3e3e). All of them go once there are `PROBED`.
let probed = new Map<string, Probe[] | null>()
let PROBED = 1 << 16

let probesOf = (id: string): Probe[] | null => {
  let kept = probed.get(id)
  if (kept !== undefined) return kept
  if (probed.size >= PROBED) probed.clear()
  let made = minted(id) ? [id, aliasEid(id), namedEid(id)].map(probe) : null
  probed.set(id, made)
  return made
}

/** Whether a store whose filter is `filter` may answer a read of an id;
 * undefined where it names none, or its bytes cannot be read, and the reach
 * must ask it. A store reads an id as its own addressing does
 * (@yaks/store/store-listing): a name, a handle or a number by what it
 * holds, which no filter says, so those are always asked; and a minted id as
 * itself, or by the key or the name a migration or a writer left at the eids
 * it derives (@yaks/alias `aliasEid`, `namedEid`), each an eid the filter
 * holds where the store does. */
export let holding = async (
  bytesOf: ((filter: string) => Promise<Uint8Array | null>) | undefined,
  named: Published | undefined,
): Promise<((eid: string) => boolean) | undefined> => {
  if (!named) return
  let { filter, inline } = named
  let f = read.get(filter)
  if (!f) {
    let got = inlineBytes(filter, inline)
    if (!got) {
      let bytes = await bytesOf?.(filter).catch(() => null)
      if (!bytes || !matches(filter, bytes)) return
      got = bytes
    }
    // Another read of it may have kept it while this one waited.
    if (!read.has(filter)) {
      read.set(filter, got)
      size += got.length
    }
    f = read.get(filter)!
    for (let [key, old] of read) {
      if (size <= READ || key == filter) break
      read.delete(key)
      size -= old.length
    }
  }
  let bytes = f
  return (id) => probesOf(id)?.some((p) => mayHold(bytes, p)) ?? true
}
