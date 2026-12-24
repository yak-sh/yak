// The server source of a release directory as a runner on this machine loads
// it (@yaks/native/app-runner): the wrapper that gives it its doors
// (./app-worker-shim.ts) and everything it imports, built into one module.
import type { Loaded } from '@yaks/blob'
import type { Catalog } from '@yaks/esbuild'
import type { LocalApp } from '@yaks/native/app-runner'
import {
  type Config,
  configured,
  requests,
  sourceOf,
  WRAPPER,
} from '@yaks/platform/app-worker-config'
import { shim } from './app-worker-shim.ts'

type Read = (path: string) => Promise<Loaded | null>

/** What a release's config asks for that only yaks.app lends. */
/// unlent({ vars: { A: '1' } }) -> []
/// unlent({ ai: { binding: 'AI' }, d1_databases: [{ binding: 'DB' }] }) -> ['DB', 'AI']
export let unlent = (config: Config): string[] => [
  ...requests(config).map((r) => r.name),
  ...(config.durable_objects?.bindings ?? []).map((b) => b.name),
  ...(config.vpc_services ?? []).map((b) => b.binding),
  ...config.ai ? [config.ai.binding] : [],
]

/** One module of the release's worker, or null where it has none. Throws,
 * naming what to change, for a release this machine cannot run. */
export let built = async (
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>,
  paths: string[],
  catalog: () => Promise<Catalog>,
): Promise<LocalApp | null> => {
  let { config, refused } = await configured(read)
  let main = sourceOf(config, (path) => paths.includes(path))
  if (!paths.includes(main)) return null
  if (refused.length) throw new Error(refused.join('\n'))
  let missing = unlent(config)
  if (missing.length) {
    throw new Error(
      `${main} asks for ${missing.join(', ')}, which yak release serve ` +
        `does not provide`,
    )
  }
  let { plan } = await import('@yaks/esbuild')
  let { compile } = await import('@yaks/esbuild/compile')
  let { strip } = await import('@yaks/esbuild/strip')
  let entry = new TextEncoder().encode(shim(main))
  let planned = await plan({
    paths: [...paths, WRAPPER],
    read: (path) => path == WRAPPER ? Promise.resolve(entry) : read(path),
    main: WRAPPER,
    entryOnly: true,
    flags: config.compatibility_flags,
    strip,
  })
  let { ask } = planned!
  let carried = ask.worker!.carry
  if (carried.length) {
    throw new Error(
      `${main} imports ${carried.join(', ')}, which yak release serve ` +
        `cannot load in a worker`,
    )
  }
  let { worker, errors } = await compile(ask, await catalog())
  if (!worker || errors.length) throw new Error(errors.join('\n'))
  return { source: worker.code, bindings: config.vars }
}

/** The release's worker as its files stand, built again only once a file the
 * last build read has changed. */
export let workerIn = (
  file: Read,
  paths: () => Promise<string[]>,
  catalog: () => Promise<Catalog>,
): () => Promise<LocalApp | null> => {
  let last: { seen: Map<string, string | null>; app: LocalApp | null } | null =
    null
  let versionOf = async (path: string) =>
    (await file(`/${path}`))?.version ?? null
  let current = async (seen: Map<string, string | null>) => {
    for (let [path, version] of seen) {
      if (await versionOf(path) != version) return false
    }
    return true
  }
  return async () => {
    // A release without a worker may gain one no read of its last build
    // would notice.
    if (last?.app && await current(last.seen)) return last.app
    let seen = new Map<string, string | null>()
    let app = await built(
      async (path) => {
        let found = await file(`/${path}`)
        seen.set(path, found?.version ?? null)
        return found && new Uint8Array(found.bytes)
      },
      await paths(),
      catalog,
    )
    last = { seen, app }
    return app
  }
}
