import { imported as observed, importing } from '@yaks/fp/imports'
import cli from './package.json' with { type: 'json' }
import type { Held, Tui, ViewFacet, Views } from './answer.ts'
import versions from './release.json' with { type: 'json' }
import exports from './exports.json' with { type: 'json' }

/** Whether importing `spec` failed only because its package does not export
 * that subpath: a module it does not have. Anything else that goes wrong
 * importing one — a syntax error, a missing dependency, a throw at module
 * scope — is that module failing, and is rethrown: a host that quietly runs
 * without its rules is worse than one that refuses to start. A package from
 * JSR is named with its version in Deno's refusal.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let refusal = (message: string) => new TypeError(message)
 * assertEquals(unexported(refusal("Unknown export './vocab' for '@yaks/mcp'.\n  Package exports:"), '@yaks/mcp/vocab'), true)
 * assertEquals(unexported(refusal("Unknown export './vocab' for '@yaks/mcp@0.2.12'.\n  Package exports:"), 'jsr:@yaks/mcp@0.2.12/vocab'), true)
 * assertEquals(unexported(refusal("Unknown export './vocab' for '@yaks/mcp@0.2.12'."), 'jsr:@yaks/doc@0.2.12/vocab'), false)
 * assertEquals(unexported(refusal('Module not found "file:///p/vocab.ts".'), 'file:///p/vocab.ts'), true)
 * assertEquals(unexported(new SyntaxError('Unexpected token'), '@yaks/mcp/vocab'), false)
 * ```
 */
