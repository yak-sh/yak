// Provider composition over resolved facets. Each host resolves its own plugin
// specifiers and options, then lends its transport, credentials and storage.
import type { Model } from './mod.ts'
import type { Lent, ProviderFacet } from './provider.ts'

export type ConfiguredProvider = {
  plugin: string
  facet?: ProviderFacet | null
  options: Record<string, unknown>
}

let idle: Lent = {
  fetch: () => Promise.reject(new Error('No transport in provider discovery')),
  key: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve(undefined),
  store: () => Promise.reject(new Error('No storage in provider discovery')),
  env: () => undefined,
}

/** Provider names, discovered without transport or storage. */
export let providerNames = (
  { facet, options }: Pick<ConfiguredProvider, 'facet' | 'options'>,
): string[] => Object.keys(facet?.providers?.(idle, options) ?? {})

/** Models served by resolved provider plugins. A provider name has one owner;
 * two plugins serving it are refused rather than selected by load order. */
export let providerModels = <P extends ConfiguredProvider>(
  providers: readonly P[],
  lend: (provider: P) => Lent,
): Record<string, Model> => {
  let models: Record<string, Model> = Object.create(null)
  let owners = new Map<string, string>()
  for (let configured of providers) {
    let { plugin, facet, options } = configured
    if (!facet?.providers) continue
    for (
      let [name, model] of Object.entries(
        facet.providers(lend(configured), options),
      )
    ) {
      let prior = owners.get(name)
      if (prior !== undefined) {
        throw new Error(`${prior} and ${plugin} both serve ${name}`)
      }
      owners.set(name, plugin)
      models[name] = model
    }
  }
  return models
}
