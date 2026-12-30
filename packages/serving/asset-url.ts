// A release's browser address: local static references in its page and the
// versioned path that resolves them belong to the same mount. Which release
// an address names is @yaks/platform/versions' (`releaseId`, `assetPath`).
import {
  type Assets,
  encoded,
  IMPORTS,
  type Pack,
  type Packing,
} from '@yaks/platform/fingerprint'
import { commandRef, type RefusalText, refusalWords } from '@yaks/tools/errors'
import { esc } from '@yaks/html/escape'
import { installFile } from './install-icons.ts'
import type { LinkRewriter } from './page-links.ts'
import { heldIn, moduleHref, queried } from '@yaks/esbuild/file'
import { script } from '@yaks/platform/file-rules'
import { parse as lex } from 'es-module-lexer/js'
import { cssUrls } from '@yaks/platform/css-urls'
import { JOINED } from '@yaks/platform/joined-sheets'
import { reached } from '@yaks/esbuild/file'

/** Where a release asset's reference to the app's API belongs. A release
 * holds the app's files and never its API, but a module's `./api/client.js`
 * resolves against the module's own address, below the release. The answer
 * climbs back out relatively, so it keeps whatever mount the browser asked
 * through: a prefix, a front page's root, a sandbox's token. */
export let apiOut = (asset: string): string | null =>
  asset.startsWith('/api/')
    ? '../'.repeat(asset.split('/').length) + asset.slice('/api/'.length)
    : null

/** Point a local static reference at its release without moving navigation.
 * `base` is where the page resolves it from: the mount, or the page's own
 * folder under it. */
let localAsset = (
  ref: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean,
  base = mount,
) => {
  if (!ref || ref.startsWith('#')) return null
  let from = new URL(base, 'https://app.invalid')
  let url
  try {
    url = new URL(ref, from)
  } catch {
    return null
  }
  if (
    url.origin != from.origin || url.username || url.password ||
    url.pathname.startsWith('//')
  ) return null
  if (reserved(url.pathname)) return null
  let path = url.pathname.startsWith(mount)
    ? url.pathname.slice(mount.length)
    : url.pathname.startsWith(bare)
    ? url.pathname.slice(bare.length)
    : null
  // Install artwork belongs to the platform's own routes at the app's
  // address, including the icon drawn from a release's artwork.
  return path == null || path.startsWith('api/') || path.startsWith('~') ||
      path == 'icon.png' || installFile('/' + path)
    ? null
    : { path, url }
}

/** `assets` as one page reads them with its pack (./hashed.ts `packFor`),
 * which its scripts load in place of their own modules. */
export let withPack = (assets: Assets, pack: Packing | null): Assets =>
  pack && 'files' in pack && assets[IMPORTS]
    ? { ...assets, [IMPORTS]: { ...assets[IMPORTS], pack } }
    : assets

// Where the script at `path`, whose own address is `at`, loads as its
// compiled module: named, with the batch its release keeps it in.
let compiledAt = (at: string, path: string, assets: Assets) =>
  moduleHref(at, heldIn(assets[IMPORTS]?.batches, assets[path].module!))

// Where the page's pack (fingerprint.ts `Pack`) serves the script at
// `path`, or null where it holds none: a file at the app's root, named.
let packedAt = (mount: string, path: string, assets: Assets) => {
  let pack = assets[IMPORTS]?.pack
  let file = pack && Object.hasOwn(pack.entries, path) && pack.entries[path]
  return file ? `${mount}${file}?v=${pack!.files[file]}` : null
}

let versioned = (
  mount: string,
  release: string,
  found: NonNullable<ReturnType<typeof localAsset>>,
  assets: Assets = {},
) => {
  let { path, url } = found
  // An address naming its compiled module (`compiledAt`) is where it loads:
  // its path is no file of the release, or another script's.
  if (
    assets[IMPORTS] && script.test(decoded(path)) && queried(url.searchParams)
  ) return url.pathname + url.search + url.hash
  // A pack's file is served at the app's root, under its own name.
  let pack = assets[IMPORTS]?.pack
  if (pack && Object.hasOwn(pack.files, decoded(path))) {
    return `${mount}${path}?v=${pack.files[decoded(path)]}${url.hash}`
  }
  let asset = Object.hasOwn(assets, decoded(path)) && assets[decoded(path)]
  // A compiled module loads beside its own path, so what it imports as written
  // resolves beside it, and the page's map names each (`imported`), unless
  // the page's pack holds it.
  if (asset && asset.module) {
    return `${
      packedAt(mount, decoded(path), assets) ??
        compiledAt(`${mount}${path}`, decoded(path), assets)
    }${url.hash}`
  }
  let sha = asset && asset.sha
  return `${mount}api/assets/${sha || release}/${path}${url.search}${url.hash}`
}

