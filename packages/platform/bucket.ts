// The platform's bucket, as the kernel reaches it: @yaks/blob's store keyed by
// name over the `BLOBS` binding, with every trip counted on the request's
// tally (hops.ts), which the request reports as `r2;dur=<n>`.
import {
  type Bucket,
  bucketObjects,
  type Objects,
  wholeObject,
} from '@yaks/blob'
import { assetBytes } from './asset-bytes.ts'
import { addressed } from './versions.ts'
import {
  background,
  failing,
  invocationKey,
  streaming,
} from '@yaks/workerd/defects'
import { sleep } from '@yaks/fp'
import { storedBytes } from '@yaks/workerd/cache'
import { apart, elapsed, hop, type Tally } from '@yaks/workerd/hops'
import { releaseFiles } from './release-objects.ts'
import type { Stored } from '@yaks/workerd/cache'
import type { Clock } from '@yaks/fp'
import type { ServingIndex } from './release-index.ts'

/**
 * The same store, with every verb counted as one round trip on the request's
 * tally: a deploy spends most of its time in the bucket, and how many times it
 * went there is what says whether a slow one is a slow bucket or one file too
 * many asked about one at a time.
 *
 * It wraps the contract rather than the bucket so the counting is the same
 * counting a test sees against an in-memory store (versions_test.ts): one
 * call is one trip either way, paging inside `uploaded` included, because a
 * caller pays for the call it made.
 *
 * `tally` is for a caller holding the map: a test counts what a deploy costs
 * with no request around it. The platform leaves it out and the request's own
 * is used.
 */
export let counted = (objects: Objects, tally?: Tally): Objects => {
  let trip = (verb: string) => hop(`r2.${verb}`, 1, tally)
  return {
    has: (key) => {
      trip('has')
      return elapsed('r2_wait', () => objects.has(key))
    },
    put: (key, bytes) => {
      trip('put')
      return elapsed('r2_put_wait', () => objects.put(key, bytes))
    },
    publish: objects.publish && ((key, bytes, check) => {
      trip('publish')
      return elapsed(
        'upload_publish_wait',
        () => objects.publish!(key, bytes, check),
      )
    }),
    swap: (key, bytes, version) => {
      trip('swap')
      return elapsed('r2_put_wait', () => objects.swap(key, bytes, version))
    },
    read: (key) => {
      trip('read')
      return elapsed('r2_wait', () => objects.read(key))
    },
    load: (key) => {
      trip('load')
      return elapsed('r2_wait', () => objects.load(key))
    },
    get: (key) => {
      trip('get')
      return elapsed('r2_wait', () => objects.get(key))
    },
    open: (key) => {
      trip('open')
      return elapsed('r2_wait', async () => {
        let opened = await objects.open(key)
        return opened && {
          ...opened,
          read: async (range) => streaming(await opened.read(range)),
        }
      })
    },
    // No keys is no call: the bucket is never asked.
    delete: (keys) => {
      if ([keys].flat().length) trip('delete')
      return elapsed('r2_wait', () => objects.delete(keys))
    },
    list: (prefix) => {
      trip('list')
      return elapsed('r2_wait', () => objects.list(prefix))
    },
    uploaded: (prefix, keep) => {
      trip('list')
      return elapsed('r2_wait', () => objects.uploaded(prefix, keep))
    },
  }
}

// One store per bucket for the isolate's life: the count is the request's
// (hops.ts), so nothing in it belongs to a caller, and what a reader keeps
// about immutable keys (release-files.ts `indexed`) is kept per store.
let raw = new WeakMap<Bucket, Objects>()

/** The bucket's physical keys, for staging and sweeping. */
export let r2RawObjects = (bucket: Bucket, pause = sleep): Objects => {
  let objects = raw.get(bucket) ??
    counted(bucketObjects(bucket, pause, discard, undefined, invocationKey))
  raw.set(bucket, objects)
  return objects
}

/** Release temporary upload data after the response, reporting cleanup failures. */
export let discard = (remove: () => Promise<void>): Promise<void> => {
  background(apart(() => remove().catch(failing('upload cleanup'))))
  return Promise.resolve()
}

/** The app's file keys, resolved through an immutable release index. */
export let r2Objects = (bucket: Bucket): Objects =>
  releaseFiles(r2RawObjects(bucket))

export let releasedBytes = (
  req: Request,
  env: ReleaseEnv,
  asset: Parameters<typeof assetBytes>[1],
  control: string,
): Promise<Response> =>
  assetBytes(req, asset, control, {
    whole: (sha) => {
      hop('r2.get')
      return elapsed('r2_asset_wait', async () => {
        let file = await wholeObject(env.BLOBS, addressed(sha))
        return file && { ...file, body: streaming(file.body) }
      })
    },
    open: (sha) => r2RawObjects(env.BLOBS).open(addressed(sha)),
  }, {
    cache: env.FILE_CACHE,
    hold: background,
    failed: failing('release asset cache'),
    clock: env.CLOCK,
    patience: 30,
  })

/** What reading a release's files takes of the host. */
export type ReleaseEnv = {
  BLOBS: Bucket
  FILE_CACHE?: () => Promise<Stored>
  CLOCK?: Clock
  RELEASE_VIEWS?: ReadonlyMap<string, ServingIndex>
}

/** Site and Files read the same immutable index across isolates in a colo. */
export let releaseIndex = (env: ReleaseEnv): Objects['read'] => {
  let raw = r2RawObjects(env.BLOBS)
  let cache = env.FILE_CACHE
  if (!cache) return raw.read
  return (key) =>
    storedBytes(
      cache,
      `https://files.invalid/release-index/${encodeURIComponent(key)}`,
      () => raw.read(key),
      {
        hold: background,
        failed: failing('release index cache'),
        clock: env.CLOCK,
        patience: 30,
      },
    )
}

/** App files with the serving door's index cache. */
export let servedObjects = (env: ReleaseEnv): Objects =>
  releaseFiles(
    r2RawObjects(env.BLOBS),
    releaseIndex(env),
    (source) => env.RELEASE_VIEWS?.get(source),
  )
