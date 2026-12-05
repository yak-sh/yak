// One module compiled on its own (D-499): TypeScript and JSX stripped to the
// JavaScript a browser runs (./strip.ts `compiled`), every import kept as
// written and every line where it was, so a stack trace names the source's
// own line. A file compiles the same wherever it is and whichever app holds
// it, so its output is kept once, under the name `compiledName` gives it: the
// source's address (the SHA-256 of its bytes, the name a host already keeps
// it under), what kind of file it is, the options, and the compiler's
// version. A file seen before, anywhere on the platform, costs a lookup, and
// one the release before used costs nothing, not even a read of its source.
//
// This holds no compiler, so a host whose upload cannot carry sucrase (the
// yaks.app kernel) names and keeps output and compiles through a host that
// can (its compiler Worker).
import { parse } from 'es-module-lexer/js'
import { found } from './graph.ts'

/** What the compile makes, as a number: output kept under another is made
 * again. Raise it whenever the same source would compile to other bytes. */
export let COMPILER = 2

/** What compiling one of an app's files makes (./strip.ts `compiled`), as a
 * number, apart from `COMPILER`, which names every package's modules too:
 * a file kept under another is compiled again. */
export let FILE_COMPILER = 2

/** What a pack of an app's own modules makes (./pack.ts), as a number: a
 * pack kept under another is made again. Raise it whenever the same modules
 * would pack to other bytes. */
export let PACKER = 7

/** How a file compiles beyond what its path says: the package an app's JSX
 * is automatic from (`preact`, `react`), or classic `React.createElement`
 * where none. */
export type FileOptions = { jsxImportSource?: string }

/** What a file is by its path: `ts`, `tsx`, `jsx` and their kin compile,
 * anything else is JavaScript as written. */
export let kindOf = (path: string): string =>
  path.slice(path.lastIndexOf('.') + 1)

let hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0'))
    .join('')

let COMPILED = new Set(['ts', 'mts', 'cts', 'tsx', 'jsx'])

let sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  hex(await crypto.subtle.digest('SHA-256', bytes))

/** A source's address: the SHA-256 of its bytes, in hex. */
export let addressOf = (source: string): Promise<string> =>
  sha256(new TextEncoder().encode(source))

/** The name a file's compiled output is kept under, from its source's
 * address: one name for one output, whichever app or path holds the source.
 *
 * ```ts
 * import { assertEquals, assertNotEquals } from '@std/assert'
 * let x = await addressOf('x')
 * assertEquals(await compiledName('a.ts', x), await compiledName('b/c.ts', x))
 * assertNotEquals(await compiledName('a.ts', x), await compiledName('a.tsx', x))
 * assertNotEquals(
 *   await compiledName('a.tsx', x),
 *   await compiledName('a.tsx', x, { jsxImportSource: 'preact' }),
 * )
 * ```
 */
export let compiledName = (
  path: string,
  address: string,
  { jsxImportSource = '' }: FileOptions = {},
): Promise<string> => {
  let kind = COMPILED.has(kindOf(path)) ? kindOf(path) : 'js'
  return sha256(
    new TextEncoder().encode(
      `${FILE_COMPILER}\0${kind}\0${jsxImportSource}\0${address}`,
    ),
  )
}

/** Where compiled output is kept: by name, written once, never changed. */
export type Keep = {
  has: (name: string) => Promise<boolean>
  put: (name: string, code: string) => Promise<void>
}

/** Where package modules are kept in a byte store, whichever host: every
 * app's, under one prefix, since a name is the same output in any of them,
 * and served to anyone at `MODULES_AT`. */
export let MODULES = 'modules/'

/** Where an app's own compiled scripts are kept: once for every app, as
 * package modules are, but apart from them, so `MODULES_AT` never answers
 * one. An app serves its own at its scripts' paths, behind its own access. */
export let APP_MODULES = 'app-modules/'

/** Where a host serves what it keeps under `MODULES`, from its one origin,
 * so every app's pages share one cache of each. */
export let MODULES_AT = '/__m/'

/** A `Keep` over a byte store (@yaks/blob's, a bucket's), each module at
 * `MODULES` + its name + `.js`. */
export let keptIn = (
  store: {
    has: (key: string) => Promise<boolean>
    put: (key: string, bytes: Uint8Array) => Promise<unknown>
  },
  prefix = MODULES,
): Keep => ({
  has: (name) => store.has(`${prefix}${name}.js`),
  put: async (name, code) => {
    await store.put(`${prefix}${name}.js`, new TextEncoder().encode(code))
  },
})

/** A file to compile: its path, its source's address, and its source, read
 * only when it compiles. */
export type Source = {
  path: string
  address: string
  read: () => string | Promise<string>
}

/** Sources held as text, each addressed. */
export let sourcesOf = (
  files: { path: string; source: string }[],
): Promise<Source[]> =>
  Promise.all(files.map(async ({ path, source }) => ({
    path,
    address: await addressOf(source),
    read: () => source,
  })))

/** Compiles one file (./strip.ts `compiled`, or a host that runs it). */
export type Compile = (
  path: string,
  source: string,
  options: FileOptions,
) => string | Promise<string>

