// TypeScript and JSX read as the JavaScript they become, by sucrase: the
// module graph's (./graph.ts `Strip`), and each module compiled on its own
// (./file.ts), wherever a host can carry sucrase. It is its own export so a
// host that cannot afford its bytes (yaks.app's kernel, which compiles every
// module it uploads at each isolate's start) imports the graph without it and
// strips through a host that can.
import { parse } from 'es-module-lexer/js'
import { type Transform, transform } from 'sucrase'
import { type FileOptions, kindOf } from './file.ts'
import { attributesAt, type Strip } from './graph.ts'

// What each kind of file has stripped. JavaScript is returned as written.
let STRIP: Record<string, Transform[]> = {
  ts: ['typescript'],
  mts: ['typescript'],
  cts: ['typescript'],
  tsx: ['typescript', 'jsx'],
  jsx: ['jsx'],
}

// Where a module names a file of its app to import whole, by its type.
let JSON_FILE = /\.json(?:[?#].*)?$/
let CSS_FILE = /\.css(?:[?#].*)?$/

/** A module's imports of files no browser loads as written, as a bundle read
 * them: JSON imported with no attributes takes `type: 'json'`, and a
 * stylesheet imported for itself is left out, for the page to link.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   attributed("import d from './d.json'\nimport './a.css'\n" +
 *     "import e from './e.json' with { type: 'json' }\nimport 'x'"),
 *   "import d from './d.json' with { type: 'json' }\n\n" +
 *     "import e from './e.json' with { type: 'json' }\nimport 'x'",
 * )
 * let long = "import f from './f.json' with {\n  type: 'json',\n}"
 * assertEquals(attributed(long), long)
 * ```
 */
export let attributed = (code: string): string => {
  let imports
  try {
    imports = parse(code)[0]
  } catch {
    return code
  }
  let out = code
  for (let imported of [...imports].reverse()) {
    let { n, d, e, ss, se } = imported
    if (d != -1 || attributesAt(code, imported) != -1 || n == null) continue
    if (JSON_FILE.test(n)) {
      out = out.slice(0, e + 1) + " with { type: 'json' }" + out.slice(e + 1)
    } else if (CSS_FILE.test(n) && /^import\s*['"]/.test(code.slice(ss, se))) {
      out = out.slice(0, ss) + out.slice(se).replace(/^;/, '')
    }
  }
  return out
}

/** A module as a browser runs it: every import kept as written (only
 * `import type` and its kin go, and as `attributed` reads them), every line where
 * it was, and no syntax the runtime runs rewritten. JSX is automatic from
 * `jsxImportSource` where one is given. Throws a SyntaxError where the
 * source does not parse.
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
 * assertEquals(
 *   compiled('a.ts', "import { type T } from 't'\nimport { type U, u } from 'u'"),
 *   "\nimport { u } from 'u'",
 * )
 * ```
 */
export let compiled = (
  path: string,
  source: string,
  options: FileOptions = {},
): string => {
  let code = stripped(path, source, options)
  return attributed(
    STRIP[kindOf(path)]?.includes('typescript') ? elided(code) : code,
  )
}

// TypeScript's `import { type T } from 't'` with its types gone,
// `import { } from 't'`, would still have the browser load `t`: it goes too,
// as a bundle leaves it out, its lines kept.
let elided = (code: string): string => {
  let imports
  try {
    imports = parse(code)[0]
  } catch {
    return code
  }
  let out = code
  for (let { d, ss, se } of [...imports].reverse()) {
    let said = code.slice(ss, se)
    if (d != -1 || !/^(?:import|export)\s*\{\s*\}\s*from\b/.test(said)) continue
    out = out.slice(0, ss) + said.replace(/[^\n]/g, '') + out.slice(se)
  }
  return out
}

// A module as JavaScript, its imports as written.
let stripped = (
  path: string,
  source: string,
  { jsxImportSource }: FileOptions = {},
) => {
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
 * classic and its imports as written, for the walk, which reads only its
 * imports.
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
 * assertEquals(strip('a.ts', "import './a.css'"), "import './a.css'")
 * assertThrows(() => strip('a.ts', 'let n: = 1'), SyntaxError)
 * ```
 */
export let strip: Strip = (path, source) => stripped(path, source)
