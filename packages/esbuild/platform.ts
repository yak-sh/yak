// @ts-types="@types/semver"
// Compiler-owned toolkit sources, seeded as npm-shaped packages. Only declared
// toolkit roots and their catalog dependency closure enter a build; their source
// digests describe what was compiled, never a version to ask the registry for.
import { gt, intersects, minVersion, Range, subset } from 'semver'
import { resolve } from 'resolve.exports'
import { packageOf, script } from './graph.ts'
import { dependencies, Unplanned } from './dependencies.ts'
import { moved } from './module-url.ts'
import { REACT } from './lock.ts'

/** A compiler's toolkit package: paths relative to its package root, including
 * package.json, normalized source imports, runtime dependencies and source SHA. */
export type Toolkit = {
  files: Record<string, string>
  dependencies: Record<string, string>
  /** Runtime text files, relative to the package root. */
  resources?: Record<string, string>
  renderer?: Renderer
  /** The stylesheets an export links into the page when it runs, by its
   * subpath (`./stock`), each a resource's path from the package root
   * (`./wear-linen.css`): what a page that reaches it links in its head, so
   * it paints once (package.json `yaksSheets`). */
  sheets?: Record<string, string[]>
  version: string
}

/** The import aliases a renderer supplies to apps that select it. */
export type Renderer = {
  dependency: string
  unless?: string
  aliases: Record<string, string>
}

/** Supplied by the compiler's wrapper, never by an app. */
export type Catalog = Record<string, Toolkit>

export type Seed = {
  assets: Record<string, string>
  files: Record<string, string>
  /** npm roots, including toolkit externals whose transitives the installer
   * would otherwise skip when it finds a preseeded toolkit package. */
  dependencies: Record<string, string>
  /** Toolkit package to the exact source digest used by this compiler. */
  platform: Record<string, string>
  /** What the app should know about how its asks were met. */
  notes: string[]
  aliases?: Readonly<Record<string, string>>
  jsxImportSource?: string
}

/** The text of the toolkit file `spec` names (`@yaks/ui/base.css`), as its
 * package's exports map it for a Worker, or undefined where `catalog` holds
 * no such package or file: what a module imports `with { type }` as a value.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let catalog = {
 *   '@yaks/ui': {
 *     files: {
 *       'package.json': '{"exports":{"./*.css":"./*.css"}}',
 *       'base.css': 'b{}',
 *     },
 *     dependencies: {},
 *     version: 'v',
 *   },
 * }
 * assertEquals(toolkitText(catalog, '@yaks/ui/base.css'), 'b{}')
 * assertEquals(toolkitText(catalog, '@yaks/ui/none.css'), undefined)
 * assertEquals(toolkitText(catalog, 'three/x.css'), undefined)
 * // With no exports map, a subpath is the file at that path.
 * let bare = { files: { 'x.css': 'x{}' }, dependencies: {}, version: 'v' }
 * assertEquals(toolkitText({ '@yaks/x': bare }, '@yaks/x/x.css'), 'x{}')
 * ```
 */
