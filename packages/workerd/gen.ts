/**
 * `@yaks/workerd/gen` — the modules a Worker imports its plugins from: the
 * entry's config and its plugins' `./worker` facets ({@link written}), and
 * the facets its stores load ({@link loader}, {@link words}). A Worker
 * resolves no module at run time: its bundler needs each import written out,
 * so a build step writes them from the config, and the config itself as data,
 * so the entry loads nothing the config was built from. The entry hands both
 * to `compose` (@yaks/workerd).
 *
 * ```ts
 * import { written } from '@yaks/workerd/gen'
 * import { assert } from '@std/assert'
 *
 * let text = written(
 *   { plugins: ['@yaks/workerd', 'shop'] },
 *   { shop: './shop-worker.ts' },
 * )
 * assert(text.includes(`import * as worker1 from "./shop-worker.ts"`))
 * ```
 *
 * @module
 */
import type { FacetName } from '@yaks/host'
import { type Config, facetsOf, includesFacet, used } from '@yaks/host/config'

/** The module of `config`'s plugins, exported as `config`, and their
 * `./worker` facets, exported as `facets` by plugin. What else the config
 * says (its `stacks`) is read by the code that serves it, so the entry
 * evaluates none of it. A plugin `local` names is imported from
 * that path, relative to the module; any other from its package's `./worker`
 * subpath. */
export let written = (
  config: Config,
  local: Record<string, string> = {},
): string => {
  let plugins = [...new Set((config.plugins ?? []).map(used))]
  return [
    '// Generated from the Worker config. Do not edit.',
    "import type { Config } from '@yaks/host/config'",
    "import type { WorkerFacet } from '@yaks/workerd'",
    ...plugins.map((p, i) =>
      `import * as worker${i} from ${JSON.stringify(local[p] ?? `${p}/worker`)}`
    ),
    "/** The Worker's config, as far as composing it reads: its plugins. */",
    `export let config: Config = ${
      JSON.stringify({ plugins: config.plugins })
    }`,
    "/** Each plugin's `./worker` facet, by plugin. */",
    'export let facets: Record<string, WorkerFacet> = {',
    ...plugins.map((p, i) => `${JSON.stringify(p)}: worker${i},`),
    '}',
    '',
  ].join('\n')
}

/** A package's `package.json`, as far as its exports. */
export type Manifest = {
  name?: string
  exports?: string | Record<string, string>
}

/** The facets a store imports: a graph and its effects. HTTP and long-running
 * services belong to their concrete hosts, so they never enter its table. */
export let STORE: FacetName[] = ['vocab', 'graph', 'effects', 'tools']

// Whether a package's exports name this facet.
let exporting = (exported: Manifest['exports'], facet: string) =>
  typeof exported == 'object' && Object.hasOwn(exported, `./${facet}`)

/** Each `<plugin>/<facet>` the `configs` take of `facets`, once: a facet its
 * package exports, and its plugin entry selects (`facets`, every one when
 * unsaid). A plugin with no manifest is refused. */
export let imports = (
  configs: Config[],
  manifests: Manifest[],
  facets: FacetName[] = STORE,
): string[] => {
  let packages = new Map(manifests.map((m) => [m.name, m.exports]))
  let entries = configs.flatMap((c) =>
    (c.plugins ?? []).map((entry) => [c, entry] as const)
  )
  return [...new Set(entries.map(([, entry]) => used(entry)))].sort().flatMap(
    (plugin) => {
      if (!packages.has(plugin)) throw new Error(`no manifest for ${plugin}`)
      return facets.filter((facet) =>
        entries.some(([config, entry]) =>
          used(entry) == plugin && includesFacet(config, plugin, facet) &&
          (facetsOf(entry) === undefined || facetsOf(entry)!.includes(facet))
        ) && exporting(packages.get(plugin), facet)
      ).map((facet) => `${plugin}/${facet}`)
    },
  )
}

/** The `facet` of each plugin `config` names, as `<plugin>/<facet>`; a plugin
 * exporting none is refused. */
export let named = (
  config: Config,
  manifests: Manifest[],
  facet: string,
): string[] =>
  [...new Set((config.plugins ?? []).map(used))].sort().map((plugin) => {
    if (!exporting(manifests.find((m) => m.name == plugin)?.exports, facet)) {
      throw new Error(`${plugin} exports no ./${facet}`)
    }
    return `${plugin}/${facet}`
  })

/** A table of facets imported with the Worker rather than on first use,
 * exported as `name` by plugin. */
