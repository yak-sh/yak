// One module compiled on its own (D-499): TypeScript and JSX stripped to the
// JavaScript a browser runs (./strip.ts `compiled`), every import kept as
// written and every line where it was, so a stack trace names the source's
// own line. A file compiles the same wherever it is and whichever app holds
// it, so its output is named by `compiledName`: the source's address (the
// SHA-256 of its bytes, the name a host already keeps it under), what kind of
// file it is, the options, and the compiler's version. One the release before
// used costs nothing, not even a read of its source; the rest compile, and
// are kept together as one batch, which the address a page loads each at
// names (`moduleQuery`).
//
// This holds no compiler, so a host whose upload cannot carry sucrase (the
// yaks.app kernel) names and keeps output and compiles through a host that
// can (its compiler Worker).
import { parse } from 'es-module-lexer/js'
import { found } from './graph.ts'

/** What the compile makes, as a number: output kept under another is made
 * again. Raise it whenever the same source would compile to other bytes. */
export let COMPILER = 3

/** What compiling one of an app's files makes (./strip.ts `compiled`), as a
 * number, apart from `COMPILER`, which names every package's modules too:
 * a file kept under another is compiled again. */
export let FILE_COMPILER = 5

/** What a pack of an app's own modules makes (./pack.ts), as a number: a
 * pack kept under another is made again. Raise it whenever the same modules
 * would pack to other bytes, or to another record. */
export let PACKER = 12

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
 * one. An app serves its own at its scripts' paths, behind its own access.
 * The modules a release compiles are kept there together (`keptBatch`). */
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

/** Each file's compiled name, and the output of each compiled now, by name
 * (`fresh`). Only a name `known` lacks compiles: `known` names output kept
 * already (the release before's), taken at its word, its source never read.
 * Six at once, as a Worker holds six connections and the compiler's binding
 * is one. Nothing is kept here: a host keeps `fresh` as one batch
 * (`keptBatch`), since a write a module queued behind those six made a
 * deploy of a hundred new scripts spend seconds writing. */
export let compiledFiles = async (
  files: Source[],
  compile: Compile,
  { known = new Set<string>(), options = {} }: {
    known?: ReadonlySet<string>
    options?: FileOptions
  } = {},
): Promise<{ names: Map<string, string>; fresh: Map<string, string> }> => {
  let names = new Map<string, string>()
  let fresh = new Map<string, string>()
  let taken = new Set<string>()
  let queue = [...files]
  let work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      let name = await compiledName(file.path, file.address, options)
      names.set(file.path, name)
      if (known.has(name) || taken.has(name)) continue
      taken.add(name)
      fresh.set(name, await compile(file.path, await file.read(), options))
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return { names, fresh }
}

/** Where an app's compiled module is kept: its name, and the batch its
 * release kept it in (`keptBatch`), or none for one kept alone under its
 * name, as every module of a release before batches is, and every linked
 * worker module (./link.ts) still is. */
export type AppModule = { name: string; batch?: string }

// A module's name or a batch's: a SHA-256 in hex.
let NAMED = /^[a-f0-9]{64}$/

let encode = (text: string) => new TextEncoder().encode(text)
let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

// Where a module is kept alone, and where a batch is, beside them.
let aloneKey = (name: string) => `${APP_MODULES}${name}.js`
let batchKey = (batch: string) => `${APP_MODULES}${batch}.json`

let valid = ({ name, batch }: AppModule) =>
  NAMED.test(name) && (batch == null || NAMED.test(batch))

/** Keep `codes`, compiled modules by name, as one batch: one write, named by
 * the names it holds, so the same modules make the same batch. Its name, or
 * undefined where there is nothing to keep.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let kept = new Map<string, Uint8Array>()
 * let store = {
 *   read: async (key: string) => kept.get(key) ?? null,
 *   put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
 * }
 * let a = 'a'.repeat(64), b = 'b'.repeat(64)
 * let batch = await keptBatch(store, new Map([[a, 'export let a = 1']]))
 * assertEquals(kept.size, 1)
 * assertEquals(await keptBatch(store, new Map()), undefined)
 * let read = appModules(store)
 * assertEquals(await read({ name: a, batch }), 'export let a = 1')
 * assertEquals(await read({ name: b, batch }), null)
 * assertEquals(await read({ name: a }), null)
 * ```
 */
