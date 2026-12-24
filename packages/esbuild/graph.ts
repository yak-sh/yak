// The module graph of an app's code: from one entry, every file its relative
// imports reach, in the order the files name them, every package named on the
// way, and every module worker a file starts, which is an entry of its own
// (`new Worker(new URL('./grow.ts', import.meta.url))`). Two readings of one walk: the runtime's, where a specifier names
// a file exactly (`modules`), and esbuild's, which also tries the extensions
// and index files a TypeScript import leaves off (`sources`).
//
// Specifiers are parsed: an import in a comment or a string names nothing.
// A `Strip` the walk is handed turns TypeScript and JSX into JavaScript,
// keeping every import esbuild might keep (only `import type` and its kin go,
// since missing an import would leave a module out, the bug a walk exists to
// prevent), and es-module-lexer reads the imports of what is left. The runtime
// links neither, so its walk reads JavaScript alone and needs no `Strip`. A
// file that does not parse is a leaf: whatever loads it (esbuild, the runtime,
// the browser) says why, in a better sentence than a walk could.
import { type ImportSpecifier, parse } from 'es-module-lexer/js'

/** An app file's bytes, or null when the app has no file at that path. */
export type Read = (path: string) => Promise<Uint8Array<ArrayBuffer> | null>

/** What an entry reaches. `files` is every app file, entry first; a file that
 * is not a script is a leaf, since its imports are not ours to follow. */
export type Reached = {
  files: Map<string, Uint8Array<ArrayBuffer>>
  /** App paths imported with `type: 'text'`, regardless of extension. */
  texts: Set<string>
  /** App paths imported without the text loader. */
  linked: Set<string>
  /** Every specifier that is not a path: `three`, `hono/cors`, `node:fs`. */
  named: string[]
  /** Each Web Worker a reached file starts from the app's files, as the file
   * that starts it and the specifier it names: an entry of its own, which the
   * walk does not follow. What the specifier resolves against depends on
   * whether that file is compiled (./plan.ts). */
  started: [string, string][]
}

/** TypeScript or JSX as the JavaScript it becomes, every import kept, read
 * by what its path says it is; JavaScript as it is written. Throws a
 * SyntaxError where the source does not parse. `./strip` is sucrase's, at
 * once; a host may answer from elsewhere, later. */
export type Strip = (path: string, source: string) => string | Promise<string>

// A Strip refuses a file with a SyntaxError, es-module-lexer with an Error
// carrying the offset (`idx`).
let unparsed = (e: unknown) =>
  e instanceof SyntaxError || e instanceof Error && 'idx' in e

