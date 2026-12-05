// An app's own modules packed into a few (D-499's fallback, T-5738). A page
// of hashed modules goes live at once and loads every module it reaches
// beside its first, but hundreds of an app's own modules at once wait at the
// host's door; one pack of them is a few requests. A host packs after the
// release is live, never before, and the page switches to the pack once it
// is kept.
//
// A pack is what esbuild bundles from the page's roots over the modules as
// compiled (./file.ts), each already JavaScript. Every bare specifier stays
// bare, for the page's import map, so packages stay the platform's modules
// and the pack holds only the app's own code. Every file a pack writes is
// served at the app's root, so what a module imports that the pack does not
// hold (`./api/client.js`, a JSON file) is written by its path from there,
// and a module's `import.meta.url` becomes its own address there, as when it
// loaded alone. A module that computes a path it imports from, or reads
// `import.meta` beyond its URL, is not packed: its page keeps its modules.
import { parse } from 'es-module-lexer/js'
import { bundle, Stopped } from './bundle.ts'
import { moved, urlOf } from './platform.ts'
import { said } from './said.ts'

/** What a host posts to have a page's modules packed: its roots, each a
 * script's path from the app's root, and every module of the app by path,
 * compiled. */
export type PackJob = {
  pack: { roots: string[]; modules: Record<string, string> }
}

/** A pack: the file each root became, each file's text, and what each
 * imports statically, another of its files by `./<file>` or a bare
 * specifier, which a page preloads. */
export type Packed = {
  entries: Record<string, string>
  files: Record<string, string>
  links: Record<string, string[]>
}

/** Modules a pack would not load as they load alone. */
export class Unpackable extends Error {
  override name = 'Unpackable'
}

let RELATIVE = /^\.\.?\//
let META_URL = /^\s*\.\s*url\b/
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

// Every module the roots reach, by import or by `import()`, each with its
// `import.meta.url` read as its own address.
let reached = (roots: string[], modules: Record<string, string>) => {
  let seen = new Map<string, string>()
  let next = [...roots]
  while (next.length) {
    let path = next.pop()!
    if (seen.has(path) || !Object.hasOwn(modules, path)) continue
    let js = modules[path]
    let lexed
    try {
      lexed = parse(js)[0]
    } catch {
      throw new Unpackable(`${path} does not parse`)
    }
    for (let { n: spec, d, s, e } of lexed) {
      if (d == -2) {
        if (!META_URL.test(js.slice(e))) {
          throw new Unpackable(`${path} reads import.meta beyond its url`)
        }
      } else if (spec == null) {
        if (!ADDRESSED.test(js.slice(s, e))) {
          throw new Unpackable(`${path} imports a module it computes`)
        }
      } else if (RELATIVE.test(spec)) next.push(at(path, spec).path)
    }
    seen.set(path, moved(js, () => urlOf(`./${encodeURI(path)}`)))
  }
  return seen
}

// What each file imports statically: another of the pack's files, or a bare
// specifier.
let linksOf = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([file, js]) => {
      let out = new Set<string>()
      for (let { n: spec, d } of parse(js)[0]) {
        if (spec == null || d != -1) continue
        if (RELATIVE.test(spec)) {
          let to = spec.replace(/^\.\//, '')
          if (Object.hasOwn(files, to)) out.add(`./${to}`)
        } else if (!spec.startsWith('/') && !spec.includes(':')) out.add(spec)
      }
      return [file, [...out]]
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
 * assertEquals(/from ['"]preact['"]/.test(main), true)
 * assertEquals(main.includes('"./lib/n.ts"'), true)
 * assertEquals(links[entries['main.ts']], ['preact'])
 * ```
 */
export let packModules = async (
  { roots, modules }: PackJob['pack'],
): Promise<Packed> => {
  for (let root of roots) {
    if (!Object.hasOwn(modules, root)) {
      throw new Unpackable(`${root} is no module of the app`)
    }
  }
  let texts = reached(roots, modules)
  let names = Object.fromEntries(roots.map((root, i) => [`pack-${i}`, root]))
  // What esbuild refuses of the app's code it refuses every time: the
  // modules are not packed, and esbuild's lines say why.
  let built = await bundle(
    { read: (path) => texts.get(path) ?? null },
    names,
    {
      loader: 'js',
      external: (spec, importer) => {
        if (!RELATIVE.test(spec)) return spec
        let to = at(importer, spec)
        return texts.has(to.path) ? undefined : `./${to.written}`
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
  }
}