/** Each file's compiled name, compiling and keeping only output nobody kept
 * before. `known` names output kept already (the release before's), taken at
 * its word, its source never read; any other name costs one `has`, and a miss
 * a read, a compile and a `put`. Six at once, as a Worker holds six
 * connections. */
export let compiledFiles = async (
  files: Source[],
  keep: Keep,
  compile: Compile,
  { known = new Set<string>(), options = {}, output }: {
    known?: ReadonlySet<string>
    options?: FileOptions
    /** each file this call compiled, its output by path */
    output?: Map<string, string>
  } = {},
): Promise<Map<string, string>> => {
  let names = new Map<string, string>()
  let queue = [...files]
  let work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      let name = await compiledName(file.path, file.address, options)
      if (!known.has(name) && !await keep.has(name)) {
        let code = await compile(file.path, await file.read(), options)
        output?.set(file.path, code)
        await keep.put(name, code)
      }
      names.set(file.path, name)
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return names
}

/** What names a package's compile: `name@version`, and after it the rest of
 * a specifier a pattern export matches, built alone (./package.ts).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(packageKey('three', '0.180.0'), 'three@0.180.0')
 * assertEquals(
 *   packageKey('three', '0.180.0', 'three/addons/controls/OrbitControls.js'),
 *   'three@0.180.0/addons/controls/OrbitControls.js',
 * )
 * ```
 */
export let packageKey = (
  name: string,
  version: string,
  subpath?: string,
): string => `${name}@${version}${subpath ? subpath.slice(name.length) : ''}`

/** The name a package version's compile is kept under (./package.ts), from
 * its key (`packageKey`): its record of entries is `<name>.json` beside its
 * modules.
 *
 * ```ts
 * import { assertNotEquals } from '@std/assert'
 * assertNotEquals(
 *   await packageName('preact@10.26.0'),
 *   await packageName('preact@10.26.1'),
 * )
 * ```
 */
export let packageName = (key: string): Promise<string> =>
  sha256(new TextEncoder().encode(`${COMPILER}\0package\0${key}`))

/** What a package version's modules are kept in: a byte store's reads and
 * writes, by key. */
export type Kept = {
  read: (key: string) => Promise<Uint8Array | null>
  put: (key: string, bytes: Uint8Array) => Promise<unknown>
}

/** A specifier no export of its package names: nothing to compile. */
export class Unexported extends Error {
  override name = 'Unexported'
}

/** What is kept of a package's compile: each entry's specifier and its
 * module file, the bare specifiers its modules import, and what each module
 * imports statically (@yaks/esbuild/package `Compiled`). */
export type KeptPackage = {
  entries: Record<string, string>
  imports: string[]
  links: Record<string, string[]>
}

/** A package version's entries and imports, compiled once for the platform:
 * read from its record in `store`, or compiled, every module kept, and then
 * the record, so a record names only modules that are there. A record from
 * before it said its imports and links is compiled again. */
export let keptPackage = async (
  store: Kept,
  key: string,
  compile: () => Promise<KeptPackage & { modules: Record<string, string> }>,
  prefix = MODULES,
): Promise<KeptPackage> => {
  let record = `${prefix}${await packageName(key)}.json`
  let held = await store.read(record)
  let was = held && JSON.parse(new TextDecoder().decode(held))
  if (was?.entries && was.imports && was.links) return was
  let { entries, modules, imports, links } = await compile()
  let queue = Object.entries(modules)
  let work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await store.put(prefix + next[0], new TextEncoder().encode(next[1]))
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  let kept = { entries, imports, links }
  await store.put(record, new TextEncoder().encode(JSON.stringify(kept)))
  return kept
}

let TYPES: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  svg: 'image/svg+xml',
}

// A kept module's file: a name and its kind, or a package's resource under
// its name.
let SERVED =
  /^[a-f0-9]{64}(?:\.(?:js|css)|\/(?:[\w@+~-][\w.@+~-]*\/)*[\w@+~-][\w.@+~-]*)$/

/** A kept module, or a package's resource, at `file` under `MODULES_AT`, for
 * every app and every page: immutable, since a name is written once, and
 * readable from any origin. Null when nothing is kept there. */
export let servedModule = async (
  store: Pick<Kept, 'read'>,
  file: string,
  prefix = MODULES,
): Promise<Response | null> => {
  if (!SERVED.test(file)) return null
  let bytes = await store.read(prefix + file)
  if (!bytes) return null
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'content-type': TYPES[kindOf(file)] ?? 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    },
  })
}

/** What a page's import map names for the bare specifiers its modules
 * import: each entry of each package an app's release uses (`packages`, as
 * `keptPackage` keeps them), at `origin` + `MODULES_AT`, and each alias its
 * renderer gives (`react` for `preact/compat`) at its target's address.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   bareMap(
 *     [{ entries: { preact: 'a.js', 'preact/compat': 'b.js' } }],
 *     { react: 'preact/compat', 'react-dom': 'preact/compat', x: 'gone' },
 *     'https://yaks.app',
 *   ),
 *   {
 *     preact: 'https://yaks.app/__m/a.js',
 *     'preact/compat': 'https://yaks.app/__m/b.js',
 *     react: 'https://yaks.app/__m/b.js',
 *     'react-dom': 'https://yaks.app/__m/b.js',
 *   },
 * )
 * ```
 */
