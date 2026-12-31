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
} from '@yaks/store/app-worker-config'
import { refuse } from '@yaks/tools/arguments'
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

/** The module at `main` and everything it imports, as one module's source.
 * Refuses, naming what to change, a source this machine cannot build. */
export let bundled = async (
  source: {
    paths: string[]
    read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>
    main: string
    flags?: string[]
  },
  catalog: () => Promise<Catalog>,
): Promise<string> => {
  let { plan, Unplanned } = await import('@yaks/esbuild')
  let { compile } = await import('@yaks/esbuild/compile')
  let { strip } = await import('@yaks/esbuild/strip')
  let planned = await plan({ ...source, entryOnly: true, strip }).catch((e) => {
    throw e instanceof Unplanned || e instanceof SyntaxError
      ? refuse('arguments', e.message)
      : e
  })
  let { ask } = planned!
  let carried = ask.worker!.carry
  if (carried.length) {
    throw refuse(
      'arguments',
      `${source.main} imports ${carried.join(', ')}, which cannot load in a ` +
        'worker on this machine',
    )
  }
  let { worker, errors } = await compile(ask, await catalog())
  if (!worker || errors.length) throw refuse('arguments', errors.join('\n'))
  return worker.code
}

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
  let entry = new TextEncoder().encode(shim(main))
  let source = await bundled({
    paths: [...paths, WRAPPER],
    read: (path) => path == WRAPPER ? Promise.resolve(entry) : read(path),
    main: WRAPPER,
    flags: config.compatibility_flags,
  }, catalog)
  return { source, bindings: config.vars }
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
