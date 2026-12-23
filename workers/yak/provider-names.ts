// The providers a config names, by the names each serves under, and the
// provider rows an app's store stands up for them (`planting`). Naming one
// makes a model that calls nothing, so nothing here reads a connection or
// lends a transport: that is providers.ts, which loads where a call first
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
import { serving } from './config.ts'
import { providerFacets } from './load.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { after } from '@yaks/fp'
import type { Stored } from './graph.ts'

/** The setting `name` in `env`, where the Worker holds one. */
export let setting = (env: object, name: string): string | undefined => {
  let value = (env as Record<string, unknown>)[name]
  return typeof value == 'string' && value ? value : undefined
}

type Plugged = ConfiguredProvider & { plug: Plug }

/** The provider facets in the Worker's bundle, with their options resolved
 * against the current bindings. Resolving options doesn't snapshot secrets. */
export let configured = (env: object, config: Config): Plugged[] =>
  (config.plugins ?? []).map((plug) => {
    let plugin = used(plug)
    return {
      plugin,
      plug,
      options: revealed(given(plug), holding(env)) as Options,
      facet: providerFacets[plugin],
    }
  })

/** Each plugin `config` names, with its options read from `env` and the
 * provider names it serves. */
export let plugged = (env: object, config: Config) =>
  configured(env, config).map((provider) => ({
    ...provider,
    names: providerNames(provider),
    offered: provider.facet?.available?.(provider.options) ?? true,
  }))

/** The provider names `config`'s plugins serve, in its order: the first is
 * the one a model no row names a provider for is asked of. */
export let names = (env: object, config: Config): string[] =>
  plugged(env, config).flatMap((p) => p.names)

/** Whether a provider's own options allow it to appear in choices. */
export let advertised = (env: object, config: Config, name: string): boolean =>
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

export let providerRows = (env: object): Bundle[] =>
  catalogue(env).map(({ row }) => row)

// Only providers are installed. Model rows stay as history and are never retired
// because a newer release or a code list stopped naming them. A store that
// reads synchronously is answered synchronously, so a seed applied while a
// release is selected can stand them up first (graph.ts `#providing`).
export let planting = (
  read: Stored['graph']['read'],
  at: Pick<Stored, 'meta' | 'app' | 'env'>,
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