export let keptBatch = async (
  store: Pick<Kept, 'put'>,
  codes: ReadonlyMap<string, string>,
): Promise<string | undefined> => {
  if (!codes.size) return undefined
  let names = [...codes.keys()].sort()
  let batch = await addressOf(names.join('\n'))
  await store.put(
    batchKey(batch),
    encode(JSON.stringify(Object.fromEntries(
      names.map((name) => [name, codes.get(name)!]),
    ))),
  )
  return batch
}

/** An app's compiled modules, as one piece of work reads them: each from
 * the batch holding it, every batch read once, or alone under its name.
 * Null for a module nobody kept there. */
export let appModules = (
  store: Pick<Kept, 'read'>,
): (module: AppModule) => Promise<string | null> => {
  // Share pending reads within this reader only. Independent requests can
  // share the completed batch (batchAt), never another request's promise.
  let pending = new Map<string, Promise<Codes | null>>()
  return async ({ name, batch }) => {
    if (!batch) {
      let bytes = await store.read(aloneKey(name))
      return bytes && decode(bytes)
    }
    let reading = pending.get(batch)
    if (!reading) {
      reading = batchAt(store, batch).finally(() => pending.delete(batch))
      pending.set(batch, reading)
    }
    let codes = await reading
    return codes && Object.hasOwn(codes, name) ? codes[name] : null
  }
}

// The batches this isolate has read, newest last, up to `HELD` bytes of
// them: a page's first visit asks for each of its modules apart, and every
// one that misses the Files cache would read and parse its whole batch
// again. A batch is named by the names it holds, and each name by its
// code, so a batch read from any store is the same batch. Only a batch read
// is held, never a read under way: each module is its own request, and a
// Worker drops a promise one request settles for another once the first has
// ended (`handle_cross_request_promise_resolution`). One not found is not
// held, as shared groups are not (workers/yak/shared-files.ts).
let batchesRead = new Map<string, { codes: Codes; size: number }>()
let HELD = 16 << 20
type Codes = Record<string, string>
let batchAt = async (store: Pick<Kept, 'read'>, batch: string) => {
  let hit = batchesRead.get(batch)
  if (hit) {
    batchesRead.delete(batch)
    batchesRead.set(batch, hit)
    return hit.codes
  }
  let bytes = await store.read(batchKey(batch))
  if (!bytes) return null
  let codes = JSON.parse(decode(bytes)) as Codes
  batchesRead.delete(batch)
  batchesRead.set(batch, { codes, size: bytes.byteLength * 2 })
  let size = [...batchesRead.values()].reduce((n, e) => n + e.size, 0)
  for (let [key, held] of batchesRead) {
    if (size <= HELD || key == batch) break
    batchesRead.delete(key)
    size -= held.size
  }
  return codes
}

/** Where a release's `batches` (each of its modules kept in a batch, by
 * name) say its module `name` is kept. */
export let heldIn = (
  batches: Readonly<Record<string, string>> | undefined,
  name: string,
): AppModule =>
  batches && Object.hasOwn(batches, name)
    ? { name, batch: batches[name] }
    : { name }

/** The query a script is loaded with as an app's compiled module, at its own
 * path: its name, and the batch holding it, so a page loaded before a later
 * release still finds every module it names.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let name = 'a'.repeat(64), batch = 'b'.repeat(64)
 * let at = (q: string) => queried(new URLSearchParams(q))
 * assertEquals(at(moduleQuery({ name, batch })), { name, batch })
 * assertEquals(at(moduleQuery({ name })), { name })
 * assertEquals(at(`?v=${name}&in=x`), null)
 * assertEquals(at('?v=1'), null)
 * ```
 */
export let moduleQuery = ({ name, batch }: AppModule): string =>
  `?v=${name}${batch ? `&in=${batch}` : ''}`

/** Where a page loads the script at `at` as its compiled module: beside it,
 * under a name ending in `.js`, since what it loads is JavaScript. `.ts` is a
 * video format's extension too, and a browser or proxy that blocks media by
 * extension refuses a script named so. The query alone says which module it
 * is (`queried`), so the address a script was written at answers as well. */
