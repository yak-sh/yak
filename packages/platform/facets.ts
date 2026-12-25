// Where an app store's own plugins keep their facets: each `yak/*` name a
// store config lists (./config.ts), and the package export each of its facets
// is. A host resolves those names through this one table and adds the facets only it can give (yaks.app's Cloudflare effects,
// workers/yak config.ts `domains`); a facet neither names is skipped.
import type { FacetName, Facets as HostFacets, Load } from '@yaks/host'

/** A `yak/*` plugin's facets, each the specifier of the module it is. */
export type Specifiers = Partial<Record<FacetName, string>>

export let facets: Record<string, Specifiers> = {
  'yak/models': {
    vocab: '@yaks/model/models-vocab',
    effects: '@yaks/session/model-effects',
    routes: '@yaks/model/model-routes',
  },
  'yak/files': { routes: '@yaks/serving/files-routes' },
  'yak/worker': { routes: '@yaks/serving/worker-routes' },
  // The names a directory still lists for these packages' own tools.
  // TODO: delete the four at the next directory listing.
  'yak/connections': {
    vocab: '@yaks/connections/listed-vocab',
    tools: '@yaks/connections/listed-tools',
  },
  'yak/memory': {
    vocab: '@yaks/memory/listed-vocab',
    tools: '@yaks/memory/listed-tools',
  },
  'yak/builders': {
    vocab: '@yaks/builders/listed-vocab',
    tools: '@yaks/builders/listed-tools',
  },
  'yak/mail': {
    vocab: '@yaks/mail/listed-vocab',
    tools: '@yaks/mail/listed-tools',
  },
  // `wake_set`, the Operator's older name for @yaks/wake's `wake_new`.
  'yak/wake': {
    vocab: '@yaks/wake/listed-vocab',
    tools: '@yaks/wake/listed-tools',
  },
}

/** `facets` with a host's own beside them, plugin by plugin. */
/// beside({ 'yak/x': { effects: './x.ts' } })['yak/x'] -> { effects: './x.ts' }
/// beside({ 'yak/models': { graph: './a.ts' } })['yak/models'].graph -> './a.ts'
/// beside({ 'yak/models': { graph: './a.ts' } })['yak/models'].vocab -> '@yaks/model/models-vocab'
export let beside = <O extends Record<string, Record<string, string>>>(
  own: O,
): Record<string, Record<string, string>> =>
  Object.fromEntries(
    [...new Set([...Object.keys(facets), ...Object.keys(own)])].map((
      name,
    ) => [name, { ...facets[name], ...own[name] } as Record<string, string>]),
  )

/** A host's `load`, each `yak/*` facet resolved through {@link facets} to the
 * package export it is, and one the table does not name absent;
 * every other plugin's resolved by `load` itself. A table entry is a package
 * subpath, so `load` is asked for it as it is asked for any plugin's. */
export let resolved = (load: Load): Load => {
  let homed = (plugin: string, name: FacetName): [string, FacetName] | null => {
    if (!plugin.startsWith('yak/')) return [plugin, name]
    let spec = facets[plugin]?.[name]
    if (!spec) return null
    let cut = spec.indexOf('/', spec.indexOf('/') + 1)
    return [spec.slice(0, cut), spec.slice(cut + 1) as FacetName]
  }
  return Object.assign(
    <F extends FacetName>(plugin: string, name: F) => {
      let to = homed(plugin, name)
      return to
        ? load(...to) as Promise<HostFacets[F] | null>
        : Promise.resolve(null)
    },
    {
      together: load.together &&
        ((requests: readonly (readonly [string, FacetName])[]) =>
          load.together!(requests.flatMap(([p, n]) => {
            let to = homed(p, n)
            return to ? [to] : []
          }))),
    },
  )
}