export let bareMap = (
  packages: Pick<KeptPackage, 'entries'>[],
  aliases: Readonly<Record<string, string>> = {},
  origin: string,
): Record<string, string> => {
  let map: Record<string, string> = {}
  for (let { entries } of packages) {
    for (let [spec, file] of Object.entries(entries)) {
      map[spec] = `${origin}${MODULES_AT}${file}`
    }
  }
  for (let [spec, to] of Object.entries(aliases)) {
    if (map[to] && !map[spec]) map[spec] = map[to]
  }
  return map
}

// Each relative import of `js`, the app's script at `path`: the path it
// names from the app's root, and the script it loads, as a compile finds it
// (./graph.ts `found`), or null. Static imports only where `all` is false.
type Relative = { spec: string; to: string | null; at: string | null }

let relatives = (
  path: string,
  js: string,
  scripts: ReadonlySet<string>,
  all: boolean,
): Relative[] | null => {
  let lexed: readonly { n?: string; d: number }[]
  try {
    lexed = parse(js)[0]
  } catch {
    return null
  }
  return lexed.flatMap(({ n: spec, d }): Relative[] => {
    if (spec == null || (!all && d != -1) || d == -2) return []
    if (!/^\.\.?\//.test(spec)) return [{ spec, to: null, at: null }]
    let to = decodeURIComponent(
      new URL(spec, `https://app.invalid/${path}`).pathname.slice(1),
    )
    return [{ spec, to, at: found(to, (p) => scripts.has(p)) }]
  })
}

/** What the app's script at `path` imports statically, read from its
 * compiled module `js`, as a release's module graph names it: another of
 * the app's `scripts` as `./<path>` from the app's root, found as a compile
 * finds it (`./lib/n` loads lib/n.ts), and a bare specifier as written. The
 * module is lexed, so an import in a comment or a string names nothing; it
 * is the compiled module, so the JSX runtime the compiler writes in is named
 * and an `import type` is gone. `import('x')` loads only when it runs. An
 * address none of the app's scripts is, or a module that does not lex, names
 * nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   scriptLinks(
 *     'ui/main.ts',
 *     "import { a } from '../lib/a.ts'\nexport * from 'preact'\n" +
 *       "import { b } from '../lib/b'\n" +
 *       "export let n = {}\n// import { f } from './f.ts'\n" +
 *       "let later = () => import('./late.ts')",
 *     new Set(['lib/a.ts', 'lib/b.tsx', 'ui/f.ts', 'ui/late.ts']),
 *   ),
 *   ['./lib/a.ts', 'preact', './lib/b.tsx'],
 * )
 * ```
 */
export let scriptLinks = (
  path: string,
  js: string,
  scripts: ReadonlySet<string>,
): string[] => {
  let out = new Set<string>()
  for (let { spec, to, at } of relatives(path, js, scripts, false) ?? []) {
    if (to == null) {
      if (!spec.startsWith('/') && !spec.includes(':')) out.add(spec)
    } else if (at) out.add(`./${at}`)
  }
  return [...out]
}

/** Each path from the app's root that the script at `path` imports, by
 * `import` or `import()`, naming none of the app's `scripts` but one a
 * compile finds (./graph.ts `found`), with the script it loads: what a
 * page's map names so the browser loads it there.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   looseImports('main.ts', "import './lib/n'\nimport('./ui')\n" +
 *     "import './lib/n.ts'", new Set(['lib/n.ts', 'ui/index.ts'])),
 *   { 'lib/n': 'lib/n.ts', ui: 'ui/index.ts' },
 * )
 * ```
 */
export let looseImports = (
  path: string,
  js: string,
  scripts: ReadonlySet<string>,
): Record<string, string> =>
  Object.fromEntries(
    (relatives(path, js, scripts, true) ?? []).flatMap(({ to, at }) =>
      to != null && at != null && at != to ? [[to, at] as const] : []
    ),
  )

/** Each kept module of `packages` by its address under `origin`, and what it
 * imports statically: the package's other modules by their addresses, and
 * bare specifiers as written (@yaks/esbuild/package `Compiled`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   packageLinks([{ links: { 'a.js': ['./b.js', 'preact'] } }], 'https://y'),
 *   { 'https://y/__m/a.js': ['https://y/__m/b.js', 'preact'] },
 * )
 * ```
 */
export let packageLinks = (
  packages: Pick<KeptPackage, 'links'>[],
  origin: string,
): Record<string, string[]> =>
  Object.fromEntries(
    packages.flatMap(({ links }) =>
      Object.entries(links).map(([file, to]) => [
        `${origin}${MODULES_AT}${file}`,
        to.map((t) =>
          t.startsWith('./') ? `${origin}${MODULES_AT}${t.slice(2)}` : t
        ),
      ])
    ),
  )