export type Eager = {
  name: string
  /** each facet's type, and the type it names with the module it is from */
  type: string
  using: [name: string, from: string]
  /** each facet, as `<plugin>/<facet>` */
  specifiers: string[]
  /** what the table holds, said above it */
  says: string
}

// `<plugin>/<facet>`'s plugin.
let pluginOf = (specifier: string) =>
  specifier.slice(0, specifier.lastIndexOf('/'))

// The table of each `./vocab` among `specifiers`.
let wording = (specifiers: string[]): Eager => ({
  name: 'vocabFacets',
  type: 'VocabFacet',
  using: ['VocabFacet', '@yaks/host'],
  specifiers: specifiers.filter((s) => s.endsWith('/vocab')).sort(),
  says: "Each plugin's words, by plugin.",
})

// Where a specifier is imported from, quoted.
let from = (local: Record<string, string>) => (s: string) =>
  JSON.stringify(local[s] ?? s)

// A generated module: the types it names, its imports, then each table.
let generated = (
  tables: Eager[],
  local: Record<string, string>,
  types: Eager['using'][] = [],
  imported: string[] = [],
): string[] => {
  let named = new Map<string, Set<string>>()
  for (let [name, module] of [...types, ...tables.map((t) => t.using)]) {
    named.set(module, (named.get(module) ?? new Set()).add(name))
  }
  return [
    "// Generated from the configs and their packages' exports. Do not edit.",
    ...[...named].map(([m, names]) =>
      `import type { ${[...names].sort().join(', ')} } from ${
        JSON.stringify(m)
      }`
    ),
    ...imported,
    ...tables.flatMap((t, n) =>
      t.specifiers.map((s, i) =>
        `import * as eager${n}_${i} from ${from(local)(s)}`
      )
    ),
    ...tables.flatMap((t, n) => [
      `/** ${t.says} */`,
      `export let ${t.name}: Record<string, ${t.type}> = {`,
      ...t.specifiers.map((s, i) =>
        `${JSON.stringify(pluginOf(s))}: eager${n}_${i},`
      ),
      '}',
    ]),
  ]
}

/**
 * The module of the `./vocab` facets among `specifiers` alone, as
 * `vocabFacets`: what code that only asks which words exist imports, so it
 * loads no other facet. {@link loader} takes its path, so both name the same
 * table.
 *
 * ```ts
 * import { words } from '@yaks/workerd/gen'
 * import { assert } from '@std/assert'
 *
 * let text = words(['shop/vocab', 'shop/effects'])
 * assert(text.includes(`import * as eager0_0 from "shop/vocab"`))
 * assert(!text.includes('shop/effects'))
 * ```
 */
export let words = (
  specifiers: string[],
  local: Record<string, string> = {},
): string => [...generated([wording(specifiers)], local), ''].join('\n')

/**
 * The module a store's facets load from (`Load`, @yaks/host): each
 * `./vocab` imported with the Worker, as `vocabFacets`, since a store reads
 * its words as it opens; each `eager` table the same way; every other facet
 * imported on its first use. A specifier `local` names is imported from that
 * path, relative to the module. Where `apart` is the path of the {@link words}
 * module, `vocabFacets` is that module's, exported again.
 *
 * ```ts
 * import { loader } from '@yaks/workerd/gen'
 * import { assert } from '@std/assert'
 *
 * let text = loader(['shop/vocab', 'shop/effects'])
 * assert(text.includes(`import * as eager0_0 from "shop/vocab"`))
 * assert(text.includes(`"shop/effects": () => import("shop/effects")`))
 * ```
 */
export let loader = (
  specifiers: string[],
  local: Record<string, string> = {},
  eager: Eager[] = [],
  apart?: string,
): string => {
  let other = specifiers.filter((s) => !s.endsWith('/vocab'))
  return [
    ...generated(
      apart ? eager : [wording(specifiers), ...eager],
      local,
      [['Facets', '@yaks/host'], ['Load', '@yaks/host']],
      apart
        ? [
          `import { vocabFacets } from ${JSON.stringify(apart)}`,
          'export { vocabFacets }',
        ]
        : [],
    ),
    'let facets: Record<string, () => Promise<unknown>> = {',
    ...other.map((s) =>
      `${JSON.stringify(s)}: () => import(${from(local)(s)}),`
    ),
    '}',
    "/** A plugin's facet, its words at once and anything else when first asked. */",
    'export let load: Load = async (plugin, facet) => {',
    "if (facet == 'vocab') return vocabFacets[plugin] ?? null",
    'let take = facets[`${plugin}/${facet}`]',
    'return take ? await take() as Facets[typeof facet] : null',
    '}',
    '',
  ].join('\n')
}
