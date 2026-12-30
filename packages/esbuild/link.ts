// A module graph linked for a place no import map reaches (D-499): a module
// worker, which a page's map never reaches, or a Worker's upload, whose
// modules find each other only by name. Each module's specifiers are written
// as the addresses its graph resolves them to, so the module as kept
// (./file.ts) runs there unchanged in meaning.
//
// A linked module is another module, kept under a name of its own. That name
// is its module's and what everything it reaches resolves to, so the same
// graph links to the same names in any app, and an edit renames only the
// modules that reach it. A package module that reaches no bare specifier
// needs no linking: it is itself.
import { type ImportSpecifier, parse } from 'es-module-lexer/js'
import type { Keep } from './file.ts'
import { attributesEnd, found, restarted, startsIn } from './graph.ts'
import { moved } from './module-url.ts'

// A module's imports as the lexer reads them; null when it does not parse.
// A `.js` file is kept as written (@yaks/esbuild/strip), so a person's
// syntax error reaches here, and only the compiler can say what it is.
let importsIn = (code: string): readonly ImportSpecifier[] | null => {
  try {
    return parse(code)[0]
  } catch {
    return null
  }
}

/** A module in a graph: an app's script by `./<path>` from the app's root,
 * or a package module by its address. */
export type Node = string

/** What each module's specifiers resolve to, by node: a specifier as written
 * and the node it names. A specifier missing from a module's entry is left as
 * written (`cloudflare:workers`, an address). */
export type Edges = Record<Node, Record<string, Node>>

/** Each literal specifier a module imports, statically or by `import()`, in
 * reading order. A module that does not parse imports nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   specifiersOf(
 *     "import a from './a.js'\nexport * from 'b'\n" +
 *       "let c = import('./c.js'), d = import(name)",
 *   ),
 *   ['./a.js', 'b', './c.js'],
 * )
 * assertEquals(specifiersOf("import a from './a.js'\nlet b = {"), [])
 * ```
 */
export let specifiersOf = (code: string): string[] =>
  (importsIn(code) ?? []).flatMap(({ n }) => n == null ? [] : [n])

/** `code` with each specifier `to` answers for written as its answer, and
 * every other one as it was.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   rewritten("import a from 'a'\nimport('./b.js')\nimport 'c'", (spec) =>
 *     spec == 'c' ? undefined : `/x/${spec}`),
 *   "import a from '/x/a'\nimport(\"/x/./b.js\")\nimport 'c'",
 * )
 * ```
 */
export let rewritten = (
  code: string,
  to: (spec: string) => string | undefined,
): string => {
  let out = '', at = 0
  for (let { n, s, e, d } of importsIn(code) ?? []) {
    let next = n == null ? undefined : to(n)
    if (next == null) continue
    // A dynamic import's span holds its quotes; a static one's does not.
    out += code.slice(at, s) + (d > -1 ? JSON.stringify(next) : next)
    at = e
  }
  return out + code.slice(at)
}

/** Whether a specifier is bare: no path and no scheme, so only a map or a
 * linker says what it names. */
export let bare = (spec: string): boolean =>
  !/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(spec)

let hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0'))
    .join('')
