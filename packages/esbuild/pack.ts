// A page's modules packed into a few (D-499's fallback, T-5738, T-5647). A
// page of hashed modules goes live at once and loads every module it reaches
// beside its first, but hundreds of modules at once wait at the host's door,
// and a package's entries cannot shed what the page never uses; one pack is a
// few requests, tree-shaken. A host packs after the release is live, never
// before, and the page switches to the pack once it is kept.
//
// A pack is what esbuild bundles from the page's roots over the modules as
// compiled (./file.ts), each already JavaScript: the app's own, and the
// package modules its import map names (`imports`, a bare specifier to an
// address, and `packages`, each module's text by its address). A bare
// specifier the map does not name, or names a module not given, stays bare
// for the page's map. Every file a pack writes is served at the app's root,
// so what an app's module imports that the pack does not hold
// (`./api/client.js`, a JSON file) is written by its path from there, and a
// module's `import.meta.url` becomes its own address, as when it loaded
// alone. A module that computes a path it imports from, or reads
// `import.meta` beyond its URL, is not packed: its page keeps its modules.
import { parse } from 'es-module-lexer/js'
import { bundle, Stopped } from './bundle.ts'
import { loadsAnything } from './file.ts'
import { found } from './graph.ts'
import { metaURLAt, moved } from './module-url.ts'
import { urlOf } from './platform.ts'
import { said } from './said.ts'

/** What a host posts to have a page's modules packed: its roots, each a
 * script's path from the app's root, and every module of the app by path,
 * compiled. */
export type PackJob = {
  pack: {
    roots: string[]
    modules: Record<string, string>
    packages?: Record<string, string>
    imports?: Record<string, string>
  }
}

/** A pack: the file each root became, each file's text, what each imports
 * statically, another of its files by `./<file>`, a JSON file of the app's by
 * its path or a bare specifier, which a page preloads, and what else it may
 * load (`laterOf`). */
export type Packed = {
  entries: Record<string, string>
  files: Record<string, string>
  links: Record<string, string[]>
  later?: Record<string, string[]>
}

/** Modules a pack would not load as they load alone. */
export class Unpackable extends Error {
  override name = 'Unpackable'
}