/// moduleHref('/box/main.ts', { name: 'ab' }) -> '/box/main.js?v=ab'
/// moduleHref('./view.tsx', { name: 'ab', batch: 'cd' }) -> './view.js?v=ab&in=cd'
/// moduleHref('/plain.mjs', { name: 'ab' }) -> '/plain.mjs?v=ab'
export let moduleHref = (at: string, module: AppModule): string =>
  at.replace(/\.(?:ts|tsx|jsx|mts)$/, '.js') + moduleQuery(module)

/** The app's compiled module a script's query names (`moduleQuery`), or
 * null where it names none. */
export let queried = (search: URLSearchParams): AppModule | null => {
  let name = search.get('v') ?? '', batch = search.get('in')
  let module = batch == null ? { name } : { name, batch }
  return valid(module) ? module : null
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
 * before it said its imports and links is compiled again. A specifier no
 * export names (`Unexported`) is kept as that, since a version's files never
 * change, and thrown again from its record without compiling. */
export let keptPackage = async (
  store: Kept,
  key: string,
  compile: () => Promise<KeptPackage & { modules: Record<string, string> }>,
  prefix = MODULES,
): Promise<KeptPackage> => {
  let record = `${prefix}${await packageName(key)}.json`
  let keep = (kept: object) =>
    store.put(record, new TextEncoder().encode(JSON.stringify(kept)))
  let held = await store.read(record)
  let was = held && JSON.parse(new TextDecoder().decode(held))
  if (typeof was?.unexported == 'string') throw new Unexported(was.unexported)
  if (was?.entries && was.imports && was.links) return was
  let { entries, modules, imports, links } = await compile().catch(
    async (e) => {
      if (e instanceof Unexported) await keep({ unexported: e.message })
      throw e
    },
  )
  let queue = Object.entries(modules)
  let work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await store.put(prefix + next[0], new TextEncoder().encode(next[1]))
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  let kept = { entries, imports, links }
  await keep(kept)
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

// A kept file as every page loads it: immutable, since a name is written
// once, and readable from any origin.
let served = (file: string, bytes: Uint8Array) =>
  new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'content-type': TYPES[kindOf(file)] ?? 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    },
  })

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
  return bytes && served(file, bytes)
}

/** An app's compiled module, from its batch or alone (`appModules`), served
 * as `servedModule` serves a package's. Null where none is kept, or where
 * `module` names none. */
