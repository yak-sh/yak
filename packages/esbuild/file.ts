// One module compiled on its own (D-499): TypeScript and JSX stripped to the
// JavaScript a browser runs (./strip.ts `compiled`), every import kept as
// written and every line where it was, so a stack trace names the source's
// own line. A file compiles the same wherever it is and whichever app holds
// it, so its output is kept once, under the name `compiledName` gives it: the
// source's digest, what kind of file it is, the options, and the compiler's
// version. A file seen before, anywhere on the platform, costs a lookup.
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

/** The name a file's compiled output is kept under: one name for one output,
 * whichever app or path holds the source.
 *
 * ```ts
 * import { assertEquals, assertNotEquals } from '@std/assert'
 * assertEquals(await compiledName('a.ts', 'x'), await compiledName('b/c.ts', 'x'))
 * assertNotEquals(await compiledName('a.ts', 'x'), await compiledName('a.tsx', 'x'))
 * assertNotEquals(
 *   await compiledName('a.tsx', 'x'),
 *   await compiledName('a.tsx', 'x', { jsxImportSource: 'preact' }),
 * )
 * ```
 */
export let compiledName = async (
  path: string,
  source: string,
  { jsxImportSource = '' }: FileOptions = {},
): Promise<string> => {
  let kind = COMPILED.has(kindOf(path)) ? kindOf(path) : 'js'
  let said = `${COMPILER}\0${kind}\0${jsxImportSource}\0${source}`
  return hex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(said)),
  )
}

/** Where compiled output is kept: by name, written once, never changed. */
export type Keep = {
  has: (name: string) => Promise<boolean>
  put: (name: string, code: string) => Promise<void>
}

/** A file to compile, with its source. */
export type Source = { path: string; source: string }

/** Compiles one file (./strip.ts `compiled`, or a host that runs it). */
export type Compile = (
  path: string,
  source: string,
  options: FileOptions,
) => string | Promise<string>

/** Each file's compiled name, compiling and keeping only output nobody kept
 * before. `known` names output kept already (the release before's), taken at
 * its word; any other name costs one `has`, and a miss one compile and one
 * `put`. Six at once, as a Worker holds six connections. */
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
      let name = await compiledName(file.path, file.source, options)
      if (!known.has(name) && !await keep.has(name)) {
        await keep.put(name, await compile(file.path, file.source, options))
      }
      names.set(file.path, name)
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return names
}
