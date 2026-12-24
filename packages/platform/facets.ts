// Where an app store's own plugins keep their facets in this package: each
// `yak/*` name a store config lists (./config.ts), and the export of this
// package each of its facets is. A host resolves those names through this one
// table and adds the facets only it can give (yaks.app's Cloudflare effects,
// workers/yak config.ts `domains`); a facet neither names is skipped.
import type { FacetName, Facets as HostFacets, Load } from '@yaks/host'

/** A `yak/*` plugin's facets, each the specifier of the module it is. */
export type Specifiers = Partial<Record<FacetName, string>>

let at = (name: string): string => `@yaks/platform/${name}`

export let facets: Record<string, Specifiers> = {
  'yak/app': {
    vocab: at('app-vocab'),
    effects: at('app-effects'),
  },
  'yak/directory': {
    vocab: '@yaks/directory/directory-vocab',
    graph: '@yaks/directory/directory-graph',
  },
  'yak/domains': { vocab: '@yaks/domains/vocab' },
  'yak/signin': { graph: at('signin-graph') },
  'yak/authorship': { graph: at('authorship-graph') },
  'yak/trash': { vocab: at('trash-vocab'), graph: at('trash-graph') },
  'yak/meter': { vocab: at('meter-vocab'), graph: at('meter-graph') },
  'yak/refusals': { vocab: at('refusals-vocab') },
  'yak/pages': { vocab: '@yaks/directory/pages-vocab' },
  'yak/outreach': { vocab: at('outreach-vocab') },
  'yak/letters': { vocab: at('letters-vocab') },
  'yak/lenses': { graph: at('lenses-graph') },
  'yak/lower': { graph: at('lower-graph') },
  'yak/describe': { graph: at('describe-graph') },
  'yak/weigh': { graph: at('weigh-graph') },
  'yak/rouse': { graph: at('rouse-graph') },
  'yak/embed': { graph: at('embed-graph') },
  'yak/lexicon': { graph: at('lexicon-graph') },
  'yak/log': { graph: at('log-graph') },
  'yak/admit': { graph: at('admit-graph') },
  'yak/attribution': { vocab: at('attribution-vocab') },
  'yak/models': {
    vocab: at('models-vocab'),
    effects: at('model-effects'),
    routes: at('model-routes'),
  },
  'yak/wrap': { graph: '@yaks/directory/wrap-graph' },
  'yak/remake': { graph: '@yaks/directory/remake-graph' },
  'yak/toolkit': { graph: at('toolkit-graph') },
  'yak/kills': { graph: '@yaks/directory/kills-graph' },
  'yak/plan-trial': { graph: at('plan-trial-graph') },
  'yak/files': { routes: '@yaks/serving/files-routes' },
  'yak/worker': { routes: '@yaks/serving/worker-routes' },
  'yak/blob': { routes: at('blob-routes') },
  'yak/publishing': { graph: at('publishing-graph') },
  // A space's Operator, and its tools, are @yaks/operator's.
  'yak/operator': {
    vocab: '@yaks/operator/operator-vocab',
    graph: '@yaks/operator/operator-graph',
  },
  // The platform admin's tools are @yaks/admin's.
  'yak/admin': {
    vocab: '@yaks/admin/admin-vocab',
    tools: '@yaks/admin/admin-tools',
  },
  // An upload read as cited pages is @yaks/documents's.
  'yak/documents': {
    graph: '@yaks/documents/graph',
    effects: '@yaks/documents/effects',
  },
  'yak/library': {
    vocab: '@yaks/documents/library-vocab',
    tools: '@yaks/documents/library-tools',
  },
  // @yaks/connections' tools that work across a person's spaces.
  'yak/connections': {
    vocab: '@yaks/connections/space-vocab',
    tools: '@yaks/connections/space-tools',
  },
  'yak/app-roles': { vocab: at('app-role-vocab'), tools: at('app-role-tools') },
  // @yaks/member's tools that work across a person's spaces.
  'yak/member': {
    vocab: '@yaks/member/space-vocab',
    tools: '@yaks/member/space-tools',
  },
  // @yaks/mcp-client's tools that connect a person's servers in a space.
  'yak/mcp-servers': {
    vocab: '@yaks/mcp-client/space-vocab',
    tools: '@yaks/mcp-client/space-tools',
  },
  // The names a directory still lists for these packages' own tools.
  // TODO: delete the three at the next directory listing.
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
  'yak/credentials': {
    vocab: at('credential-vocab'),
    tools: at('credential-tools'),
  },
  'yak/app-tools': {
    vocab: '@yaks/connector/app-tools-vocab',
    tools: '@yaks/release/app-tools',
  },
  // Publishing an app for other spaces, and the gallery, are @yaks/gallery's.
  'yak/gallery': { vocab: '@yaks/gallery/vocab', tools: '@yaks/gallery/tools' },
  'yak/upload': {
    vocab: at('upload-tools-vocab'),
    tools: at('upload-tools'),
  },
  'yak/commands': {
    vocab: '@yaks/connector/command-tools-vocab',
    tools: '@yaks/connector/command-tools',
  },
  'yak/spaces': {
    vocab: '@yaks/directory/space-mutations-vocab',
    tools: '@yaks/directory/space-mutations-tools',
  },
  'yak/stats': {
    vocab: at('stats-tools-vocab'),
    tools: at('stats-tools'),
  },
  'yak/stores': {
    vocab: at('store-tools-vocab'),
    tools: at('store-tools'),
  },
  'yak/screens': {
    vocab: '@yaks/operator/screen-tools-vocab',
    tools: '@yaks/operator/screen-tools',
  },
  'yak/friends': {
    vocab: '@yaks/friends/friend-tools-vocab',
    tools: '@yaks/friends/friend-tools',
  },
  'yak/numbers': { vocab: at('number-tools-vocab'), tools: at('number-tools') },
  'yak/operator-tools': {
    vocab: '@yaks/operator/operator-tools-vocab',
    tools: '@yaks/operator/operator-tools',
  },
  'yak/gmail-mailbox': {
    vocab: at('gmail-mailbox-tool-vocab'),
    tools: at('gmail-mailbox-tool'),
  },
  'yak/browsers': {
    vocab: at('managed-browser-tools-vocab'),
    tools: at('managed-browser-tools'),
  },
  'yak/support': {
    vocab: '@yaks/connector/support-tools-vocab',
    tools: '@yaks/connector/support-tools',
  },
  'yak/client': { routes: at('client-routes') },
}

/** `facets` with a host's own beside them, plugin by plugin. */
/// beside({ 'yak/x': { effects: './x.ts' } })['yak/x'] -> { effects: './x.ts' }
/// beside({ 'yak/app': { effects: './a.ts' } })['yak/app'].effects -> './a.ts'
/// beside({ 'yak/app': { effects: './a.ts' } })['yak/app'].vocab -> '@yaks/platform/app-vocab'
export let beside = <O extends Record<string, Record<string, string>>>(
  own: O,
): Record<string, Record<string, string>> =>
  Object.fromEntries(
    [...new Set([...Object.keys(facets), ...Object.keys(own)])].map((
      name,
    ) => [name, { ...facets[name], ...own[name] } as Record<string, string>]),
  )

/** A host's `load`, each `yak/*` facet resolved through {@link facets} to the
 * export of this package it is, and one the table does not name absent;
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
