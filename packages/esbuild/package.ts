// A package compiled once for the whole platform (D-499): an npm package at
// an exact version, or a @yaks package at a published one, built into one
// module per export entry, with the files entries share split into chunks so
// each module the package holds has one instance whichever entries a page
// imports. Every import of another package, and of this one by its own name,
// stays bare as written: the import map of the page that loads it says where
// that is. So a package's bytes never depend on the app that uses it, or on
// the versions of what it imports, and one compile serves every app.
//
// Each emitted module is named for the package's key and its place in the
// build, `compiledName`'s kind of name: a key names one package version, built
// by one compiler, so a name is written once and never changes, and the
// chunks an entry imports are named before any of them is written.
import { parse } from 'es-module-lexer/js'
import { initSync, parse as cjs } from 'cjs-module-lexer'
import { isBuiltin } from 'node:module'
import { posix } from 'node:path'
import {
  bundle,
  type Options,
  packaged,
  type Source,
  typedName,
} from './bundle.ts'
import { COMPILER, Unexported } from './file.ts'
import { rewritten } from './link.ts'
import { packageOf } from './graph.ts'

/** A compiled package: each export entry's specifier and the module it is,
 * every module by its file name (`<name>.js`, kept and served as is), the
 * bare specifiers its modules import, which a page's map resolves, and what
 * each module imports statically (`links`): the package's other modules by
 * file name (`./<name>.js`), and bare specifiers, which a page preloads. */
export type Compiled = {
  entries: Record<string, string>
  modules: Record<string, string>
  imports: string[]
  links: Record<string, string[]>
}

let hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0'))
    .join('')
let sha256 = async (text: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

/** Each concrete browser export of an installed package, by specifier, as
 * the file it resolves to. Every one is an entry of the same splitting build,
 * which keeps one instance of each module whichever subpaths a page imports. */
export let exportsOf = (
  files: Source,
  name: string,
): Record<string, string> => {
  let pkg = JSON.parse(files.read(`node_modules/${name}/package.json`)!)
  let keys = typeof pkg.exports == 'object' && pkg.exports != null &&
      Object.keys(pkg.exports).some((key) => key.startsWith('.'))
    ? Object.keys(pkg.exports)
    : ['.']
  // Preact also exports SSR adapters whose optional renderer peer belongs to
  // server consumers. They cannot be entries of a browser build.
  if (name == 'preact') {
    keys = keys.filter((key) => !key.startsWith('./compat/server'))
  }
  if (name == 'react-dom') {
    keys = keys.filter((key) => !/^\.\/(?:server|static)\./.test(key))
  }
  let out: Record<string, string> = {}
  for (let key of keys.sort()) {
    // A pattern export names no one file, nor does a folder's (tslib's
    // `"./": "./"`); a page imports what it matches.
    if (key.includes('*') || key.endsWith('/')) continue
    let spec = key == '.' ? name : name + key.slice(1)
    let path = packaged(files, spec)
    if (path && !path.endsWith('.json')) out[spec] = path
  }
  return out
}

/** An ES module standing for a CommonJS file: its `module.exports` as the
 * default, and each name CommonJS assigns, including those it forwards from
 * the files it re-exports, by name, so `import { useState } from 'react'`
 * links. */
export let commonJS = (files: Source, path: string): string => {
  initSync()
  let names = new Set<string>()
  let seen = new Set<string>()
  let visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    let source = files.read(file)
    if (source == null) return
    let { exports, reexports } = cjs(source)
    for (let name of exports) {
      if (name != 'default' && name != '__esModule') names.add(name)
    }
    for (let next of reexports) {
      if (next.startsWith('.')) visit(posix.join(posix.dirname(file), next))
    }
  }
  visit(path)
  return [
    `import value from ${JSON.stringify('/' + path)}`,
    'export default value',
    ...[...names].sort().map((name, i) =>
      `let n${i} = value[${JSON.stringify(name)}]; export { n${i} as ${
        JSON.stringify(name)
      } }`
    ),
  ].join('\n')
}

// Whether a package file is CommonJS: `.cjs`, or JavaScript with no import
// or export in it that Node does not type as an ES module (a UMD script
// under `"type": "module"` is a module that exports nothing, as Node loads
// it). TypeScript is a module.
let isCommonJS = (files: Source, path: string) => {
  if (path.endsWith('.cjs')) return true
  if (!path.endsWith('.js') || typedName(files, path) != path) return false
  try {
    return !parse(files.read(path) ?? '')[3]
  } catch {
    return false // esbuild names the syntax error
  }
}

let SCRIPT = /\.[mc]?[jt]sx?$/

// CommonJS's `require` of another package, as a module of this build: the
// package imported bare, as an ES module would import it, which esbuild hands
// `require` as an object. Its default is what a CommonJS package compiles to
// (`commonJS`), its `module.exports`.
// The packages `name` depends on, by its package.json, whichever kind.
let dependsOn = (files: Source, name: string) => {
  let pkg = JSON.parse(files.read(`node_modules/${name}/package.json`)!)
  return new Set(
    ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((
      kind,
    ) => Object.keys(pkg[kind] ?? {})),
  )
}

