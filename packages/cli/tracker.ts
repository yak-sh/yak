// A local tracker's configured checkout becomes capabilities lent to its
// portable effects and tools; neither needs to know the filesystem or Git.
// Where it names the bucket Worker deploys keep their source maps in
// (`maps`), bug_show reads yaks.app's frames through them, with Wrangler's
// own sign-in, and keeps each version's in the machine's cache.
//
// Every command composes a host and few read a frame, so the readers load
// when one is first asked for.
import type { sourceFrames, SourceOptions } from '@yaks/code/source'
import type { commitsOf } from '@yaks/git/source'
import type { Options } from '@yaks/host/config'
import { enrichFrames } from '@yaks/tracker/frames'
import type { Bundles } from '@yaks/tracker/bundled'
import { once } from '@yaks/fp'
import * as system from '@yaks/process/system'

/** Where Worker deploys keep their source maps: an R2 bucket of a
 * Cloudflare account. */
export type MapsOptions = { account: string; bucket: string }

let cache = () =>
  `${
    system.env.get('XDG_CACHE_HOME') || `${system.env.get('HOME')}/.cache`
  }/yak/source-maps`

/** The maps reader on Cloudflare's account API, signed in as Wrangler is. */
export let keptBundles = (maps: MapsOptions, cwd: string): Bundles => {
  let read = once(async () => {
    let [{ keptMaps, shelf }, { credentials }, { WRANGLER }] = await Promise
      .all([
        import('@yaks/cloudflare/source-maps'),
        import('@yaks/cloudflare/deployed'),
        import('@yaks/cloudflare/wrangler'),
      ])
    return keptMaps(
      { CF_ACCOUNT: maps.account },
      maps.bucket,
      () => credentials(WRANGLER, cwd),
      { shelf: shelf(cache()) },
    )
  })
  return async (script, version) => (await read())(script, version)
}

let framesLater: typeof sourceFrames = (options) => {
  let read = once(async () =>
    (await import('@yaks/code/source')).sourceFrames(options)
  )
  return async (frames, commit) => (await read())(frames, commit)
}

let commitsLater: typeof commitsOf = async (...asked) =>
  (await import('@yaks/git/source')).commitsOf(...asked)

export let trackerOptions = (
  options: Options,
  sources: typeof sourceFrames = framesLater,
  commits: typeof commitsOf = commitsLater,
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
