import { posix } from 'node:path'
import { internal } from '../packages/testing/resolves.ts'

/** Test runtime and fixtures travel with the bench; product modules stay at
 * the revision being measured. These paths also identify the driver cache. */
export let SUPPORT = [
  'packages/testing/',
  'packages/d1/testing.ts',
  'packages/durable-object/testing.ts',
  'packages/harness/testing.ts',
  'packages/sqlite/testing.ts',
  'packages/sqlite/fixtures/',
  'packages/tui/testing.ts',
  'workers/yak/endpoints.ts',
  'workers/yak/mcp-probe.ts',
  'workers/yak/probe.ts',
  'workers/yak/testing.ts',
]

export let support = (file: string) =>
  SUPPORT.some((path) =>
    path.endsWith('/') ? file.startsWith(path) : file == path
  )

type Config = {
  imports?: Record<string, string>
  scopes?: Record<string, Record<string, string>>
  workspace?: string[]
  [key: string]: unknown
}

export let configured = (
  product: Config,
  driver: Config,
  modules: Record<string, string> = {},
  carried: Record<string, string> = {},
  scopes: Record<string, Record<string, string>> = {},
): Config => ({
  ...product,
  ...Object.keys(scopes).length
    ? { scopes: { ...product.scopes, ...scopes } }
    : {},
  imports: {
    ...driver.imports,
    ...Object.fromEntries(
      Object.entries(modules).map(([name, file]) => [name, './' + file]),
    ),
    ...product.imports,
    ...carried,
  },
  workspace: [...new Set([...product.workspace ?? [], './packages/benchmark'])],
})

/** Where a revision keeps the driver's copies of the modules it lacks. */
export let CARRIED = '.carried'

/** The specifiers a module's source imports or re-exports when it runs: a
 * type-only statement is erased, so it asks nothing of the revision.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { imported } from './driver.ts'
 *
 * equal(imported("import type { A } from './a.ts'\\nimport b from './b.ts'"), [
 *   './b.ts',
 * ])
 * ```
 */
export let imported = (source: string): string[] =>
  [
    ...source.replace(/^(?:import|export) type\b[^'"]*['"][^'"]*['"]/gm, '')
      .matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g),
  ].map((match) => match[1])

export type Manifest = {
  name?: string
  exports?: string | Record<string, string>
  imports?: Record<string, string | Record<string, string>>
}

/** What each package's own `#` names are: files by name, by the package's
 * directory. */
export type Scopes = Record<string, Record<string, string>>

/** The file each `#` name of the package at `dir` is, where `exports` says
 * what file another package's target is. */
export let scoped = (
  dir: string,
  manifest: Manifest,
  exports: Record<string, string>,
): Scopes => {
  let names = Object.entries(internal(manifest.imports)).flatMap(
    ([name, target]) => {
      let file = target.startsWith('.')
        ? posix.join(dir, target)
        : exports[target]
      return file ? [[name, file]] : []
    },
  )
  return names.length ? { [dir]: Object.fromEntries(names) } : {}
}

/** The file each export of the package at `dir` names, by its specifier:
 * `@yaks/file/io` → `packages/file/io.ts`. */
export let exported = (
  dir: string,
  manifest: Manifest,
): Record<string, string> => {
  let { name, exports } = manifest
  if (!name || !exports) return {}
  let entries = typeof exports == 'string' ? { '.': exports } : exports
  return Object.fromEntries(
    Object.entries(entries).map(([path, file]) => [
      name + path.slice(1),
      posix.join(dir, file),
    ]),
  )
}

/** The driver's modules that can travel to an older revision: each @yaks
 * module `sources` import whose files reach no other @yaks package, with
 * those files. Such a module is a boundary over the runtime, not product, so
 * a revision that lacks it runs the driver's copy and measures only its own
 * product. A `#` name is the file its package's `scopes` give it, whichever
 * package holds that: `#platform` is the runtime's side of the boundary, and
 * travels with it. `read` answers undefined for a file the driver lacks. */
export let boundaries = (
  sources: string[],
  exports: Record<string, string>,
  read: (file: string) => string | undefined,
  scopes: Scopes = {},
): Record<string, string[]> => {
  let reach = (file: string): string[] | undefined => {
    let files = [file]
    for (let at of files) {
      let source = read(at)
      if (source == undefined) return
      for (let specifier of imported(source)) {
        if (specifier.startsWith('@yaks/')) return
        let own = specifier.startsWith('#')
        if (!own && !specifier.startsWith('.')) continue
        let next = own
          ? Object.entries(scopes).find(([dir]) => at.startsWith(dir + '/'))
            ?.[1][specifier]
          : posix.join(posix.dirname(at), specifier)
        if (!next) return
        if (!files.includes(next)) files.push(next)
      }
    }
    return files
  }
  let specifiers = new Set(
    sources.flatMap(imported).filter((specifier) =>
      specifier.startsWith('@yaks/') && exports[specifier]
    ),
  )
  return Object.fromEntries(
    [...specifiers].flatMap((specifier) => {
      let files = reach(exports[specifier])
      return files ? [[specifier, files]] : []
    }).sort(),
  )
}

/** A manifest without the packages it asks for. A revision that predates npm
 * manifests resolves by its import map alone, and the driver's manifests would
 * have it fetch releases nobody published. */
export let unasked = (manifest: Record<string, unknown>) => {
  let { dependencies: _, devDependencies: __, ...rest } = manifest
  return rest
}

/** The import map entries pointing each boundary a revision does not export
 * at the driver's copy under CARRIED. */
export let carry = (
  boundaries: Record<string, string[]>,
  exports: Set<string>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(boundaries)
      .filter(([specifier]) => !exports.has(specifier))
      .map(([specifier, [file]]) => [specifier, `./${CARRIED}/${file}`]),
  )

/** The import map scopes that give the driver's copies under CARRIED their
 * packages' `#` names, each at the copy beside them. */
export let carriedScopes = (scopes: Scopes, files: string[]): Scopes =>
  Object.fromEntries(
    Object.entries(scopes)
      .filter(([dir]) => files.some((file) => file.startsWith(dir + '/')))
      .map(([dir, names]) => [
        `./${CARRIED}/${dir}/`,
        Object.fromEntries(
          Object.entries(names)
            .filter(([, file]) => files.includes(file))
            .map(([name, file]) => [name, `./${CARRIED}/${file}`]),
        ),
      ]),
  )
