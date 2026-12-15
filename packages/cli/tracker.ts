// A local tracker's configured checkout becomes capabilities lent to its
// portable effects and tools; neither needs to know the filesystem or Git.
// Where it names the bucket Worker deploys keep their source maps in
// (`maps`), bug_show reads yaks.app's frames through them, with Wrangler's
// own sign-in.
import { sourceFrames, type SourceOptions } from '@yaks/code/source'
import { commitsOf } from '@yaks/git/source'
import type { Options } from '@yaks/host/config'
import { enrichFrames } from '@yaks/tracker'
import type { Bundles } from '@yaks/tracker/bundled'
import { once } from '@yaks/fp'

/** Where Worker deploys keep their source maps: an R2 bucket of a
 * Cloudflare account. */
export type MapsOptions = { account: string; bucket: string }

/** The maps reader on Cloudflare's account API, signed in as Wrangler is. */
export let keptBundles = (maps: MapsOptions, cwd: string): Bundles => {
  let read = once(async () => {
    let [{ keptMaps }, { credentials }, { WRANGLER }] = await Promise.all([
      import('@yaks/cloudflare/source-maps'),
      import('@yaks/cloudflare/deployed'),
      import('@yaks/cloudflare/wrangler'),
    ])
    let headers = once(() => credentials(WRANGLER, cwd))
    return keptMaps({ CF_ACCOUNT: maps.account }, maps.bucket, headers)
  })
  return async (script, version) => (await read())(script, version)
}

export let trackerOptions = (
  options: Options,
  sources: typeof sourceFrames = sourceFrames,
  commits: typeof commitsOf = commitsOf,
  bundles: typeof keptBundles = keptBundles,
): Options => {
  let code = options.code as SourceOptions | undefined
  let maps = options.maps as MapsOptions | undefined
  let capabilities = {
    ...code?.url && options.enrich == null
      ? { enrich: enrichFrames(sources(code)) }
      : {},
    ...code && options.commits == null
      ? { commits: (sha: string) => commits(code.cwd, sha) }
      : {},
    ...maps && options.bundles == null
      ? { bundles: bundles(maps, code?.cwd ?? '.') }
      : {},
  }
  if (!Object.keys(capabilities).length) return options
  return Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(options),
    ...Object.getOwnPropertyDescriptors(capabilities),
  })
}