let RELATIVE = /^\.\.?\//
// An import() of a URL it makes whole, which means the same from a pack:
// against the page (`document.baseURI`), or the module's own address, which
// `import.meta.url` still is. Any other computed specifier may be a path
// from the module, which a pack moves.
let ADDRESSED = /^\s*new\s+URL\s*\(/

// Where `spec`, imported by the module at `path`, is: its path from the
// app's root as written in a URL, and decoded, as a module is keyed.
let at = (path: string, spec: string) => {
  let url = new URL(spec, `https://app.invalid/${path}`)
  return {
    written: url.pathname.slice(1) + url.search,
    path: decodeURIComponent(url.pathname.slice(1)),
  }
}

// Where a package module is read in a pack, beside the app's paths: by its
// file under `__m/`, so its imports of its package's other modules, written
// `./<file>`, resolve beside it.
let PACKAGE = '__m/'
let packageKey = (address: string) =>
  PACKAGE + address.slice(address.lastIndexOf('/') + 1)

// `spec` from a package module's address, which is a whole URL or, on the
// page's own origin, a path from its root.
let beside = (address: string, spec: string) => {
  let url = new URL(spec, new URL(address, 'https://origin.invalid'))
  return url.origin == 'https://origin.invalid'
    ? url.pathname + url.search
    : url.href
}

// Modules read by an earlier pack, the last used last: an edit changes a few
// of the hundreds a page reaches, and the rest are not parsed again.
type Read = {
  js: string
  address?: string
  lexed: ReturnType<typeof parse>[0]
  text: string
}
let HELD = 4096
let reads = new Map<string, Read>()
let readOf = (path: string, js: string, address?: string): Read => {
  let had = reads.get(path)
  if (had?.js != js || had.address != address) {
    let lexed
    try {
      lexed = parse(js)[0]
    } catch {
      throw new Unpackable(`${path} does not parse`)
    }
    had = {
      js,
      address,
      lexed,
      text: moved(js, () => urlOf(address ?? `./${encodeURI(path)}`)),
    }
  }
  reads.delete(path)
  reads.set(path, had)
  if (reads.size > HELD) reads.delete(reads.keys().next().value!)
  return had
}

// Every module the roots reach, by import or by `import()`, each with its
// `import.meta.url` read as its own address: an app's module by its path,
// and a package module by the address the map names.
let reached = (
  roots: string[],
  modules: Record<string, string>,
  packages: Record<string, string>,
  imports: Record<string, string>,
) => {
  let addresses = new Map(
    Object.keys(packages).map((address) => [packageKey(address), address]),
  )
  let textOf = (key: string) =>
    addresses.has(key)
      ? packages[addresses.get(key)!]
      : Object.hasOwn(modules, key) && !key.startsWith(PACKAGE)
      ? modules[key]
      : null
  let seen = new Map<string, string>()
  let anything = false
  let next = [...roots]
  while (next.length) {
    let path = next.pop()!
    let js = seen.has(path) ? null : textOf(path)
    if (js == null) continue
    let { lexed, text } = readOf(path, js, addresses.get(path))
    for (let { n: spec, d, s, e } of lexed) {
      if (d == -2) {
        if (!metaURLAt(js, e)) {
          throw new Unpackable(`${path} reads import.meta beyond its url`)
        }
      } else if (spec == null) {
        // A package's modules import bare or whole URLs, never a path from
        // their own (@yaks/esbuild/package), so what one computes means the
        // same from a pack.
        if (!addresses.has(path) && !ADDRESSED.test(js.slice(s, e))) {
          throw new Unpackable(`${path} imports a module it computes`)
        }
        anything ||= !addresses.has(path) &&
          loadsAnything(js.slice(s, e), Object.keys(modules))
      } else if (RELATIVE.test(spec)) {
        let to = at(path, spec).path
        next.push(found(to, (p) => textOf(p) != null) ?? to)
      } else if (Object.hasOwn(imports, spec)) {
        next.push(packageKey(imports[spec]))
      }
    }
    seen.set(path, text)
  }
  return { texts: seen, addresses, anything }
}

// What each file imports statically: another of the pack's files, a JSON file
// the app serves, or a bare specifier.
let linksOf = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([file, js]) => {
      let out = new Set<string>()
      for (let { n: spec, d, at: attributes } of parse(js)[0]) {
        if (spec == null || d != -1) continue
        if (RELATIVE.test(spec)) {
          let to = spec.replace(/^\.\//, '')
          let json = attributes?.some(([k, v]) => k == 'type' && v == 'json')
          if (Object.hasOwn(files, to)) out.add(`./${to}`)
          else if (json && !/[?#]/.test(to)) {
            out.add(`./${decodeURIComponent(to)}`)
          }
        } else if (!spec.startsWith('/') && !spec.includes(':')) out.add(spec)
      }
      return [file, [...out]]
    }),
  )

// What each file may load beside its static links, where it may load any:
// another of the pack's files or a bare specifier by `import()`, an address
// from the origin's root as written, and `*` for a computed specifier where
// one of the app's own modules may load `anything` (./file.ts `scriptLater`).
// What a package computes adds nothing, packed or not (`packageLater`): its
// loader (@yaks/fp/imports) is in most packs, and would name every package.
let laterOf = (files: Record<string, string>, anything: boolean) =>
  Object.fromEntries(
    Object.entries(files).flatMap(([file, js]) => {
      let out = new Set<string>()
      for (let { n: spec, d } of parse(js)[0]) {
        if (d == -2) continue
        if (spec == null) {
          if (d > -1 && anything) out.add('*')
        } else if (spec.startsWith('/') && !spec.startsWith('//')) {
          out.add(spec)
        } else if (d == -1 || spec.includes(':')) continue
        else if (RELATIVE.test(spec)) {
          let to = spec.replace(/^\.\//, '')
          if (Object.hasOwn(files, to)) out.add(`./${to}`)
        } else out.add(spec)
      }
      return out.size ? [[file, [...out]]] : []
    }),
  )

/** The modules `roots` reach, packed: one file a root, and chunks the roots
 * share. Throws {@link Unpackable} for modules that would not load packed
 * as they load alone or that esbuild refuses, and for a root no module is;
 * `Stopped` when esbuild's process ended under it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { entries, files, links } = await packModules({
 *   roots: ['main.ts'],
 *   modules: {
 *     'main.ts': "import { n } from './lib/n.ts'\n" +
 *       "import { h } from 'preact'\nexport let x = h(n)",
 *     'lib/n.ts': 'export let n = new URL("./a.png", import.meta.url).href',
 *   },
 * })
 * let main = files[entries['main.ts']]
 * assertEquals(/from\s*['"]preact['"]/.test(main), true)
 * assertEquals(main.includes('"./lib/n.ts"'), true)
 * assertEquals(links[entries['main.ts']], ['preact'])
 * ```
 */
export let packModules = async (
  { roots, modules, packages = {}, imports = {} }: PackJob['pack'],
): Promise<Packed> => {
  for (let root of roots) {
    if (!Object.hasOwn(modules, root)) {
      throw new Unpackable(`${root} is no module of the app`)
    }
  }
  let { texts, addresses, anything } = reached(
    roots,
    modules,
    packages,
    imports,
  )
  let names = Object.fromEntries(roots.map((root, i) => [`pack-${i}`, root]))
  // What esbuild refuses of the app's code it refuses every time: the
  // modules are not packed, and esbuild's lines say why.
  let built = await bundle(
    { read: (path) => texts.get(path) ?? null },
    names,
    {
      loader: 'js',
      // As a page's bundle was built (./compile.ts).
      minify: true,
      keep: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      alias: (spec) => {
        let key = !RELATIVE.test(spec) && Object.hasOwn(imports, spec) &&
          packageKey(imports[spec])
        return key && texts.has(key) ? key : undefined
      },
      external: (spec, importer) => {
        if (!RELATIVE.test(spec)) return spec
        let to = at(importer, spec)
        if (found(to.path, (p) => texts.has(p))) return undefined
        // A package's file the pack does not hold, at its own address.
        let address = addresses.get(importer)
        return address ? beside(address, spec) : `./${to.written}`
      },
    },
  ).catch((e) => {
    throw e instanceof Stopped ? e : new Unpackable(said(e).join('\n'))
  })
  return {
    entries: Object.fromEntries(
      Object.entries(names).map(([name, root]) => [root, `${name}.js`]),
    ),
    files: built.files,
    links: linksOf(built.files),
    later: laterOf(built.files, anything),
  }
}
