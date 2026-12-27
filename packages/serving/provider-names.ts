// The providers a config names, by the names each serves under, and the
// provider rows an app's store stands up for them (`planting`). Naming one
// makes a model that calls nothing, so nothing here reads a connection or
// lends a transport: that is ./app-providers.ts, which loads where a call first
// asks.
import {
  type Config,
  given,
  holding,
  type Options,
  type Plug,
  revealed,
  used,
} from '@yaks/host/config'
import { type ConfiguredProvider, providerNames } from '@yaks/model/providers'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { after } from '@yaks/fp'
import type { ProviderFacet } from '@yaks/model'

/** A provider a config names, with the plugin entry that names it. */
export type Plugged = ConfiguredProvider & { plug: Plug }

/** One with the names it serves under, and whether its options offer it. */
export type Named = Plugged & { names: string[]; offered: boolean }

/** The store provider rows are stood up in. */
export type PlantingAt = { meta: boolean; app: string | null; env: object }

/** What a host's configs name, read over its bundled facets. */
export type ProviderNames = {
  /** The setting `name` in `env`, where the Worker holds one. */
  setting: (env: object, name: string) => string | undefined
  /** The provider facets in the Worker's bundle, with their options resolved
   * against the current bindings. Resolving options doesn't snapshot secrets. */
  configured: (env: object, config: Config) => Plugged[]
  /** Each plugin `config` names, with its options read from `env` and the
   * provider names it serves. */
  plugged: (env: object, config: Config) => Named[]
  /** The provider names `config`'s plugins serve, in its order: the first is
   * the one a model no row names a provider for is asked of. */
  names: (env: object, config: Config) => string[]
  /** Whether a provider's own options allow it to appear in choices. */
  advertised: (env: object, config: Config, name: string) => boolean
  providerRows: (env: object) => Bundle[]
  planting: (
    read: Graph['read'],
    at: PlantingAt,
  ) => Bundle[] | Promise<Bundle[]>
}

/** Read the providers of a host that bundles `facets`, its apps' stores
 * offered those `serving` names. */
export let providerNamesOf = (
  { facets, serving }: {
    facets: Record<string, ProviderFacet>
    serving: Config
  },
): ProviderNames => {
  let setting = (env: object, name: string): string | undefined => {
    let value = (env as Record<string, unknown>)[name]
    return typeof value == 'string' && value ? value : undefined
  }

  let configured = (env: object, config: Config): Plugged[] =>
    (config.plugins ?? []).map((plug) => {
      let plugin = used(plug)
      return {
        plugin,
        plug,
        options: revealed(given(plug), holding(env)) as Options,
        facet: facets[plugin],
      }
    })

  let plugged = (env: object, config: Config) =>
    configured(env, config).map((provider) => ({
      ...provider,
      names: providerNames(provider),
      offered: provider.facet?.available?.(provider.options) ?? true,
    }))

  let names = (env: object, config: Config): string[] =>
    plugged(env, config).flatMap((p) => p.names)

  let advertised = (env: object, config: Config, name: string): boolean =>
    plugged(env, config).find((p) => p.names.includes(name))?.offered ?? true

  let catalogue = (env: object) =>
    plugged(env, serving).flatMap(({ names, offered, facet }) =>
      names.map((name) => ({
        conditional: !!facet?.available,
        row: {
          entity: { eid: identityEid('provider', [name]) },
          provider: { name, transport: 'http', offered },
        },
      }))
    )

  let providerRows = (env: object): Bundle[] =>
    catalogue(env).map(({ row }) => row)

  // Only providers are installed. Model rows stay as history and are never retired
  // because a newer release or a code list stopped naming them. A store that
  // reads synchronously is answered synchronously, so a seed applied while a
  // release is selected can stand them up first (graph.ts `#providing`).
  let planting = (
    read: Graph['read'],
    at: PlantingAt,
  ): Bundle[] | Promise<Bundle[]> => {
    if (at.meta || !at.app) return []
    return after(
      read('.provider&*'),
      (held) =>
        catalogue(at.env).flatMap(({ conditional, row }): Bundle[] => {
          let { name, offered } = row.provider
          let existing = held.find((b) => (b.provider as Comp).name == name)
          if (!existing) return [row]
          // A cold seed can see the provider before its platform key has loaded.
          return conditional && offered && !(existing.provider as Comp).offered
            ? [{ entity: existing.entity, provider: { offered } }]
            : []
        }),
    )
  }

  return {
    setting,
    configured,
    plugged,
    names,
    advertised,
    providerRows,
    planting,
  }
}
