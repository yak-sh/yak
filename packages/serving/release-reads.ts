import type { Objects } from '@yaks/blob'
import type { Kept } from '@yaks/fp'
import { type Serving, serving } from '@yaks/platform/file-rules'

type Share = <K, T>(
  kept: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
  limit?: number,
) => Promise<T>
type Read = <T>(
  kept: Map<string, T>,
  prefix: string,
  read: () => Promise<T>,
  key?: string,
) => Promise<T>
/** What an isolate reads of a release once, and keeps. */
export type Reads = {
  configOf(blobs: Pick<Objects, 'read'>, prefix: string): Promise<Serving>
  ofRelease: Read
}

export let releaseReads = (sharing: Share): Reads => {
  // A release never gains or changes a file after its source is selected, so an
  // isolate keeps what it read of one, for the last few hundred releases it
  // served; anything else (a draft's state) is read each time. `kept` is the
  // caller's own map of what it read, by the release's prefix.
  let RELEASED = /\/\.releases\/[^/]+\/[^/]+$/
  let KEPT = 512
  let ofRelease = <T>(
    kept: Map<string, T>,
    prefix: string,
    read: () => Promise<T>,
    key = prefix,
  ): Promise<T> =>
    RELEASED.test(prefix) ? sharing(kept, key, read, KEPT) : read()

  // What serving reads of an app's wrangler config: its server source (`main`,
  // never served) and the folder its addresses serve (`assets.directory`). Both
  // files are asked for at once; an app carries at most one, so the miss is
  // unavoidable and paying for it twice over is not.
  let configs = new Map<string, Serving>()
  let configOf = (
    blobs: Pick<Objects, 'read'>,
    prefix: string,
  ): Promise<Serving> =>
    ofRelease(configs, prefix, () =>
      Promise.all([
        blobs.read(`${prefix}/wrangler.jsonc`),
        blobs.read(`${prefix}/wrangler.json`),
      ]).then(([jsonc, json]) => {
        let bytes = jsonc ?? json
        return bytes ? serving(new TextDecoder().decode(bytes)) : {}
      }))

  return { configOf, ofRelease }
}