export let unexported = (error: unknown, spec: string): boolean => {
  if (!(error instanceof TypeError)) return false
  // A failed batched import may be cached with an importer location. Only
  // its first line identifies the missing module; dependencies still differ.
  let first = error.message.split('\n', 1)[0]
  if (first == `Module not found "${spec}".`) return true
  let pkg = /^(?:jsr:)?(@[^/]+\/[^/@]+)(?:@[^/]+)?\/(.+)$/.exec(spec)
  let said = /^Unknown export '\.\/(.+)' for '(@[^/]+\/[^/@']+)(?:@[^']*)?'\.$/
    .exec(first)
  return !!pkg && !!said && said[1] == pkg[2] && said[2] == pkg[1]
}

/** Whether a plugin exports a subpath, asked of the resolver rather than by
 * importing it: what a process checks before it hands a role to a thread
 * that would only find the facet missing. A plugin named by a path answers
 * yes, since only importing it can tell. */
export let exported = (plugin: string, name: string): boolean => {
  let key = `${plugin}/${name}`
  try {
    let spec = import.meta.resolve(located(key))
    return spec.startsWith('file:') || (ships(key) ?? true)
  } catch {
    return false
  }
}

/** Whether the release this CLI came from says the package `key` names
 * exports its subpath, or undefined where it does not name the package: a
 * checkout, or a plugin named by path (./release.ts `shipped`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = { '@yaks/doc': ['.', './vocab'] }
 * assertEquals(ships('@yaks/doc/vocab', at), true)
 * assertEquals(ships('@yaks/doc/routes', at), false)
 * assertEquals(ships('@yaks/tools/vocab', at), undefined)
 * assertEquals(ships('./plugins/mail/vocab', at), undefined)
 * ```
 */
export let ships = (
  key: string,
  release: Readonly<Record<string, readonly string[]>> = exports,
): boolean | undefined => {
  let [scope, name, ...rest] = key.split('/')
  let said = Object.hasOwn(release, `${scope}/${name}`)
    ? release[`${scope}/${name}`]
    : undefined
  return said?.includes(rest.length ? `./${rest.join('/')}` : '.')
}

/** Where a bare `@yaks/…` name is imported from. Inside a workspace the
 * import map resolves it; a `yak` installed from JSR has no map entry for a
 * package it does not itself import (a plugin a config names, the views of a
 * component another plugin declared), so the name goes to JSR at the release
 * at the version this CLI's release pins it to (./release.ts `pinned`), which
 * keeps every plugin and view one coherent set. A checkout's import map names
 * every package it has, so there a name it cannot resolve throws the
 * resolver's own error, which says why, and never reaches for JSR, which
 * would refuse a release under a day old and the checkout's frozen lockfile
 * besides. `resolve` is `import.meta.resolve`, which throws for a name
 * nothing maps.
 *
 * ```ts
 * import { assertEquals, assertThrows } from '@std/assert'
 * let none = (): string => {
 *   throw new TypeError('not a dependency')
 * }
 * let at = { '@yaks/tools': '1.2.3' }
 * assertEquals(located('@yaks/tools/views', none, at, false), 'jsr:@yaks/tools@1.2.3/views')
 * assertEquals(located('@yaks/tools/views', (s) => s, at), '@yaks/tools/views')
 * assertEquals(located('./plugins/mail/vocab', none, at), './plugins/mail/vocab')
 * assertThrows(() => located('@yaks/tools/views', none, at, true), TypeError, 'not a dependency')
 * ```
 */
export let located = (
  spec: string,
  resolve: (spec: string) => string = import.meta.resolve,
  release: Readonly<Record<string, string>> = versions,
  checkout: boolean = !Object.keys(exports).length,
): string => {
  if (!spec.startsWith('@yaks/')) return spec
  try {
    resolve(spec)
    return spec
  } catch (error) {
    if (String(error).includes('ERR_PACKAGE_PATH_NOT_EXPORTED')) return spec
    if (checkout) throw error
    let [scope, name, ...rest] = spec.split('/')
    let version = release[`${scope}/${name}`] ?? cli.version
    return ['jsr:' + scope, `${name}@${version}`, ...rest].join('/')
  }
}

/** `import('<plugin>/<name>')`, or `null` where the package does not export
 * that subpath — a facet, or the `./views` a caller draws with. Each answer is
 * asked for once: a module is imported once a process whoever asks, and a
 * subpath a package does not export stays unexported, where finding that out
 * again costs an import that throws. */
export let subpath = <M>(plugin: string, name: string): Promise<M | null> => {
  let key = `${plugin}/${name}`
  observed(dependencies.get(key) ?? [])
  let known = imported.get(key) as Promise<M | null> | undefined
  if (known) return known
  let asked = optional<M>(key)
  imported.set(key, asked)
  asked.catch(() => imported.delete(key))
  return asked
}
/** Each plugin's `./views`, the ones a config names: warmed as one module
 * graph when a registry asks for several (@yaks/cli answer.ts `registry`). */
export let pluginViews: Views = Object.assign(
  (plugin: string) => subpath<ViewFacet>(plugin, 'views'),
  {
    warm: (plugins: string[]) =>
      subpaths(plugins.map((p) => [p, 'views'] as const)),
  },
)

/** Each plugin's `./tui`, what a held answer draws with first. */
export let pluginTui: Tui = (plugin) => subpath<{ views?: Held }>(plugin, 'tui')

/** Load selected subpaths and required modules as one module graph where
 * their exports are known: by the resolver for a file, by the release
 * (`ships`) for a package from JSR. Deno otherwise builds a separate
 * dependency graph per concurrent dynamic import, rediscovering shared
 * dependencies for each. Module answers follow the subpath answers; only
 * subpaths can be absent. A JSR package the release does not name still uses
 * the ordinary loader, which alone can say whether its optional export
 * exists. Nothing is written to disk. */
export let subpaths = async (
  requests: readonly (readonly [plugin: string, name: string])[],
  modules: readonly string[] = [],
): Promise<unknown[]> => {
  let pending: { key: string; spec: string; slot: string }[] = []
  for (let [plugin, name] of requests) {
    let key = `${plugin}/${name}`
    observed(dependencies.get(key) ?? [])
    if (imported.has(key) || pending.some((p) => p.key == key)) continue
    let spec: string | undefined
    try {
      spec = import.meta.resolve(key)
    } catch (error) {
      if (unexported(error, key)) {
        imported.set(key, Promise.resolve(null))
        continue
      }
    }
    if (spec?.startsWith('file:')) {
      if (!/\.[cm]?[jt]sx?$/.test(spec)) continue
    } else {
      // From JSR: mapped (spec) or not (located), as the release says.
      let said = ships(key)
      if (said === false) imported.set(key, Promise.resolve(null))
      if (!said) continue
      spec = import.meta.resolve(located(key))
    }
    dependencies.set(key, [spec])
    pending.push({ key, spec, slot: `m${pending.length}` })
  }
  let roots = modules.map((spec, index) => ({
    spec: import.meta.resolve(located(spec)),
    slot: `r${index}`,
  }))
  let required: Promise<unknown>[] = []
  if (pending.length || roots.length) {
    let source = [...pending, ...roots].map(({ spec, slot }) =>
      `export * as ${slot} from ${JSON.stringify(spec)};`
    ).join('\n')
    let loading: Promise<Record<string, unknown>> = importing(
      `data:application/javascript,${encodeURIComponent(source)}`,
      [...pending, ...roots].map(({ spec }) => spec),
    )
    for (let { key, slot } of pending) {
      // The batch cannot distinguish an absent file facet from a broken one.
      // Let the ordinary loader classify each on failure, preserving its
      // optional-export semantics and leaving unrelated modules usable.
      let asked = loading.then(
        (modules) => modules[slot],
        () => optional(key),
      )
      imported.set(key, asked)
      asked.catch(() => imported.delete(key))
    }
    required = roots.map(({ spec, slot }) =>
      loading.then(
        (modules) => modules[slot],
        () => importing(spec),
      )
    )
  }
  return await Promise.all(
    [...requests.map(([plugin, name]) => subpath(plugin, name)), ...required],
  )
}

let imported = new Map<string, Promise<unknown>>()
let dependencies = new Map<string, string[]>()
let optional = async <M>(key: string): Promise<M | null> => {
  let spec = located(key)
  let resolved = false
  try {
    // Missing-module errors name the resolved URL, including for a plugin
    // whose declaring package is an absolute path in a remote vocabulary.
    spec = import.meta.resolve(spec)
    resolved = true
    if (!spec.startsWith('file:') && ships(key) === false) return null
    dependencies.set(key, [spec])
    return await importing(spec)
  } catch (error) {
    if (!resolved && String(error).includes('ERR_PACKAGE_PATH_NOT_EXPORTED')) {
      return null
    }
    if (unexported(error, spec)) return null
    throw error
  }
}
