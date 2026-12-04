// TypeScript and JSX read as the JavaScript they become, by sucrase: the
// module graph's (./graph.ts `Strip`), and each module compiled on its own
// (./file.ts), wherever a host can carry sucrase. It is its own export so a
// host that cannot afford its bytes (yaks.app's kernel, which compiles every
// module it uploads at each isolate's start) imports the graph without it and
// strips through a host that can.
import { type Transform, transform } from 'sucrase'
import { type FileOptions, kindOf } from './file.ts'
import type { Strip } from './graph.ts'

// What each kind of file has stripped. JavaScript is returned as written.
let STRIP: Record<string, Transform[]> = {
  ts: ['typescript'],
  mts: ['typescript'],
  cts: ['typescript'],
  tsx: ['typescript', 'jsx'],
  jsx: ['jsx'],
}

/** A module as a browser runs it: every import kept as written (only
 * `import type` and its kin go), every line where it was, and no syntax the
 * runtime runs rewritten. JSX is automatic from `jsxImportSource` where one
 * is given. Throws a SyntaxError where the source does not parse.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   compiled('a.tsx', "import type { T } from 't'\nlet n: T = <b />", {
 *     jsxImportSource: 'preact',
 *   }),
 *   'import {jsx as _jsx} from "preact/jsx-runtime";\n' +
 *     "let n = _jsx('b', {} )",
 * )
 * ```
 */
export let compiled = (
  path: string,
  source: string,
  { jsxImportSource }: FileOptions = {},
): string => {
  let transforms = STRIP[kindOf(path)]
  if (!transforms) return source
  return transform(source, {
    transforms,
    keepUnusedImports: true,
    disableESTransforms: true,
    production: true,
    ...jsxImportSource
      ? { jsxRuntime: 'automatic' as const, jsxImportSource }
      : {},
  }).code
}

/** A module's source as JavaScript, by what its path says it is, its JSX
 * classic, for the walk, which reads only its imports.
 *
 * ```ts
 * import { assertEquals, assertThrows } from '@std/assert'
 * assertEquals(
 *   strip('a.tsx', "import type { T } from 't'\nimport u from 'u'\n" +
 *     'let n: number = a?.b ?? 1\nlet b = <b />'),
 *   "\nimport u from 'u'\nlet n = a?.b ?? 1\n" +
 *     "let b = React.createElement('b', null )",
 * )
 * assertEquals(strip('a.js', 'let n: = 1'), 'let n: = 1')
 * assertThrows(() => strip('a.ts', 'let n: = 1'), SyntaxError)
 * ```
 */
export let strip: Strip = (path, source) => compiled(path, source)
