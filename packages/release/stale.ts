// Whether a release yaks.app serves is to be made again: the question
// @yaks/esbuild/compiler-toolkit answers, asked of a release in the bucket.
// Apart from ./compiler.ts so that serving a page loads no compiler.
import type { Released } from '@yaks/esbuild/built'
import * as toolkit from '@yaks/esbuild/compiler-toolkit'
import {
  r2RawObjects,
  type ReleaseEnv,
  releaseIndex,
  servedObjects,
} from '@yaks/platform/bucket'
import { atRelease } from '@yaks/platform/release-objects'

// The release at `source` as this host serves it.
let released = (env: ReleaseEnv, source: string): Released => ({
  index: async () =>
    env.RELEASE_VIEWS?.get(source)?.index ??
      await atRelease(r2RawObjects(env.BLOBS), source, {
        read: releaseIndex(env),
      }),
  read: (path) => servedObjects(env).read(`${source}/${path}`),
})

/** Whether the release at `source` is to be made again. */
export let stale = (
  env: toolkit.ToolkitEnv & ReleaseEnv,
  source: string,
): Promise<boolean> => toolkit.stale(env, released(env, source))
