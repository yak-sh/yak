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

/** What the compile makes, as a number: output kept under another is made
 * again. Raise it whenever the same source would compile to other bytes. */
export let COMPILER = 1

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
      `${COMPILER}\0${kind}\0${jsxImportSource}\0${address}`,
    ),
  )
}

/** Where compiled output is kept: by name, written once, never changed. */
export type Keep = {
  has: (name: string) => Promise<boolean>
  put: (name: string, code: string) => Promise<void>
}

/** Where compiled modules are kept in a byte store, whichever host: every
 * app's, under one prefix, since a name is the same output in any of them. */
export let MODULES = 'modules/'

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
  { known = new Set<string>(), options = {} }: {
    known?: ReadonlySet<string>
    options?: FileOptions
  } = {},
): Promise<Map<string, string>> => {
  let names = new Map<string, string>()
  let queue = [...files]
  let work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      let name = await compiledName(file.path, file.address, options)
      if (!known.has(name) && !await keep.has(name)) {
        let source = await file.read()
        await keep.put(name, await compile(file.path, source, options))
      }
      names.set(file.path, name)
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return names
}