export let toolkitText = (
  catalog: Catalog,
  spec: string,
): string | undefined => {
  let name = packageOf(spec)
  let pkg = name ? catalog[name] : undefined
  if (!name || !pkg) return
  let subpath = spec.slice(name.length + 1)
  let manifest = JSON.parse(pkg.files['package.json'] ?? '{}')
  // With no exports map, a subpath is the file at that path.
  let path: string | undefined = manifest.exports == null ? subpath : undefined
  try {
    let [hit] = path ? [] : resolve(
      manifest,
      subpath ? `./${subpath}` : '.',
      { browser: false, conditions: ['worker', 'workerd'] },
    ) ?? []
    path ??= hit?.replace(/^\.\//, '')
  } catch {
    // An exports map hides paths it does not declare.
  }
  return path ? pkg.files[path] ?? pkg.resources?.[path] : undefined
}

/** The package supplying an import after the app's renderer is selected. */
export let packageFor = (setup: Seed, spec: string): string | undefined =>
  packageOf(setup.aliases?.[spec] ?? spec) ?? undefined

/** Runtime resources stay outside the app's own paths. */
export let ASSETS = '__packages/'

let toolkit = (name: string) => name.startsWith('@yaks/')
let safe = (path: string) =>
  !!path && !path.startsWith('/') &&
  !path.split('/').some((p) => !p || p == '.' || p == '..') &&
  !/[\\?#%]/.test(path)

/** Preserve a package module's URL when its source is bundled into an entry.
 * Page paths resolve against the browser's entry URL. A server entry supplies
 * its absolute logical module URL, since workerd names modules without an origin. */
export let located = (
  files: Record<string, string>,
  entry: string | URL,
  baseFor?: (path: string) => string,
) => {
  let out: Record<string, string> = {}
  let path = typeof entry == 'string' ? entry : entry.pathname.slice(1)
  let up = '../'.repeat(path.split('/').length - 1)
  for (let [path, source] of Object.entries(files)) {
    if (!path.startsWith('node_modules/@yaks/') || !script(path)) continue
    let base = baseFor?.(path) ??
      up + ASSETS + path.slice('node_modules/'.length)
    out[path] = moved(
      source,
      () =>
        typeof entry == 'string'
          ? urlOf(base)
          : JSON.stringify(new URL(base, entry).href),
    )
  }
  return out
}

/** The expression for `base`, a path from the module that is running. */
export let urlOf = (base: string) =>
  `new URL(${JSON.stringify(base)}, import.meta.url).href`

// The lowest version a range allows, or null for a tag or a URL.
let least = (range: string) => {
  try {
    return minVersion(range)?.version ?? null
  } catch {
    return null
  }
}

/** One version for a flat install that two consumers ask for: what both
 * ranges allow, else the higher of two that semver calls compatible, as when
 * a release pins the marked its toolkit used before the toolkit moved on.
 * `noted` hears that choice; different majors cannot share one install. */
export let together = (
  name: string,
  a: string,
  b: string,
  noted: (note: string) => void = () => {},
) => {
  if (a == b) return a
  try {
    if (intersects(a, b)) {
      // Only pairs some version meets, each once and the narrower alone where
      // one holds the other: every toolkit asks for the same few React
      // majors, and keeping every pair doubles the range with each of them.
      let [lefts, rights] = [a, b].map((range) =>
        new Range(range).set.map((all) => all.map((c) => c.value).join(' '))
      )
      let choices = lefts.flatMap((left) =>
        rights.filter((right) => intersects(left, right)).map((right) =>
          subset(left, right)
            ? left
            : subset(right, left)
            ? right
            : `${left} ${right}`
        )
      )
      return [...new Set(choices)].join(' || ')
    }
    let [low, high] = [least(a), least(b)]
    if (low && high && intersects(`^${low}`, `^${high}`)) {
      let [kept, left] = gt(low, high) ? [a, b] : [b, a]
      noted(
        `package.json: ${name} ${left} and ${kept} are both asked for; ` +
          `the one install is ${kept}`,
      )
      return kept
    }
  } catch {
    // Different tags and URLs cannot express a shared version constraint.
  }
  throw new Error(
    `package.json: ${name} has incompatible versions ${a} and ${b}`,
  )
}

/** Seed declared platform packages and their dependency closure without I/O.
 * @yaks packages must use "platform"; none is fetched from a registry. */
export let seed = (files: Record<string, string>, catalog: Catalog): Seed => {
  for (let path of Object.keys(files)) {
    if (/^(?:\.\/)*node_modules(?:\/|$)/.test(path)) {
      throw new Error(
        `${path}: node_modules is the compiler's reserved package namespace`,
      )
    }
  }
  let out: Seed = {
    files: { ...files },
    assets: {},
    dependencies: {},
    platform: {},
    notes: [],
  }
  let noted = (note: string) => out.notes.push(note)
  let roots = dependencies(files['package.json'] ?? null)
  let npm: [string, string, string | undefined][] = []
  // The toolkit that brought each toolkit in, for saying who asked.
  let via: Record<string, string | undefined> = {}
  let chain = (from?: string): string[] =>
    from ? [...chain(via[from]), from] : []
  let asker = (from?: string) =>
    from ? chain(from).join(' → ') : "this app's package.json"
  // Two asks one flat install cannot meet, said with who made each, and, when
  // one is the app's own, the version that meets the toolkit's. The app's is
  // input its author can change; two toolkits apart are a platform fault.
  let apart = (
    name: string,
    [a, aFrom]: [string, string | undefined],
    [b, bFrom]: [string, string | undefined],
    cause: Error,
  ) => {
    let toolkit = !aFrom ? b : !bFrom ? a : null
    return new (toolkit ? Unplanned : Error)(
      `package.json: ${name} has incompatible versions ${a} ` +
        `(${asker(aFrom)}) and ${b} (${asker(bFrom)}), and an app installs ` +
        `one ${name}.` +
        (toolkit
          ? ` Set "${name}": "${toolkit}" in package.json, the version ` +
            `the toolkit uses.`
          : ''),
      { cause },
    )
  }
  // A wrong app declaration is actionable input; a wrong declaration from
  // the compiler's own catalog is a platform fault.
  let invalid = (message: string, from?: string) =>
    from
      ? new Error(`${from}: ${message}`)
      : new Unplanned(`package.json: ${message}`)
  let visit = (name: string, version: string, from?: string) => {
    if (!toolkit(name)) {
      if (version == 'platform') {
        throw invalid(
          `${name}: only @yaks toolkit packages use "platform". ` +
            `Use an npm version or range for ${name}.`,
          from,
        )
      }
      npm.push([name, version, from])
      return
    }
    if (version != 'platform') {
      throw invalid(
        `${name}: use "platform", not ${version}, in dependencies`,
        from,
      )
    }
    if (name in out.platform) return
    via[name] = from
    let pkg = catalog[name]
    if (!pkg) {
      throw new Error(`${name}: missing from this compiler's platform catalog`)
    }
    if (!/^sha256:[a-f0-9]{64}$/.test(pkg.version)) {
      throw new Error(
        `${name}: platform catalog version must be a source SHA256`,
      )
    }
    if (!('package.json' in pkg.files)) {
      throw new Error(`${name}: platform catalog is missing package.json`)
    }
    out.platform[name] = pkg.version
    for (let [path, source] of Object.entries(pkg.files)) {
      if (!safe(path)) {
        throw new Error(
          `${name}: platform catalog path ${path} is not package-relative`,
        )
      }
      out.files[`node_modules/${name}/${path}`] = source
    }
    for (let [path, text] of Object.entries(pkg.resources ?? {})) {
      if (!safe(path)) {
        throw new Error(`${name}: resource ${path} is not package-relative`)
      }
      out.assets[`${ASSETS}${name}/${path}`] = text
      out.files[`node_modules/${name}/${path}`] = text
    }
    for (let [dep, range] of Object.entries(pkg.dependencies)) {
      visit(dep, range, name)
    }
  }
  for (let [name, range] of Object.entries(roots)) visit(name, range)
  let npmNames = new Set(npm.map(([name]) => name))
  let renderer = Object.values(catalog).map((p) => p.renderer).find((r) =>
    r && npmNames.has(r.dependency) && (!r.unless || !roots[r.unless])
  )
  if (renderer) {
    out.aliases = renderer.aliases
    out.jsxImportSource = renderer.dependency
  } else if (roots.preact && !roots.react) {
    out.jsxImportSource = 'preact'
  } else if (roots.react) out.jsxImportSource = 'react'
  let askedBy: Record<string, string | undefined> = {}
  for (let [name, version, from] of npm) {
    if (out.aliases?.[name] && !roots[name]) continue
    let prior = out.dependencies[name]
    if (!prior) {
      out.dependencies[name] = version
      askedBy[name] = from
      continue
    }
    try {
      out.dependencies[name] = together(name, prior, version, noted)
    } catch (e) {
      throw apart(name, [prior, askedBy[name]], [version, from], e as Error)
    }
  }
  // React refuses a renderer of any other version, so the two share one range.
  let [react, dom] = REACT.map((name) => out.dependencies[name])
  if (react && dom) {
    try {
      let range = together(REACT.join(' and '), react, dom, noted)
      for (let name of REACT) out.dependencies[name] = range
    } catch {
      // Ranges no one version meets stay as asked: the app may never load both.
    }
  }
  return out
}