// What starts a Web Worker from an app file, read by its shape: the
// `new URL(path, import.meta.url)` form every bundler and browser resolves
// against the module that wrote it.
let STARTS =
  /\bnew\s+(?:Shared)?Worker\s*\(\s*new\s+URL\s*\(\s*(['"`])([^'"`$]+)\1\s*,\s*import\.meta\.url\s*\)/g

/** The specifiers a script starts as Web Workers, read by their shape alone,
 * so TypeScript reads as well as JavaScript.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   startsIn("new Worker(new URL('./grow.ts', import.meta.url), {})"),
 *   ['./grow.ts'],
 * )
 * ```
 */
export let startsIn = (code: string): string[] =>
  [...code.matchAll(STARTS)].map((m) => m[2])

/** `code` with each script it starts as a Web Worker that `to` answers for
 * named as its answer, and every other one as it was.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let code = "new Worker(new URL('./a.ts', import.meta.url), {})"
 * assertEquals(
 *   restarted(code, (spec) => `${spec}?v=1`),
 *   'new Worker(new URL("./a.ts?v=1", import.meta.url), {})',
 * )
 * assertEquals(restarted(code, () => undefined), code)
 * ```
 */
export let restarted = (
  code: string,
  to: (spec: string) => string | undefined,
): string =>
  code.replace(STARTS, (whole, quote, spec) => {
    let next = to(spec)
    return next == null
      ? whole
      : whole.replace(quote + spec + quote, () => JSON.stringify(next))
  })

/** Where a static import's attributes (`with { type: 'text' }`) open in
 * `code`, the lexer's import `imported`, or -1 where it has none. The lexer
 * reads attributes that end in a comma (`with {\n  type: 'text',\n}`, as
 * deno fmt writes a long import) but says -1 for where they open: their
 * brace is then the one after the specifier's `with`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { parse } from 'es-module-lexer/js'
 * let at = (code: string) => attributesAt(code, parse(code)[0][0])
 * assertEquals(at("import a from './a.md' with { type: 'text' }"), 28)
 * assertEquals(at("import a from './a.md' with {\n  type: 'text',\n}"), 28)
 * assertEquals(at("import a from './a.md'"), -1)
 * ```
 */
export let attributesAt = (
  code: string,
  { e, a, d, at }: ImportSpecifier,
): number => {
  if (a >= 0 || d != -1 || !at?.length) return a
  let said =
    /^['"](?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\r\n]*)*(?:with|assert)(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\r\n]*)*\{/
      .exec(code.slice(e))
  return said ? e + said[0].length - 1 : -1
}

/** The first character after a static import's attributes. */
export let attributesEnd = (
  code: string,
  imported: ImportSpecifier,
): number => {
  let start = attributesAt(code, imported)
  if (start < 0) return -1
  if (imported.se > start) return imported.se
  // The lexer may report attributes with a trailing comma but omit their
  // span. A quote or comment can contain a brace without closing the block.
  let tokens =
    /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\}/g
  for (let token of code.slice(start + 1).matchAll(tokens)) {
    if (token[0] == '}') return start + token.index + 2
  }
  return -1
}

type Imported = { specifier: string; text: boolean }
type Lexed = { imports: Imported[]; started: string[] }

let NOTHING: Lexed = { imports: [], started: [] }

// A module read once: what it imports, and what it starts as a worker. A
// module that does not parse imports and starts nothing, and neither does
// TypeScript or JSX read with no `Strip`, which only a compiler runs.
let lexed = async (
  path: string,
  source: string,
  strip?: Strip,
): Promise<Lexed> => {
  let read = typed(path) ? strip : (_: string, js: string) => js
  if (!read) return NOTHING
  try {
    let js = await read(path, source)
    return {
      imports: parse(js)[0].flatMap(({ n, at }) =>
        n == null ? [] : [{
          specifier: n,
          text: !!at?.some(([key, value]) => key == 'type' && value == 'text'),
        }]
      ),
      started: startsIn(js),
    }
  } catch (e) {
    if (unparsed(e)) return NOTHING
    throw e
  }
}

/** The specifiers a module imports, in reading order, or none when it does
 * not parse. Its path says how to read it: TypeScript or JSX through `strip`,
 * JavaScript as it is.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { strip } from '@yaks/esbuild/strip'
 * assertEquals(
 *   await specifiers(
 *     'a.tsx',
 *     `// import x from 'said'\nimport type { T } from 'types'\n` +
 *       `import a from './a.js'\nexport * from "three"\n` +
 *       `let b = <b>it's</b>\nimport('./b')`,
 *     strip,
 *   ),
 *   ['./a.js', 'three', './b'],
 * )
 * assertEquals(await specifiers('a.ts', 'let n: = 1', strip), [])
 * ```
 */
export let specifiers = async (
  path: string,
  source: string,
  strip: Strip,
): Promise<string[]> =>
  (await lexed(path, source, strip)).imports.map((i) => i.specifier)

/** The specifiers of the scripts a module starts as Web Workers.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { strip } from '@yaks/esbuild/strip'
 * assertEquals(
 *   await started(
 *     'main.ts',
 *     `let w: Worker = new Worker(new URL('./grow.ts', import.meta.url), ` +
 *       `{ type: 'module' })\nnew SharedWorker(new URL("../hub.js", ` +
 *       `import.meta.url))\nnew Worker('plain.js')`,
 *     strip,
 *   ),
 *   ['./grow.ts', '../hub.js'],
 * )
 * ```
 */
export let started = async (
  path: string,
  source: string,
  strip: Strip,
): Promise<string[]> => (await lexed(path, source, strip)).started

/** Whether a specifier names a file of the app rather than a package. */
export let relative = (spec: string): boolean =>
  spec.startsWith('./') || spec.startsWith('../')

// A scheme (`node:`, `cloudflare:`, `https:`) is the runtime's or the web's,
// never an npm package.
let SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** The npm package a specifier names, or null when it names none.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(packageOf('three/examples/jsm/Addons.js'), 'three')
 * assertEquals(packageOf('@hono/zod-validator'), '@hono/zod-validator')
 * assertEquals(packageOf('node:fs'), null)
 * assertEquals(packageOf('./a.js'), null)
 * ```
 */
export let packageOf = (spec: string): string | null => {
  if (relative(spec) || spec.startsWith('/') || SCHEME.test(spec)) return null
  let parts = spec.split('/')
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/**
 * A specifier against the module that named it: module names are the app's
 * own paths, so `./lib.wasm` from `worker.js` is `lib.wasm` and `../lib.wasm`
 * from `a/b.js` is `lib.wasm`. `..` past the top pops nothing, so no
 * specifier names a file outside the app.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(resolved('a/b.js', '../lib.wasm'), 'lib.wasm')
 * assertEquals(resolved('worker.js', '../../x.js'), 'x.js')
 * ```
 */
export let resolved = (from: string, spec: string): string => {
  let at = from.split('/').slice(0, -1)
  for (let seg of spec.split('/')) {
    if (seg == '.' || seg == '') continue
    if (seg == '..') at.pop()
    else at.push(seg)
  }
  return at.join('/')
}

// What the runtime links as JavaScript, and what esbuild compiles first.
let SCRIPT = /\.(?:js|mjs|cjs|ts|tsx|jsx|mts|cts)$/
let TYPED = /\.(?:ts|tsx|jsx|mts|cts)$/

/** Whether a path is a module with imports of its own to follow. */
export let script = (path: string): boolean => SCRIPT.test(path)

/** Whether a path is TypeScript or JSX, which only a compiler runs. */
export let typed = (path: string): boolean => TYPED.test(path)

/** The extensions a compile tries, in order, for a path with no file behind
 * it, before an index file (./bundle.ts). The TypeScript file a `.js` import
 * names by convention (`./util.js` for util.ts) is not among them: finding it
 * here is what lets the compile say so (./compile.ts `unlinked`). */
export let TRIES = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs']
let TWINS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
}

/** The TypeScript files a JavaScript path names by TypeScript's convention.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(twins('lib/util.js'), ['lib/util.ts', 'lib/util.tsx'])
 * assertEquals(twins('util.ts'), [])
 * ```
 */
export let twins = (path: string): string[] => {
  let ext = path.match(/\.m?jsx?$/)?.[0] ?? ''
  let stem = path.slice(0, path.length - ext.length)
  return (TWINS[ext] ?? []).map((twin) => stem + twin)
}

/** The file a relative import of `path` loads, as a compile finds it: the
 * path itself, then with each of `TRIES`, then its index file; null where
 * none is a file.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let has = (p: string) => ['lib/n.ts', 'ui/index.tsx'].includes(p)
 * assertEquals(
 *   ['lib/n', 'ui', 'lib/n.ts', 'lib/m'].map((p) => found(p, has)),
 *   ['lib/n.ts', 'ui/index.tsx', 'lib/n.ts', null],
 * )
 * ```
 */
export let found = (
  path: string,
  has: (path: string) => boolean,
): string | null =>
  [
    path,
    ...TRIES.map((ext) => path + ext),
    ...TRIES.map((ext) => `${path}/index${ext}`),
  ].find(has) ?? null

let candidates = (path: string) => [
  path,
  ...TRIES.map((ext) => path + ext),
  ...TRIES.map((ext) => `${path}/index${ext}`),
  ...twins(path),
]

type Find = (
  read: Read,
  path: string,
) => Promise<[string, Uint8Array<ArrayBuffer>] | null>

/** A walk of the module graph from one entry. */
export type Walk = (read: Read, entry: string) => Promise<Reached>

let exact: Find = async (read, path) => {
  let bytes = await read(path)
  return bytes ? [path, bytes] : null
}

let loose: Find = async (read, path) => {
  for (let at of candidates(path)) {
    let bytes = await read(at)
    if (bytes) return [at, bytes]
  }
  return null
}

let walk = (find: Find, strip?: Strip): Walk => async (read, entry) => {
  type Node = {
    at: string
    bytes: Uint8Array<ArrayBuffer>
    lex: Lexed | null
  }
  let load = async (path: string): Promise<Node | null> => {
    let hit = await find(read, path)
    if (!hit) return null
    let [at, bytes] = hit
    return {
      at,
      bytes,
      lex: script(at)
        ? await lexed(at, new TextDecoder().decode(bytes), strip)
        : null,
    }
  }
  let pending = [entry]
  let queued = new Set(pending)
  let loaded = new Map<string, PromiseSettledResult<Node | null>>()
  while (pending.length) {
    let batch = pending.splice(0, 16)
    let results = await Promise.allSettled(batch.map(load))
    for (let [i, result] of results.entries()) {
      let path = batch[i]
      loaded.set(path, result)
      if (result.status != 'fulfilled' || !result.value?.lex) continue
      let { at, lex } = result.value
      for (let { specifier } of lex.imports) {
        if (!relative(specifier)) continue
        let next = resolved(at, specifier)
        if (queued.has(next)) continue
        queued.add(next)
        pending.push(next)
      }
    }
  }
  let files = new Map<string, Uint8Array<ArrayBuffer>>()
  let texts = new Set<string>()
  let linked = new Set<string>()
  let named: string[] = []
  let started: [string, string][] = []
  let seen = new Set<string>()
  let visit = async (path: string): Promise<void> => {
    if (seen.has(path)) return
    seen.add(path)
    let result = loaded.get(path)
    if (result?.status == 'rejected') throw result.reason
    let hit = result?.value
    if (!hit || files.has(hit.at)) return
    let { at, bytes, lex } = hit
    files.set(at, bytes)
    if (!lex) return
    for (let { specifier, text } of lex.imports) {
      if (relative(specifier)) {
        let next = resolved(at, specifier)
        let found = loaded.get(next)
        if (found?.status == 'fulfilled' && found.value) {
          ;(text ? texts : linked).add(found.value.at)
        }
        await visit(next)
      } else if (!named.includes(specifier)) named.push(specifier)
    }
    for (let spec of lex.started.filter(relative)) started.push([at, spec])
  }
  await visit(entry)
  return { files, texts, linked, named, started }
}

/** What the runtime loads from `entry`: each specifier names a file exactly,
 * and only JavaScript is linked, so a TypeScript or JSX file is a leaf. */
export let modules: Walk = walk(exact)

/** What esbuild compiles from `entry`, reading TypeScript and JSX through
 * `strip`: an import may leave off the extension or name a directory's
 * index. */
export let sources = (strip: Strip): Walk => walk(loose, strip)