/** Point a local static reference at its release. `holds` says whether the
 * release holds a file at a served path (decoded): a file page belongs to its
 * release, so it holds everything the page names, but a worker's page or
 * stylesheet names addresses the worker may answer itself, and only the
 * release's own files move. */
/// assetUrl('/desk/_web/install/favicon.png?v=1', '/desk/', '/desk/', 'v1') -> '/desk/_web/install/favicon.png?v=1'
export let assetUrl = (
  ref: string,
  mount: string,
  bare: string,
  release: string,
  reserved: (path: string) => boolean = () => false,
  base: string = mount,
  holds: (path: string) => boolean = () => true,
  assets: Assets = {},
): string => {
  let found = localAsset(ref, mount, bare, reserved, base)
  return found &&
      (Object.hasOwn(assets, decoded(found.path)) ||
        /\.[a-z0-9]+$/i.test(found.path)) &&
      !/\.html?$/i.test(found.path) && holds(decoded(found.path))
    ? versioned(mount, release, found, assets)
    : ref
}

let decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

// A path as a URL a stylesheet's `@import` resolves to spells it, so a preload
// and the import it is for ask for one address.
let spelled = (path: string) =>
  encodeURI(path).replace(/[?#]/g, encodeURIComponent)

/** Every stylesheet the one at `ref` imports from its release, at any depth,
 * by the address its `@import` asks for. A browser finds an import only once
 * the sheet naming it has arrived, a round trip for each level, so a page
 * preloads them all beside the sheet. The sheets themselves are as written:
 * their order, layers and conditions hold. The release's index already says
 * what each links, so nothing is read; one from before it did names none.
 * The index keeps no query, so an import written with one loads as it did,
 * its preload unused; a sheet from another origin is never named. */
export let sheetImports = (
  ref: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean = () => false,
  base: string = mount,
  holds: (path: string) => boolean = () => true,
  assets: Assets = {},
): string[] => {
  let found = localAsset(ref, mount, bare, reserved, base)
  let root = found && decoded(found.path)
  if (!root || !holds(root)) return []
  let sheet = (path: string) =>
    Object.hasOwn(assets, path) && assets[path].type.startsWith('text/css')
  let seen = new Set([root].filter(sheet))
  for (let path of seen) {
    for (let to of assets[path].links ?? []) if (sheet(to)) seen.add(to)
  }
  seen.delete(root)
  return [...seen].map((path) =>
    `${mount}api/assets/${assets[path].sha}/${spelled(path)}`
  )
}

/** Where the sheet at `ref` is kept joined with all it imports
 * (@yaks/platform/joined-sheets), or null where its release has none. */
export let sheetJoined = (
  ref: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean = () => false,
  base: string = mount,
  holds: (path: string) => boolean = () => true,
  assets: Assets = {},
): string | null => {
  let found = localAsset(ref, mount, bare, reserved, base)
  let path = found && decoded(found.path)
  let at = JOINED + path
  return path && holds(path) && Object.hasOwn(assets, at)
    ? `${mount}api/assets/${assets[at].sha}/${spelled(at)}${found!.url.search}${
      found!.url.hash
    }`
    : null
}

let ADDRESS = /^(?:\/|\.\.?\/)/

let mapUrl = (
  ref: string,
  mount: string,
  bare: string,
  release: string,
  reserved: (path: string) => boolean,
  base: string,
  assets: Assets,
) => {
  if (!ADDRESS.test(ref)) return ref
  let found = localAsset(ref, mount, bare, reserved, base)
  return found && !/\.html?$/i.test(found.path)
    ? versioned(mount, release, found, assets)
    : ref
}

let mapEntries = (
  entries: unknown,
  move: (url: string) => string,
): unknown =>
  entries && typeof entries == 'object' && !Array.isArray(entries)
    ? Object.fromEntries(
      Object.entries(entries).map(([key, value]) => [
        move(key),
        typeof value == 'string' ? move(value) : value,
      ]),
    )
    : entries

let SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
// An attribute's value in a tag's attributes, as written, or null.
let attrOf = (attrs: string, name: string) => {
  let found = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  ).exec(attrs)
  return found ? found[1] ?? found[2] ?? found[3] : null
}
let typeOf = (attrs: string) =>
  (attrOf(attrs, 'type') ?? '').trim().toLowerCase()
let SCRIPTS = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
])
// `import … from './x.js'`, `export … from './x.js'`, `import './x.js'` and
// `import('./x.js')`: a module named by its address, not computed.
let SPECIFIER = /\b(?:from|import)\s*\(?\s*(['"])((?:\/|\.\.?\/)[^'"\n]*)\1/g

// What a page's own scripts import by address, including the modules it
// loads directly. An import of a module's original URL then resolves to
// the same module as its versioned script tag. A page's inline module
// importing `./cooking.js` would
// otherwise fetch the app's mutable address, which is asked again on every
// load; its release address never changes, so the browser keeps it. A
// release's module asking for the app's API (`./api/client.js`, below the
// release) is pointed at the same address the page imports it by, so the
// client is one module, not a second copy behind `apiOut`'s redirect. Both
// are pointed at `client`, the client's name of its bytes, where there is one:
// the browser keeps it, where `./api/client.js` is asked again on every load.
// The address a page's reference resolves to, as an import map keys it.
let resolved = (ref: string, base: string) => {
  let url = new URL(ref, new URL(base, 'https://app.invalid'))
  return url.href.slice(url.origin.length)
}

// What a page's scripts load by address: each module script's `src`, and
// what any script imports by address.
let scriptRefs = (html: string) =>
  [...html.matchAll(SCRIPT)].flatMap(([, attrs, body]) => {
    let type = typeOf(attrs)
    if (!SCRIPTS.has(type)) return []
    let refs = [...body.matchAll(SPECIFIER)].map(([, , ref]) => ref)
    let src = type == 'module' && attrOf(attrs, 'src')
    return src ? [...refs, src] : refs
  })

/** The scripts of a release's compiled modules (fingerprint.ts
 * `Asset.module`) a page loads by address, each by its path from the app's
 * root: what a pack of the page's modules starts from (./hashed.ts
 * `packFor`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let assets = {
 *   'main.ts': { sha: 'a', original: 'a', type: '', module: 'm' },
 *   'x.ts': { sha: 'b', original: 'b', type: '', module: 'x' },
 *   'plain.js': { sha: 'c', original: 'c', type: '' },
 * }
 * assertEquals(
 *   pageRoots(
 *     '<script type="module" src="./main.ts"></script>' +
 *       '<script type="module">import "/box/x.ts"; import "./plain.js"</script>',
 *     '/box/', '/box/', () => false, '/box/', assets,
 *   ),
 *   ['main.ts', 'x.ts'],
 * )
 * ```
 */
export let pageRoots = (
  html: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean,
  base: string,
  assets: Assets,
): string[] =>
  [
    ...new Set(
      scriptRefs(html).flatMap((ref) => {
        let path = localAsset(ref, mount, bare, reserved, base)?.path
        let at = path && decoded(path)
        return at && assets[at]?.module ? [at] : []
      }),
    ),
  ].sort()

let imported = (
  html: string,
  mount: string,
  bare: string,
  release: string,
  reserved: (path: string) => boolean,
  base: string,
  client: string | null,
  holds: (path: string) => boolean,
  assets: Assets,
) => {
  let imports: Record<string, string> = {}
  // What must be reached for an entry to be named (`reachable`): the page
  // names the rest itself.
  let needs = new Map<string, string[]>()
  let need = (key: string, value: string, ...nodes: string[]) => {
    if (!Object.hasOwn(imports, key)) needs.set(key, nodes)
    imports[key] = value
  }
  let modules = [...html.matchAll(SCRIPT)].some(([, attrs]) =>
    typeOf(attrs) == 'module'
  )
  for (let ref of scriptRefs(html)) {
    let next = assetUrl(
      ref,
      mount,
      bare,
      release,
      reserved,
      base,
      holds,
      assets,
    )
    if (next == ref) continue
    imports[resolved(ref, base)] = next
  }
  // A release of compiled modules: each at its own path, named, and every
  // bare specifier its modules import at its package's module.
  let moduleAt = (path: string) =>
    packedAt(mount, path, assets) ??
      compiledAt(`${mount}${encoded(path)}`, path, assets)
  for (let [path, asset] of Object.entries(assets)) {
    if (path == IMPORTS) {
      for (let [spec, to] of Object.entries(asset.imports ?? {})) {
        // A key ending in `/` maps a folder, which a browser refuses at a
        // module's address. A package kept before its folder exports were
        // left out (@yaks/esbuild/package `exportsOf`) still names one.
        if (spec.endsWith('/') && !to.endsWith('/')) continue
        need(spec, to, spec)
      }
    } else if (asset.module) {
      modules = true
      let at = moduleAt(path)
      need(`${mount}${encoded(path)}`, at, `./${path}`, at)
    }
  }
  // And each path its scripts import that a compile finds a script at, at
  // that script's module.
  for (let [path, at] of Object.entries(assets[IMPORTS]?.loose ?? {})) {
    if (!assets[at]?.module) continue
    let to = moduleAt(at)
    need(`${mount}${encoded(path)}`, to, `./${at}`, to)
  }
  // A pack's files import each other as written, from the app's root.
  for (let [file, name] of Object.entries(assets[IMPORTS]?.pack?.files ?? {})) {
    let to = `${mount}${file}?v=${name}`
    need(`${mount}${file}`, to, to)
  }
  if (modules) {
    imports[`${mount}api/assets/${release}/api/`] = `${mount}api/`
    if (client) {
      for (let at of [`${mount}api/`, `${mount}api/assets/${release}/api/`]) {
        imports[`${at}client.js`] = `${mount}api/${client}`
      }
    }
  }
  let reach = reachable(html, mount, bare, reserved, base, assets, imports)
  return reach
    ? Object.fromEntries(
      Object.entries(imports).filter(([key]) =>
        needs.get(key)?.some((node) => reach.has(node)) ?? true
      ),
    )
    : imports
}

// What a page's own scripts may load: each node of its release's module
// graph and each bare specifier they reach, over both what each module
// imports statically and what else it may load (fingerprint.ts
// `Asset.later`), so the page's map names those alone. Null where that cannot
// be known: a release or pack from before it was kept, or a script that
// computes what it imports, which may load anything.
let reachable = (
  html: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean,
  base: string,
  assets: Assets,
  imports: Record<string, string>,
): Set<string> | null => {
  let record = assets[IMPORTS]
  let pack = record?.pack
  if (!record?.graph || !record.later || (pack && !pack.later)) return null
  let graph = pack
    ? { ...record.graph, ...packGraph(mount, pack, pack.links) }
    : record.graph
  let later = pack
    ? { ...record.later, ...packGraph(mount, pack, pack.later) }
    : record.later
  // The node of the script an address names, from the page's base.
  let node = (ref: string) => {
    let path = localAsset(ref, mount, bare, reserved, base)?.path
    let at = path && decoded(path)
    if (!at) return null
    at = record.loose?.[at] ?? at
    return assets[at]?.module ? packedAt(mount, at, assets) ?? `./${at}` : null
  }
  let roots: string[] = []
  for (let [, attrs, body] of html.matchAll(SCRIPT)) {
    // An author's own map may name any module by any specifier.
    if (typeOf(attrs) == 'importmap') return null
    if (!SCRIPTS.has(typeOf(attrs))) continue
    let src = attrOf(attrs, 'src')
    if (src) {
      let at = node(src)
      if (at) roots.push(at)
      continue
    }
    let lexed
    try {
      lexed = lex(body)[0]
    } catch {
      if (/\bimport\b/.test(body)) return null
      continue
    }
    for (let { n, d } of lexed) {
      if (d == -2) continue
      if (n == null) {
        if (d > -1) return null
      } else if (ADDRESS.test(n)) {
        let at = node(n)
        if (at) roots.push(at)
      } else if (!n.includes(':')) roots.push(n)
    }
  }
  let seen = new Set<string>()
  let anything = false
  let has = (edges: Record<string, unknown>, at: string) =>
    Object.hasOwn(edges, at)
  // A node is followed as it is where the graph holds it; an address from
  // the origin's root to its script's node; a bare specifier, kept, to the
  // module the map names for it.
  let visit = (at: string | null | undefined): void => {
    if (at == '*') anything = true
    if (!at || at == '*' || seen.has(at)) return
    let held = at.startsWith('./') || at.includes('://') ||
      has(graph, at) || has(later, at)
    if (!held && ADDRESS.test(at)) return visit(node(at))
    seen.add(at)
    if (!held) return visit(imports[at])
    for (let next of graph[at] ?? []) visit(next)
    for (let next of later[at] ?? []) visit(next)
  }
  for (let root of roots) visit(root)
  return anything ? null : seen
}

// A pack's files by their addresses, and what each imports statically, as
// `reached` walks them.
let packGraph = (
  mount: string,
  { files }: Pack,
  links: Record<string, string[]> = {},
) => {
  let href = (file: string) => `${mount}${file}?v=${files[file]}`
  return Object.fromEntries(
    Object.entries(links).map(([file, to]) => [
      href(file),
      to.map((t) =>
        t.startsWith('./') && Object.hasOwn(files, t.slice(2))
          ? href(t.slice(2))
          : t
      ),
    ]),
  )
}

let mapJson = (map: unknown) => JSON.stringify(map).replaceAll('<', '\\u003c')

// Each module a page's module scripts reach in its release's graph
// (`reached`), as a modulepreload, so the browser asks for all of them beside
// the first rather than one round of imports at a time, and each JSON file
// its pack imports, at the address the import asks for. The scripts
// themselves the page already asks for.
let reaches = (
  html: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean,
  base: string,
  assets: Assets,
  imports: Record<string, string>,
) => {
  let graph = assets[IMPORTS]?.graph
  if (!graph) return ''
  let pack = assets[IMPORTS]?.pack
  if (pack) graph = { ...graph, ...packGraph(mount, pack, pack.links) }
  let roots = [...html.matchAll(SCRIPT)].flatMap(([, attrs]) => {
    let src = typeOf(attrs) == 'module' && attrOf(attrs, 'src')
    let path = src && localAsset(src, mount, bare, reserved, base)?.path
    let at = path && decodeURIComponent(path)
    return at && assets[at]?.module
      ? [packedAt(mount, at, assets) ?? `./${at}`]
      : []
  })
  return reached(graph, imports, roots).flatMap((node) => {
    if (roots.includes(node)) return []
    let path = node.slice(2)
    if (node.startsWith('./') && /\.json$/i.test(path) && assets[path]) {
      let at = esc(`${mount}${encoded(path)}`)
      return [`<link rel="modulepreload" as="json" href="${at}">`]
    }
    let href = !node.startsWith('./')
      ? node
      : assets[path]?.module
      ? compiledAt(`${mount}${encoded(path)}`, path, assets)
      : null
    return href ? [`<link rel="modulepreload" href="${esc(href)}">`] : []
  }).join('')
}

// The stylesheets a toolkit module links when it runs (fingerprint.ts
// `Asset.sheets`, @yaks/ui/stock's kit), for each one the page's scripts
// reach by static imports in its release's graph, as links: linked in the
// head, the page paints in them once, where a module linking them after its
// first paint restyled it, and the module finds them linked. The graph is the
// release's own, not a pack's, since a pack holds the module inside it.
let sheetsReached = (
  html: string,
  mount: string,
  bare: string,
  reserved: (path: string) => boolean,
  base: string,
  assets: Assets,
): string[] => {
  let record = assets[IMPORTS]
  if (!record?.sheets || !record.graph) return []
  let roots = scriptRefs(html).flatMap((ref) => {
    let path = localAsset(ref, mount, bare, reserved, base)?.path
    let at = path && decoded(path)
    if (!at) return []
    at = record.loose?.[at] ?? at
    return assets[at]?.module ? [`./${at}`] : []
  })
  let sheets = reached(record.graph, record.imports ?? {}, roots)
    .flatMap((node) => record.sheets![node] ?? [])
  return [...new Set(sheets)]
}

/// withSheets('<head><link rel="stylesheet" href="t.css"></head>', ['k.css']) -> '<head><link rel="stylesheet" href="k.css"><link rel="stylesheet" href="t.css"></head>'
/// withSheets('<head><title>x</title></head><body><style>b{}</style>', ['k.css']) -> '<head><title>x</title><link rel="stylesheet" href="k.css"></head><body><style>b{}</style>'
/// withSheets('<head><link rel="stylesheet" href="k.css"></head>', ['k.css']) -> '<head><link rel="stylesheet" href="k.css"></head>'
/** `page` with a link to each of `sheets` it does not link yet, ahead of its
 * first stylesheet in its head, so its own sheets still win; at the end of
 * its head where it has none there. */
export let withSheets = (page: string, sheets: string[]): string => {
  let tags = sheets
    .filter((href) => !page.includes(`href="${esc(href)}"`))
    .map((href) => `<link rel="stylesheet" href="${esc(href)}">`).join('')
  if (!tags) return page
  let end = page.search(/<\/head\s*>/i)
  let first = page.search(
    /<link\b[^>]*\brel\s*=\s*["']?[^"'>]*\bstylesheet\b[^>]*>|<style\b/i,
  )
  let at = first >= 0 && (end < 0 || first < end)
    ? first
    : end >= 0
    ? end
    : Math.max(0, page.search(/<script\b/i))
  return page.slice(0, at) + tags + page.slice(at)
}

/** Keep a page's local modules with its release: an import map's local
 * targets and scopes move to it, and what the page's scripts import by
 * address is added to the page's import map (one written at the head when
 * the page has none), where the author's own entry for the same address
 * wins. A page of modules imports the store client by `client`, its name
 * below the app's `api/` (sheets.ts `client`), and asks for it beside the
 * map, so it arrives with the page's first module rather than after it.
 * The stylesheets a toolkit module the page reaches links are linked in its
 * head (`withSheets`). */
export let assetMaps = (
  html: string,
  mount: string,
  bare: string,
  release: string,
  reserved: (path: string) => boolean = () => false,
  base: string = mount,
  client: string | null = null,
  holds: (path: string) => boolean = () => true,
  assets: Assets = {},
  generated?: (body: string) => void,
): string => {
  let imports = imported(
    html,
    mount,
    bare,
    release,
    reserved,
    base,
    client,
    holds,
    assets,
  )
  let named = imports[`${mount}api/client.js`]
  let sheets = sheetsReached(html, mount, bare, reserved, base, assets)
  let ahead = reaches(html, mount, bare, reserved, base, assets, imports)
  let preload = (map: Record<string, unknown>) =>
    (named && map[`${mount}api/client.js`] == named
      ? `<link rel="modulepreload" href="${named}">`
      : '') + ahead
  let merged = false
  let move = (url: string) =>
    mapUrl(url, mount, bare, release, reserved, base, assets)
  let page = html.replace(SCRIPT, (whole, attrs: string, body: string) => {
    if (typeOf(attrs) != 'importmap') return whole
    let map
    try {
      map = JSON.parse(body)
    } catch {
      return whole
    }
    if (!map || typeof map != 'object' || Array.isArray(map)) return whole
    let plain = map.imports == null ||
      typeof map.imports == 'object' && !Array.isArray(map.imports)
    let own: Record<string, unknown> = plain ? map.imports ?? {} : {}
    map.imports = mapEntries(map.imports, move)
    if (map.scopes && typeof map.scopes == 'object') {
      map.scopes = Object.fromEntries(
        Object.entries(map.scopes).flatMap(([scope, imports]) => {
          let mapped = mapEntries(imports, move)
          let directory = scope.endsWith('/')
            ? localAsset(scope, mount, bare, reserved, base)?.path
            : null
          let scoped = directory == null ? [] : Object.keys(assets)
            .map((path) => path.split('/').map(encodeURIComponent).join('/'))
            .filter((path) => path.startsWith(directory))
            .map((path) => [move(mount + path), mapped])
          return [[move(scope), mapped], ...scoped]
        }),
      )
    }
    // The first map is the one every browser reads. An author's key by
    // address answers the page's own import of it too, before the release's.
    if (!merged && plain) {
      let theirs = Object.entries(own).filter(([key]) => ADDRESS.test(key))
        .map(([key, value]) => [
          resolved(key, base),
          typeof value == 'string' ? move(value) : value,
        ])
      map.imports = {
        ...imports,
        ...Object.fromEntries(theirs),
        ...map.imports as Record<string, unknown>,
      }
    }
    let first = !merged && plain
    merged = true
    return whole.replace(body, mapJson(map)) +
      (first ? preload(map.imports as Record<string, unknown>) : '')
  })
  if (merged || !Object.keys(imports).length) return withSheets(page, sheets)
  // Ahead of every module, and of any `<meta>` policy the head carries.
  let head = /<head\b[^>]*>/i.exec(page)
  let at = head ? head.index + head[0].length : page.search(/<script\b/i)
  let body = mapJson({ imports })
  generated?.(body)
  return withSheets(
    page.slice(0, at) + `<script type="importmap">${body}</script>` +
      preload(imports) + page.slice(at),
    sheets,
  )
}

/** The elements whose address a page loads as a file of its release, and the
 * attribute naming it: what the page's serving points at its release (apps.ts
 * `released`), and what a deploy finds missing (`unfound`). A `<link>` loads
 * one when `linked` says so. */
export let LOADS: readonly (readonly [tag: string, attribute: string])[] = [
  ['script', 'src'],
  ['img', 'src'],
  ['audio', 'src'],
  ['video', 'src'],
  ['video', 'poster'],
  ['source', 'src'],
]

let ICONS = [
  'icon',
  'apple-touch-icon',
  'apple-touch-icon-precomposed',
  'mask-icon',
]

/** Whether a `<link>` of this rel and `as` loads the file it names. */
export let linked = (rel: string, as: string): boolean => {
  let rels = rel.toLowerCase().split(/\s+/)
  return rels.includes('stylesheet') || rels.includes('modulepreload') ||
    rels.some((r) => ICONS.includes(r)) ||
    rels.includes('preload') &&
      ['style', 'script', 'font', 'image', 'audio', 'video'].includes(as)
}

/** Point the page's subresources at their release. Inline CSS needs the
 * page's address even when a custom property is used by a release stylesheet.
 * A stylesheet link names its `joined` file where it has one. After any other
 * comes a preload of each sheet `imports` says it imports, under the link's
 * own media. */
export let assetLoads = (
  rewrite: LinkRewriter,
  move: (ref: string) => string,
  decode: (attribute: string) => string,
  streamed: boolean,
  imports: (ref: string) => string[] = () => [],
  joined: (ref: string) => string | null = () => null,
): LinkRewriter => {
  let based = false
  let asked = new Set<string>()
  if (streamed) {
    rewrite.on('base[href]', { element: () => void (based = true) })
  }
  let attr = (name: string, change = move) => ({
    element: (el: {
      getAttribute(name: string): string | null
      setAttribute(name: string, value: string): void
    }) => {
      let value = el.getAttribute(name)
      if (!value || based) return
      let next = change(value)
      if (next != value) el.setAttribute(name, next)
    },
  })
  for (let [tag, name] of LOADS) rewrite.on(`${tag}[${name}]`, attr(name))
  let href = attr('href')
  return rewrite
    .on('link[href]', {
      element: (el) => {
        let rel = el.getAttribute('rel') ?? ''
        if (!linked(rel, el.getAttribute('as') ?? '')) return
        let rels = rel.toLowerCase().split(/\s+/)
        // A JSON module is imported at its own path, which no map moves: a
        // preload of it elsewhere would fetch it twice.
        if (
          rels.includes('modulepreload') &&
          el.getAttribute('as')?.toLowerCase() == 'json'
        ) return
        let whole = !based && rels.includes('stylesheet')
          ? joined(decode(el.getAttribute('href')!))
          : null
        if (whole) return el.setAttribute('href', esc(whole))
        if (
          !based && rels.includes('stylesheet') &&
          !rels.includes('alternate') &&
          el.getAttribute('disabled') == null &&
          el.getAttribute('crossorigin') == null
        ) {
          let media = el.getAttribute('media')
          let when = media ? ` media="${esc(decode(media))}"` : ''
          let tags = imports(decode(el.getAttribute('href')!)).flatMap((to) => {
            let tag = `<link rel="preload" as="style" href="${esc(to)}"${when}>`
            return asked.has(tag) ? [] : (asked.add(tag), [tag])
          })
          if (tags.length) el.after(tags.join(''), { html: true })
        }
        href.element(el)
      },
    })
    .on(
      '[style]',
      attr('style', (value) => {
        let css = decode(value)
        let next = cssUrls(css, move)
        return next == css ? value : esc(next)
      }),
    )
}

/** A reference a release's page or module makes to a file the release does
 * not hold: `file` is the one that names it, `ref` the address as written,
 * `missing` the release path it resolves to, and `imports` whether a module
 * imports it rather than an element loading it. */
export type Unfound = {
  file: string
  ref: string
  missing: string
  imports: boolean
}

/** A refused candidate, with locations checked against the sibling file indexes. */
export let unfoundSaid = (
  missing: Unfound[],
  version: number | null,
  live: Record<string, string>,
  siblings: (readonly [string, Record<string, string>])[],
  draft?: string,
): RefusalText => {
  let lines = missing.slice(0, 20).map((m) => {
    let elsewhere = siblings.filter(([, files]) =>
      Object.hasOwn(files, m.missing)
    )
      .map(([id]) => id)
    let serving = version == null
      ? 'There is no live release.'
      : `${
        Object.hasOwn(live, m.missing) ? 'Present' : 'Absent'
      } in live v${version}.`
    let other = elsewhere.length
      ? `Present in open ${elsewhere.length == 1 ? 'draft' : 'drafts'} ${
        elsewhere.join(', ')
      }.`
      : 'Absent from every other open draft.'
    return `${m.file} ${
      m.imports ? 'imports' : 'loads'
    } ${m.ref}, and there is ` +
      `no ${m.missing} in the release candidate. ${serving} ${other}`
  })
  if (missing.length > 20) lines.push(`and ${missing.length - 20} more`)
  return refusalWords(
    'nothing went live: this release is missing files its pages ' +
      `load:\n${lines.join('\n')}\nWrite each one with `,
    commandRef('app_files', draft ? { draft } : undefined),
    ', or change the reference, then deploy again.',
  )
}

let TAG = /<(img|audio|video|source|link|script)\b([^>]*)>/gi
let HTML_COMMENT = /<!--[\s\S]*?-->/g
let JS_COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm
let MODULE = /\.m?js$/i
let folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

// What a page loads by address: each element's file, and what its inline
// scripts import.
let loads = (html: string): [string, boolean][] => {
  let page = html.replace(HTML_COMMENT, '')
  let refs: [string, boolean][] = []
  for (let [, tag, attrs] of page.matchAll(TAG)) {
    let name = tag.toLowerCase()
    if (
      name == 'link' &&
      !linked(attrOf(attrs, 'rel') ?? '', attrOf(attrs, 'as') ?? '')
    ) continue
    let names = name == 'link'
      ? ['href']
      : LOADS.filter(([t]) => t == name).map(([, a]) => a)
    for (let attr of names) {
      let ref = attrOf(attrs, attr)
      if (ref) refs.push([ref, false])
    }
  }
  for (let [, attrs, body] of page.matchAll(SCRIPT)) {
    if (SCRIPTS.has(typeOf(attrs))) refs.push(...imports(body))
  }
  return refs
}

let imports = (code: string): [string, boolean][] =>
  [...code.replace(JS_COMMENT, '').matchAll(SPECIFIER)]
    .map(([, , ref]) => [ref, true])

/** Every reference the release's pages make to a file it does not hold, and
 * those its modules make in turn: an element's file (`LOADS`, `linked`) and a
 * module imported by address, each resolved the way the browser resolves it
 * from the page's `<base>`, or its folder (the root when `rooted`, woven.ts
 * `baseOf`), or the module's own. `paths` are the release's files from the app's root and
 * `text` reads one; `folder` is the one the app serves (wrangler's
 * `assets.directory`), and `reserved` the addresses the platform answers. A
 * page address (no file type, or .html) is a page or a route, never missing,
 * and the platform's API and its packages are not the release's to hold. */
export let unfound = async (
  paths: string[],
  text: (path: string) => Promise<string | null>,
  folder = '',
  rooted = false,
  reserved: (path: string) => boolean = () => false,
): Promise<Unfound[]> => {
  let root = folder ? `${folder}/` : ''
  let has = new Set(paths)
  let seen = new Set<string>()
  let found = new Map<string, Unfound>()
  let follow = async (
    file: string,
    refs: [string, boolean][],
    base: string,
  ) => {
    let next: string[] = []
    for (let [ref, imports] of refs) {
      let at = localAsset(ref.trim(), '/', '/', reserved, base)
      if (!at || !/\.[a-z0-9]+$/i.test(at.path) || /\.html?$/i.test(at.path)) {
        continue
      }
      if (at.path.startsWith('__packages/')) continue
      let path
      try {
        path = root + decodeURIComponent(at.path)
      } catch {
        continue
      }
      if (!has.has(path)) {
        found.set(`${file}\n${ref}`, { file, ref, missing: path, imports })
      } else if (MODULE.test(path) && !seen.has(path)) {
        seen.add(path)
        next.push(path)
      }
    }
    await Promise.all(next.map(async (path) => {
      let code = await text(path)
      if (code == null) return
      await follow(path, imports(code), '/' + folderOf(path.slice(root.length)))
    }))
  }
  await Promise.all(
    paths.filter((p) => p.startsWith(root) && /\.html?$/i.test(p)).map(
      async (page) => {
        let html = await text(page)
        if (html == null) return
        let base = '/' + (rooted ? '' : folderOf(page.slice(root.length)))
        // A page carrying its own `<base>` resolves from it, and one based
        // on another origin loads nothing of the release's by address.
        let href = attrOf(/<base\b([^>]*)>/i.exec(html)?.[1] ?? '', 'href')
        if (href) {
          let from = URL.parse(href, `https://app.invalid${base}`)
          if (from?.origin != 'https://app.invalid') return
          base = from.pathname
        }
        await follow(page, loads(html), base)
      },
    ),
  )
  return [...found.keys()].sort().map((key) => found.get(key)!)
}