let sha256 = async (text: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

/** What linking makes, as a number: raise it whenever the same graph would
 * link to other bytes. */
export let LINKER = 2

/**
 * Each module `roots` reach, by node, and the name of it linked: a digest of
 * the module's own name (`nameOf`, the name its bytes are kept under) and of
 * everything it reaches, edges included. A module that must be linked is an
 * app's (`own`), one with a bare specifier, or one that reaches either; any
 * other keeps its own name. Cycles are named together, each member by the
 * whole cycle.
 *
 * ```ts
 * import { assertEquals, assertNotEquals } from '@std/assert'
 * let own = (node: string) => node.startsWith('./')
 * let edges = {
 *   './a.ts': { './b.ts': './b.ts', p: 'https://y/p.js' },
 *   './b.ts': {},
 *   'https://y/p.js': {},
 * }
 * let names = await linkNames(['./a.ts'], edges, (n) => n.length + n, own)
 * assertEquals(names.get('https://y/p.js'), '14https://y/p.js')
 * let moved = await linkNames(['./a.ts'], edges, (n) => n + '!', own)
 * assertNotEquals(names.get('./a.ts'), moved.get('./a.ts'))
 * ```
 */
export let linkNames = async (
  roots: Node[],
  edges: Edges,
  nameOf: (node: Node) => string,
  own: (node: Node) => boolean,
): Promise<Map<Node, string>> => {
  // Tarjan's components, each found after every component it reaches.
  let index = new Map<Node, number>()
  let low = new Map<Node, number>()
  let stack: Node[] = []
  let held = new Set<Node>()
  let components: Node[][] = []
  let componentOf = new Map<Node, number>()
  let visit = (node: Node) => {
    index.set(node, index.size)
    low.set(node, index.get(node)!)
    stack.push(node)
    held.add(node)
    for (let to of Object.values(edges[node] ?? {})) {
      if (!index.has(to)) {
        visit(to)
        low.set(node, Math.min(low.get(node)!, low.get(to)!))
      } else if (held.has(to)) {
        low.set(node, Math.min(low.get(node)!, index.get(to)!))
      }
    }
    if (low.get(node) != index.get(node)) return
    let members: Node[] = []
    for (let top = stack.pop()!;; top = stack.pop()!) {
      held.delete(top)
      members.push(top)
      componentOf.set(top, components.length)
      if (top == node) break
    }
    components.push(members.sort())
  }
  for (let root of roots) if (!index.has(root)) visit(root)
  let digests: string[] = []
  let linking: boolean[] = []
  let names = new Map<Node, string>()
  for (let [at, members] of components.entries()) {
    let outside = (to: Node) => componentOf.get(to) != at
    linking[at] = members.some((node) =>
      own(node) ||
      Object.entries(edges[node] ?? {}).some(([spec, to]) =>
        bare(spec) || outside(to) && linking[componentOf.get(to)!]
      )
    )
    digests[at] = await sha256(JSON.stringify([
      LINKER,
      members.map((node) => [
        node,
        nameOf(node),
        Object.entries(edges[node] ?? {}).sort(([a], [b]) => a < b ? -1 : 1)
          .map(([spec, to]) => [
            spec,
            to,
            outside(to) ? digests[componentOf.get(to)!] : '',
          ]),
      ]),
    ]))
    for (let node of members) {
      names.set(
        node,
        linking[at]
          ? await sha256(`${LINKER}\0${node}\0${digests[at]}`)
          : nameOf(node),
      )
    }
  }
  return names
}

// What a file imported with a type becomes in an upload, which links only
// modules: an ES module whose default is what the import reads.
let VALUES: Record<string, (text: string) => string> = {
  json: (text) => `export default ${text}`,
  text: (text) => `export default ${JSON.stringify(text)}`,
}

/** Link a browser's static imports of text to JavaScript modules of their
 * values. Other attributed imports retain their browser semantics. */
export let textImports = async (
  code: string,
  address: (spec: string) => string | undefined | Promise<string | undefined>,
): Promise<string | undefined> => {
  let out = '', at = 0
  let typed = false
  for (let imported of importsIn(code) ?? []) {
    let { n, s, d, at: attributes } = imported
    if (n == null || d != -1 || attributes?.length != 1) continue
    let [[key, type]] = attributes
    if (key != 'type' || type != 'text') continue
    let end = attributesEnd(code, imported)
    if (end < 0) continue
    typed = true
    let to = await address(n)
    if (to == null) continue
    out += code.slice(at, s - 1) + JSON.stringify(to)
    at = end
  }
  if (typed) return out + code.slice(at)
}

/** `code` with the attributes of its static imports dropped, and the type
 * each of those imports named (`json`, `text`), by specifier: the file it
 * names is uploaded as a module of that value. Null when an import names
 * another type, a dynamic import names any, or `code` does not parse.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   unattributed("import w from './w.json' with { type: 'json' }\nlet n = 1"),
 *   { code: "import w from './w.json'\nlet n = 1", typed: { './w.json': 'json' } },
 * )
 * assertEquals(
 *   unattributed("import t from './t.md' with {\n  type: 'text',\n}\nt"),
 *   { code: "import t from './t.md'\nt", typed: { './t.md': 'text' } },
 * )
 * assertEquals(unattributed("import a from './a.css' with { type: 'css' }"), null)
 * assertEquals(unattributed("import w from './w.js'\nlet n = {"), null)
 * ```
 */
export let unattributed = (
  code: string,
): { code: string; typed: Record<string, string> } | null => {
  let out = '', at = 0
  let typed: Record<string, string> = {}
  let imports = importsIn(code)
  if (!imports) return null
  for (let imported of imports) {
    let { n, e, d, at: said } = imported
    if (!said?.length) continue
    let type = said.find(([key]) => key == 'type')?.[1]
    let end = attributesEnd(code, imported)
    if (n == null || d != -1 || end < 0 || !type || !VALUES[type]) return null
    typed[n] = type
    // From after the specifier's closing quote through the attributes' brace.
    out += code.slice(at, e + 1)
    at = end
  }
  return { code: out + code.slice(at), typed }
}

/** The graph `roots` reach: each module's specifiers, as `specs` answers
 * them (from what a host kept before, or by reading the module), and what
 * each resolves to, as `resolve` says. A specifier it leaves undefined is
 * left as written and followed no further. */
export let graphOf = async (
  roots: Node[],
  specs: (node: Node) => Promise<string[]>,
  resolve: (from: Node, spec: string) => Node | undefined,
): Promise<{ edges: Edges; specs: Record<Node, string[]> }> => {
  let edges: Edges = {}
  let read: Record<Node, string[]> = {}
  let seen = new Set(roots)
  let next = [...seen]
  while (next.length) {
    let round = next
    next = []
    await Promise.all(round.map(async (node) => {
      let out: Record<string, Node> = {}
      for (let spec of read[node] = await specs(node)) {
        let to = resolve(node, spec)
        if (to == null) continue
        out[spec] = to
        if (!seen.has(to)) {
          seen.add(to)
          next.push(to)
        }
      }
      edges[node] = out
    }))
  }
  return { edges, specs: read }
}

/** Whether a node is one of the app's own files. */
export let own = (node: Node): boolean => node.startsWith('./')

// A specifier against a package module's address, in the address's form: a
// URL from a URL, a path from a path (a host serving on the page's origin).
let against = (from: string, spec: string) => {
  let to = new URL(spec, new URL(from, 'https://host.invalid/'))
  return /^[a-z][a-z0-9+.-]*:/i.test(from) ? to.href : to.pathname
}

/**
 * How a graph of an app's scripts and package modules resolves: from an app
 * script (`./<path>`), a relative specifier names the app's file `files`
 * holds as a compile finds it (./graph.ts `found`): the path itself, then
 * with an extension (`./lib/n` loads lib/n.ts), then its index file; from a package
 * module, a relative specifier is the address it makes. A bare one is what
 * `imports` names for it, from either.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let resolve = resolver(new Set(['a/b.ts', 'c.ts']), {
 *   p: 'https://y/__m/p.js',
 * })
 * assertEquals(resolve('./a/b.ts', '../c.ts'), './c.ts')
 * assertEquals(resolve('./a/b.ts', './nope.ts'), undefined)
 * assertEquals(resolve('./c.ts', './a/b'), './a/b.ts')
 * assertEquals(resolve('./a/b.ts', 'p'), 'https://y/__m/p.js')
 * assertEquals(resolve('https://y/__m/p.js', './q.js'), 'https://y/__m/q.js')
 * assertEquals(resolve('/__m/p.js', './q.js'), '/__m/q.js')
 * assertEquals(resolve('./c.ts', 'cloudflare:workers'), undefined)
 * ```
 */
export let resolver = (
  files: ReadonlySet<string>,
  imports: Readonly<Record<string, string>>,
) =>
(from: Node, spec: string): Node | undefined => {
  if (bare(spec)) {
    return Object.hasOwn(imports, spec) ? imports[spec] : undefined
  }
  if (!own(from)) {
    return spec.startsWith('.') ? against(from, spec) : undefined
  }
  if (!spec.startsWith('./') && !spec.startsWith('../')) return undefined
  let path = decodeURIComponent(
    new URL(spec, `https://app.invalid/${from.slice(2)}`).pathname.slice(1),
  )
  let at = found(path, (p) => files.has(p))
  return at == null ? undefined : `./${at}`
}

/** `to` as a relative specifier from `from`, both paths from one root.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(relativeTo('a/b.ts', 'a/c.ts'), './c.ts')
 * assertEquals(relativeTo('a/b/c.ts', '__m/x.js'), '../../__m/x.js')
 * assertEquals(relativeTo('w.ts', '__m/x.js'), './__m/x.js')
 * ```
 */
export let relativeTo = (from: string, to: string): string => {
  let at = from.split('/').slice(0, -1)
  let parts = to.split('/')
  let same = 0
  while (
    same < at.length && same < parts.length - 1 && at[same] == parts[same]
  ) same++
  let up = at.length - same
  return (up ? '../'.repeat(up) : './') + parts.slice(same).join('/')
}

/** Each of `nodes` written with its edges' addresses, as `address` names a
 * module to the module importing it. Six read at once. */
export let linkedTexts = async (
  nodes: Node[],
  edges: Edges,
  read: (node: Node) => Promise<string>,
  address: (from: Node, to: Node) => string,
): Promise<Map<Node, string>> => {
  let out = new Map<Node, string>()
  let queue = [...nodes]
  let work = async () => {
    for (let node = queue.shift(); node; node = queue.shift()) {
      let to = edges[node] ?? {}
      out.set(
        node,
        rewritten(
          await read(node),
          (spec) =>
            Object.hasOwn(to, spec) ? address(node, to[spec]) : undefined,
        ),
      )
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return out
}

/** How a release's module workers were linked, carried to the next release
 * so it reads only what changed. */
export type Linking = {
  /** Each worker's entry, by its path from the app's root, and the linked
   * module that is the worker. */
  workers: Record<string, string>
  /** What each script starts as a worker, by `./<path>`, for those that
   * start any. */
  starts: Record<string, string[]>
  /** Each module a worker reaches, by node, and its specifiers. */
  specs: Record<Node, string[]>
  /** Each linked module's name, by node. */
  linked: Record<Node, string>
  /** Each script that starts a worker, by its path from the app's root: its
   * compiled module's name, and the name of the same module naming each
   * worker by its linked module, which a page loads in its place. */
  starters?: Record<string, { compiled: string; named: string }>
}

/** A release's scripts as `linkWorkers` reads them. */
export type Release = {
  /** Each script by its path from the app's root, and its compiled module's
   * name (./file.ts). */
  modules: Readonly<Record<string, string>>
  /** What its pages' map names for bare specifiers. */
  imports: Readonly<Record<string, string>>
  linking?: Linking
}

// What a worker's specifier says after its path, put after the query naming
// its module: `?a=1#b` is `&a=1#b`.
let rest = (spec: string) => spec.replace(/^[^?#]*/, '').replace(/^\?/, '&')

/** A package module's name: its file's, as it is kept and served. */
export let stem = (address: Node): string =>
  address.slice(address.lastIndexOf('/') + 1).replace(/\.js$/, '')

/** Where the package module at `address` is served under another `name`. */
/// packageAt('https://y/__m/a.js', 'b') -> 'https://y/__m/b.js'
export let packageAt = (address: Node, name: string): string =>
  `${address.slice(0, address.lastIndexOf('/') + 1)}${name}.js`

/**
 * Each module worker a release's scripts start
 * (`new Worker(new URL('./grow.ts', import.meta.url))`), linked: no import
 * map reaches a worker, so every module it reaches is kept again with each
 * specifier written as the address the page's map would resolve it to, an
 * app's script at its own path with `?v=` naming its linked module, a
 * package module at its own address. So a worker imports what its page
 * can.
 *
 * What starts a worker names it the same way, by its linked module: a page's
 * script is kept again so (`Linking.starters`), its imports as they were. So
 * a page starts its own release's worker, never one a cache held at the
 * worker's bare address.
 *
 * What the release before (`previous`) linked is taken at its word: a
 * script whose module is the same starts and imports what it did, a package
 * module imports what it did, and a linked module it kept is not kept again.
 * Only the rest is read (`source`, a script's own text; `read`, a module's
 * compiled text by node), and only what nobody kept is written to `keep`,
 * which says where a node's linked module is kept: an app's apart from a
 * package's.
 */
export let linkWorkers = async (
  release: Release,
  { source, read, keep, previous }: {
    source: (path: string) => Promise<string>
    read: (node: Node, name: string) => Promise<string>
    keep: (node: Node) => Keep
    previous?: Release | null
  },
): Promise<Linking> => {
  let { modules, imports } = release
  let was = previous?.linking
  let same = (path: string) =>
    !!previous && previous.modules[path] == modules[path]
  let scripts = Object.keys(modules)
  let starts: Linking['starts'] = {}
  await Promise.all(scripts.map(async (path) => {
    let known = was && same(path) ? was.starts[`./${path}`] ?? [] : undefined
    let found = known ?? startsIn(await source(path))
    if (found.length) starts[`./${path}`] = found
  }))
  let resolve = resolver(new Set(scripts), imports)
  let entries = [
    ...new Set(
      Object.entries(starts).flatMap(([from, specs]) =>
        specs.flatMap((spec) => {
          let to = resolve(from, spec)
          return to && own(to) ? [to] : []
        })
      ),
    ),
  ].sort()
  if (!entries.length) return { workers: {}, starts, specs: {}, linked: {} }
  let texts = new Map<Node, string>()
  let nameOf = (node: Node) => own(node) ? modules[node.slice(2)] : stem(node)
  let text = async (node: Node) => {
    let got = texts.get(node)
    if (got == null) texts.set(node, got = await read(node, nameOf(node)))
    return got
  }
  let { edges, specs } = await graphOf(entries, async (node) => {
    let kept = was?.specs[node]
    let imported = kept && (!own(node) || same(node.slice(2)))
      ? kept
      : specifiersOf(await text(node))
    // A worker this one starts is named in it too, so it is an edge.
    return [...new Set([...imported, ...starts[node] ?? []])]
  }, resolve)
  let names = await linkNames(entries, edges, nameOf, own)
  let linked: Linking['linked'] = {}
  for (let [node, name] of names) {
    if (own(node) || name != nameOf(node)) linked[node] = name
  }
  let held = new Set(Object.values(was?.linked ?? {}))
  let missing = (await Promise.all(
    Object.entries(linked).map(async ([node, name]) =>
      held.has(name) || await keep(node).has(name) ? [] : [node]
    ),
  )).flat()
  let address = (from: Node, to: Node) => {
    let name = names.get(to)!
    return own(to)
      ? `${relativeTo(from.slice(2), to.slice(2))}?v=${name}`
      : packageAt(to, name)
  }
  // Where `from` starts the worker it names `spec`: its linked module.
  let startAt = (from: Node, spec: string) => {
    let to = resolve(from, spec)
    if (!to || !own(to)) return undefined
    let path = relativeTo(from.slice(2), to.slice(2))
      .split('/').map(encodeURIComponent).join('/')
    return `${path}?v=${linked[to]}${rest(spec)}`
  }
  let written = await linkedTexts(missing, edges, text, address)
  await Promise.all(
    [...written].map(([node, code]) =>
      keep(node).put(
        linked[node],
        restarted(code, (spec) => startAt(node, spec)),
      )
    ),
  )
  let starters: NonNullable<Linking['starters']> = {}
  await Promise.all(
    Object.entries(starts).map(async ([node, specs]) => {
      let at = specs.map((spec) => startAt(node, spec))
      if (at.every((to) => to == null)) return
      let path = node.slice(2), compiled = modules[path]
      let named = await sha256(
        JSON.stringify([LINKER, 'starts', compiled, specs, at]),
      )
      starters[path] = { compiled, named }
      if (was?.starters?.[path]?.named == named) return
      if (await keep(node).has(named)) return
      await keep(node).put(
        named,
        restarted(await text(node), (spec) => startAt(node, spec)),
      )
    }),
  )
  return {
    workers: Object.fromEntries(
      entries.map((node) => [node.slice(2), linked[node]]),
    ),
    starts,
    specs,
    linked,
    starters,
  }
}

let TYPED = /\.(?:ts|tsx|jsx|mts|cts)$/

/** Give an uploaded package module its served URL so it can find resources
 * beside it. A Worker's upload does not supply a URL. Leave malformed
 * JavaScript to the compiler or runtime to diagnose. */
export let located = (code: string, url: string): string => {
  try {
    return moved(code, () => JSON.stringify(url))
  } catch {
    return code
  }
}

/** Where a Worker's upload keeps a package module: under one folder, by its
 * file's name, so its imports of its own package's modules resolve as
 * written. */
export let UPLOADED = '__m/'

/** A Worker's upload: each module by its name, as JavaScript, and each file
 * a module imports as it is (`.wasm`, `.txt`) by its path, to read raw. */
export type Upload = {
  modules: { name: string; code: string }[]
  carry: string[]
}

/**
 * The modules a Worker's server source (`main`, a path from the app's root)
 * reaches, compiled one file at a time and linked by name (T-5555): an app's
 * script under its own path, a package module under `UPLOADED`, every
 * specifier written as the name it links to, since an upload has no map.
 * `files` is every file the app holds; `read` is a module's compiled text,
 * by node and name, as `linkWorkers` reads it, and `source` a file's own
 * text, for a JSON or text file a module imports with its type, which uploads
 * as a module of its value. `packaged` is the same for a package's file
 * (`@yaks/ui/base.css`), by its specifier, undefined where the host holds no
 * text of it; it uploads under `UPLOADED` at that specifier.
 *
 * Undefined when nothing reached is TypeScript or JSX, no package is
 * imported and no file is imported with its type: the source uploads as
 * written, where a file's type is its extension's, so an `.html` imported as
 * text would arrive as bytes. Null when the compiler must build
 * it: a module that does not parse, whose error only the compiler can say,
 * an import with a type other than `json` or `text`, a package file imported
 * with its type that `packaged` has no text of, or a static import of a
 * bare specifier neither the map nor the runtime (`node:`, `cloudflare:`)
 * names. A dynamic one is left as written, failing only if it
 * runs, as it would in a page.
 */
export let serverUpload = async (
  main: string,
  release: Release,
  files: ReadonlySet<string>,
  read: (node: Node, name: string) => Promise<string>,
  source: (path: string) => Promise<string>,
  packaged: (spec: string) => Promise<string | undefined> = () =>
    Promise.resolve(undefined),
): Promise<Upload | null | undefined> => {
  let { modules, imports } = release
  let nameOf = (node: Node) => own(node) ? modules[node.slice(2)] : stem(node)
  let resolve = resolver(files, imports)
  let texts = new Map<Node, string>()
  let values = new Map<Node, string>()
  // A package file imported with its type is a value, its node its
  // specifier, which no map names and no module is read for.
  let valued = (from: Node, spec: string) =>
    bare(spec) && values.has(spec) ? spec : resolve(from, spec)
  let refused = false
  let { edges } = await graphOf([`./${main}`], async (node) => {
    if (bare(node) || own(node) && !modules[node.slice(2)]) return []
    let plain = unattributed(await read(node, nameOf(node)))
    if (!plain) {
      refused = true
      return []
    }
    texts.set(node, plain.code)
    for (let [spec, type] of Object.entries(plain.typed)) {
      let to = bare(spec) ? spec : resolve(node, spec)
      if (to && (own(to) || bare(to))) values.set(to, type)
      else refused = true
    }
    let found = importsIn(plain.code) ?? []
    if (
      found.some(({ n, d }) =>
        n != null && d == -1 && bare(n) && !Object.hasOwn(imports, n) &&
        !Object.hasOwn(plain.typed, n)
      )
    ) refused = true
    return found.flatMap(({ n }) => n == null ? [] : [n])
  }, valued)
  if (refused) return null
  let held = await Promise.all(
    [...values].map(async ([node, type]) => {
      let text = own(node) ? await source(node.slice(2)) : await packaged(node)
      if (text != null) texts.set(node, VALUES[type](text))
      return text != null
    }),
  )
  if (held.includes(false)) return null
  let nodes = Object.keys(edges)
  if (!values.size && !nodes.some((node) => !own(node) || TYPED.test(node))) {
    return undefined
  }
  let named = (node: Node) =>
    own(node)
      ? node.slice(2)
      : UPLOADED + (bare(node) ? node : node.slice(node.lastIndexOf('/') + 1))
  let linked = nodes.filter((node) => texts.has(node) && !values.has(node))
  let written = await linkedTexts(
    linked,
    edges,
    (node) => Promise.resolve(texts.get(node)!),
    (from, to) => relativeTo(named(from), named(to)),
  )
  return {
    // A Worker gives a module no `import.meta.url`: a package module's is
    // its address, where the files it reads beside it are served.
    modules: [
      ...linked.map((node) => ({
        name: named(node),
        code: own(node)
          ? written.get(node)!
          : located(written.get(node)!, node),
      })),
      ...[...values.keys()].map((node) => ({
        name: named(node),
        code: texts.get(node)!,
      })),
    ],
    carry: nodes.filter((node) => !texts.has(node)).map((node) =>
      node.slice(2)
    ),
  }
}