export let servedAppModule = async (
  store: Pick<Kept, 'read'>,
  module: AppModule,
): Promise<Response | null> => {
  if (!valid(module)) return null
  if (!module.batch) {
    let bytes = await store.read(aloneKey(module.name))
    return bytes && served('.js', bytes)
  }
  let code = await appModules(store)(module)
  return code == null ? null : served('.js', encode(code))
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

// `new URL('api/client.js', document.baseURI)`, the way a page loads the
// platform's client whatever its mount: an address whose file is written out.
let CLIENT =
  /^\s*new\s+URL\s*\(\s*(["'`])(?:\.{0,2}\/)*(?:api\/)?client\.js\1\s*,/

/** Whether an `import()` of `specifier`, an expression as written, may load
 * anything. One that names the platform's client (`api/client.js`) loads that
 * alone, which imports nothing by a bare name, unless the app has a script
 * the address could be instead.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let client = "new URL('api/client.js', document.baseURI).href"
 * assertEquals(loadsAnything(client, ['main.ts']), false)
 * assertEquals(loadsAnything(client, ['lib/client.ts']), true)
 * assertEquals(loadsAnything('new URL(name, document.baseURI).href', []), true)
 * ```
 */
export let loadsAnything = (
  specifier: string,
  scripts: Iterable<string>,
): boolean =>
  !CLIENT.test(specifier) ||
  [...scripts].some((path) => /(?:^|\/)client\.[^/]+$/.test(path))

/** What a page may load through the script at `path` beside what it imports
 * statically (`scriptLinks`), read from its compiled module `js`: what it
 * imports by `import()`, another of the app's `scripts` as `./<path>` or a
 * bare specifier as written, and what it imports by an address from the
 * origin's root (`/lib/a.ts`), as written. An `import()` of a computed
 * specifier is `*`: it may load anything, but for the platform's client by
 * its address (`loadsAnything`). A module that does not lex is `*`
 * too. What a page's map names is read off these and the static links
 * (@yaks/serving/asset-url `assetMaps`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   scriptLater(
 *     'ui/main.ts',
 *     "import { a } from '../lib/a.ts'\nimport '/lib/b.ts'\n" +
 *       "let v = () => import('./views.ts'), m = () => import('marked')",
 *     new Set(['lib/a.ts', 'lib/b.ts', 'ui/views.ts']),
 *   ),
 *   ['/lib/b.ts', './ui/views.ts', 'marked'],
 * )
 * assertEquals(scriptLater('a.ts', 'import(name)', new Set()), ['*'])
 * ```
 */
export let scriptLater = (
  path: string,
  js: string,
  scripts: ReadonlySet<string>,
): string[] => {
  let lexed: readonly { n?: string; d: number; s: number; e: number }[]
  try {
    lexed = parse(js)[0]
  } catch {
    return ['*']
  }
  let out = new Set<string>()
  for (let { n: spec, d, s, e } of lexed) {
    if (d == -2) continue
    if (spec == null) {
      if (d > -1 && loadsAnything(js.slice(s, e), scripts)) out.add('*')
      continue
    }
    if (spec.startsWith('/') && !spec.startsWith('//')) out.add(spec)
    else if (d == -1 || spec.includes(':')) continue
    else if (!/^\.\.?\//.test(spec)) out.add(spec)
    else {
      let to = decodeURIComponent(
        new URL(spec, `https://app.invalid/${path}`).pathname.slice(1),
      )
      let at = found(to, (p) => scripts.has(p))
      if (at) out.add(`./${at}`)
    }
  }
  return [...out]
}

/** Each entry module of `packages` by its address under `origin`, and every
 * bare specifier its package imports, statically or by `import()`: what a
 * page may load once it loads any of the package's modules, which it reaches
 * only through an entry.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   packageLater([
 *     { entries: { md: 'a.js', 'md/x': 'b.js' }, imports: ['hl'] },
 *     { entries: { hl: 'c.js' }, imports: [] },
 *   ], 'https://y'),
 *   { 'https://y/__m/a.js': ['hl'], 'https://y/__m/b.js': ['hl'] },
 * )
 * ```
 */
export let packageLater = (
  packages: Pick<KeptPackage, 'entries' | 'imports'>[],
  origin: string,
): Record<string, string[]> =>
  Object.fromEntries(
    packages.flatMap(({ entries, imports }) =>
      imports.length
        ? Object.values(entries).map((file) => [
          `${origin}${MODULES_AT}${file}`,
          imports,
        ])
        : []
    ),
  )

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

/** Every module `from` reaches by static imports in a release's module
 * graph (fingerprint.ts `Asset.graph`), `from` among them: a script by
 * `./<path>`, a package module by its address (on the page's own origin, a
 * path from its root), and a bare specifier
 * followed to where `imports` maps it. One the map does not resolve is
 * left out.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   reached(
 *     { './a.ts': ['./b.ts', 'p'], './b.ts': ['./a.ts'], 'https://y/p.js': ['https://y/c.js', 'q'] },
 *     { p: 'https://y/p.js' },
 *     ['./a.ts'],
 *   ),
 *   ['./a.ts', './b.ts', 'https://y/p.js', 'https://y/c.js'],
 * )
 * ```
 */
export let reached = (
  graph: Readonly<Record<string, readonly string[]>>,
  imports: Readonly<Record<string, string>>,
  from: readonly string[],
): string[] => {
  let seen = new Set<string>()
  let visit = (node: string) => {
    let at = node.startsWith('./') || node.startsWith('/') ||
        node.includes('://')
      ? node
      : imports[node]
    if (!at || seen.has(at)) return
    seen.add(at)
    for (let next of graph[at] ?? []) visit(next)
  }
  for (let node of from) visit(node)
  return [...seen]
}
