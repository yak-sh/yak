// The graph plugins this package contributes: the module a server imports at
// `@yaks/model/graph`. It adds the vocabulary, and a provider's or a model's
// name accepted wherever its eid is.

import { after } from '@yaks/fp'
import { type Bundle, type Comp, dead, hook, type Plugin } from '@yaks/graph'
import { models } from './mod.ts'

/** The `provider`, `model` and `tool` entities a graph stores about serving. */
export let plugins = (): Plugin[] => [models()]

/** Install a configured provider when a request first names its catalogue
 * ID in a store that predates the offering. The provider and its reference
 * arrive together, so the model request can be admitted atomically. */
export let installedProviders = (catalogue: () => Bundle[]): Plugin => ({
  name: '@yaks/model/providers',
  namespace: null,
  admission: (bundles) => bundles.every((b) => !('using' in b)),
  hooks: {
    prepare: hook(['using'], (bundles, tx) => {
      let wanted = new Set(bundles.map((b) => (b.using as Comp)?.provider))
      wanted.delete(undefined)
      if (!wanted.size) return bundles
      let written = new Set(
        bundles.filter((b) => 'provider' in b || dead(b)).map((b) =>
          b.entity.eid
        ),
      )
      let rows = catalogue().filter((b) =>
        wanted.has(b.entity.eid) && !written.has(b.entity.eid)
      )
      if (!rows.length) return bundles
      return after(
        tx.get(rows.map((b) => b.entity.eid), ['provider', 'tombstone']),
        (held) => {
          let present = new Set(
            held.filter((b) => b.provider && !dead(b)).map((b) => b.entity.eid),
          )
          return [...bundles, ...rows.filter((b) => !present.has(b.entity.eid))]
        },
      )
    }),
  },
})