let required = (spec: string) =>
  [
    `import * as m from ${JSON.stringify(spec)}`,
    `export * from ${JSON.stringify(spec)}`,
    'export default m.default',
  ].join('\n')

let REQUIRED = '__required/'
let ENTRY = '__entry/'

let production: Options = {
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
}

/** Compile the package `name`, installed in `files` under `node_modules/`,
 * as `key` names it (`preact@10.26.0`): its export entries, minified, for a
 * browser. `moved` is how a module that reads `import.meta.url` finds the
 * package's other files (./bundle.ts). With `subpath`, a specifier a pattern
 * export matches (`three/addons/controls/OrbitControls.js`), the build is of
 * that alone: the files it reaches are in it, and its imports of the
 * package's concrete exports stay bare. Throws esbuild's failure. */
export let packageModules = async (
  files: Source,
  name: string,
  key: string,
  { moved, subpath }: Pick<Options, 'moved'> & { subpath?: string } = {},
): Promise<Compiled> => {
  // A stylesheet entry is a file a page links, not a module.
  let concrete = Object.fromEntries(
    Object.entries(exportsOf(files, name)).filter(([, p]) => SCRIPT.test(p)),
  )
  let entries = concrete
  if (subpath) {
    let path = packaged(files, subpath)
    if (!path || !SCRIPT.test(path)) {
      throw new Unexported(`${subpath} names no module of ${name}`)
    }
    entries = { [subpath]: path }
  }
  let specs = Object.keys(entries).sort()
  // A package with no script entry (@types/geojson, only declarations, or a
  // stylesheet kit) is no module of a page's: there is nothing to build.
  if (!specs.length) return { entries: {}, modules: {}, imports: [], links: {} }
  let written: Record<string, string> = {}
  let points: Record<string, string> = {}
  specs.forEach((spec, i) => {
    let path = entries[spec]
    if (isCommonJS(files, path)) {
      path = `${ENTRY}${i}.js`
      written[path] = commonJS(files, entries[spec])
    }
    points[`entry-${i}`] = path
  })
  let source: Source = {
    read: (path) =>
      written[path] ??
        (path.startsWith(REQUIRED)
          ? required(path.slice(REQUIRED.length, -'.js'.length))
          : files.read(path)),
  }
  let needs = dependsOn(files, name)
  let built = await bundle(source, points, {
    ...production,
    moved,
    // A require of another package is an import of it. One of a Node
    // built-in the package does not depend on stays a call, which fails only
    // if it runs, as it would in a page (papaparse requires `stream` only to
    // read a Node stream): an import would have every page and worker that
    // loads the package load the built-in.
    alias: (spec, _, kind) => {
      let of = kind == 'require-call' && packageOf(spec)
      return of && (needs.has(of) || !isBuiltin(spec))
        ? `${REQUIRED}${spec}.js`
        : undefined
    },
    // Another package stays bare; so does this one by name, unless what it
    // names is no entry, which only this build can reach.
    external: (spec) => {
      let of = packageOf(spec)
      if (!of) return
      if (of != name || spec in concrete || !packaged(files, spec)) return spec
    },
  })
  let names = Object.fromEntries(
    await Promise.all(
      Object.keys(built.files).map(async (file) => {
        let ext = file.slice(file.lastIndexOf('.'))
        return [file, (await sha256(`${COMPILER}\0${key}\0${file}`)) + ext]
      }),
    ),
  )
  let modules: Record<string, string> = {}
  let imports = new Set<string>()
  let links: Record<string, string[]> = {}
  for (let [file, code] of Object.entries(built.files)) {
    if (!file.endsWith('.js')) {
      modules[names[file]] = code
      continue
    }
    modules[names[file]] = linked(code, names)
    let statics = new Set<string>()
    for (let { n, d } of parse(code)[0]) {
      if (!n) continue
      let bare = packageOf(n)
      if (bare) imports.add(n)
      // -1 is a static import; a dynamic one loads only when it runs.
      if (d != -1) continue
      let to = bare
        ? n
        : n.startsWith('./') && names[n.slice(2)]
        ? `./${names[n.slice(2)]}`
        : undefined
      if (to) statics.add(to)
    }
    links[names[file]] = [...statics].sort()
  }
  return {
    entries: Object.fromEntries(
      specs.map((spec, i) => [spec, names[`entry-${i}.js`]]),
    ),
    modules,
    imports: [...imports].sort(),
    links,
  }
}

// A module's imports of the build's other files, by the names they are kept
// under.
let linked = (code: string, names: Record<string, string>) =>
  rewritten(
    code,
    (n) =>
      n.startsWith('./') && names[n.slice(2)]
        ? `./${names[n.slice(2)]}`
        : undefined,
  )
