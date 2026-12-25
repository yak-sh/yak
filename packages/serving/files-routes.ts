// An app's release in its child stack, answering at its own
// addresses with its files, by the rules every host serves them by
// (./files.ts), read through the `file` its host lends (./lent.ts). Its
// wrangler config is read on each request, so a release edited while it is
// served answers as it stands. A host that lends no `file` gets no route.
//
// Its pages are dressed as yaks.app dresses them (./woven.ts): a base at the
// page's own folder, and the tracker's page reporter (@yaks/tracker/script)
// first in the head, told the page's mount and release. What the reporter
// catches it posts to `./api/report`, answered here (@yaks/tracker/report
// `door`) into the host's own telemetry. The release is served at the
// mount its host says (`MOUNT`), else the root, and a directory as it stands is release 0, as an app no deploy has
// numbered is on yaks.app.
//
// Where the host lends `modules` (./lent.ts), the release's scripts are
// modules of their own, as a space trying them on yaks.app releases them
// (./hashed.ts): each page carries the import map and the preloads yaks.app
// gives it (./asset-url.ts `assetMaps`), its module scripts load beside their
// own paths, as `.js` with `?v=` naming the compiled module
// (@yaks/esbuild/file `moduleHref`), answered immutable, and package modules
// answer at `/__m/` (@yaks/esbuild/file `servedModule`).
import type { Loaded } from '@yaks/blob'
import { mimeOf } from '@yaks/blob'
import {
  type AppModule,
  type Kept,
  MODULES_AT,
  queried,
  servedAppModule,
  servedModule,
} from '@yaks/esbuild/file'
import { assetMaps, assetUrl, pageRoots, withPack } from './asset-url.ts'
import type { Assets } from '@yaks/platform/fingerprint'
import { hashedAssets } from '@yaks/esbuild/hashed'
import type { Route } from '@yaks/api/routed'
import type { Context } from '@yaks/tracker/report'
import { door, flood, thrown } from '@yaks/tracker/report'
import { script } from '@yaks/tracker/script'
import { MOUNT } from '@yaks/platform/routes'
import type { Lent, Options } from '@yaks/store/lent'
import { loadsAsset } from './kept.ts'
import {
  aliasLocation,
  missingOf,
  pageAlias,
  pageMove,
  resolve,
} from './files.ts'
import {
  decoded,
  inside,
  rootOf,
  script as scripted,
  type Serving,
  serving,
  WORKER,
} from '@yaks/platform/file-rules'
import {
  based,
  baseOf,
  inline,
  intoHead,
  type Script,
  tagged,
} from './woven.ts'

type Read = (path: string) => Promise<Loaded | null>

let RELEASE = 0

// The path the browser asked the app at: the host that forwards to an app says
// it, and an app asked directly is at the root.
let mountOf = (req: Request) => req.headers.get(MOUNT) ?? '/'

/** What the release's wrangler config says of serving, the `.jsonc` first. */
export let configOf = async (file: Read): Promise<Serving> => {
  let [jsonc, json] = await Promise.all(
    ['/wrangler.jsonc', '/wrangler.json'].map(file),
  )
  let text = jsonc ?? json
  return text ? serving(new TextDecoder().decode(text.bytes)) : {}
}

let missing = () =>
  new Response('not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

// A module script's opening tag, and its `src`.
let MODULE_TAG = /<script\b[^>]*\btype\s*=\s*["']?module\b[^>]*>/gi
let SRC = /(\ssrc\s*=\s*)(["']?)([^"'\s>]+)\2/i

/** A page's module scripts and import map as yaks.app sends a release of
 * modules (./asset-url.ts `assetMaps`): each script `assets` names loads as
 * its compiled module (@yaks/esbuild/file `moduleHref`), and the map names
 * every script and package module its scripts import, each preloaded. */
export let moduled = (
  page: string,
  base: string,
  assets: Assets,
  mount = '/',
): string => {
  let release = String(RELEASE)
  let holds = (path: string) => !!assets[path]?.module
  let move = (ref: string) =>
    assetUrl(ref, mount, mount, release, undefined, base, holds, assets)
  return assetMaps(
    page,
    mount,
    mount,
    release,
    undefined,
    base,
    null,
    holds,
    assets,
  )
    .replace(
      MODULE_TAG,
      (tag) => tag.replace(SRC, (_, at, q, ref) => `${at}${q}${move(ref)}${q}`),
    )
}

/** A page of the release as it is sent: `page`, the file at `path` from the
 * served folder, given its base and the `reporter` ahead of its own code,
 * and its modules where the release's scripts are modules (`moduled`). */
export let dressed = (
  page: string,
  path: string,
  reporter: Script,
  assets?: Assets,
  mount = '/',
): string => {
  let base = baseOf(mount, path, false)
  return intoHead(
    based(base, assets ? moduled(page, base, assets, mount) : page),
    tagged(mount, RELEASE, [[reporter]]).tags,
  )
}

// What a page's modules are, as part of its tag: a digest of their names.
let tagOf = async (assets?: Assets) => {
  if (!assets) return ''
  let bytes = new TextEncoder().encode(
    JSON.stringify(Object.entries(assets).map(([path, a]) => [path, a.sha])),
  )
  let sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return '-' + Array.from(sum.slice(0, 8), (b) => b.toString(16)).join('')
}

/** The answer a release's file is, tagged by its version so a page that
 * holds it is answered 304. A page is tagged by its modules too, which
 * change when a script does. */
let answer = async (
  req: Request,
  file: Loaded,
  path: string,
  reporter: () => Promise<Script>,
  status = 200,
  modules?: () => Promise<Assets | undefined>,
  pack?: NonNullable<Lent['modules']>['pack'],
) => {
  let mount = mountOf(req)
  let type = mimeOf(path)
  let page = type.startsWith('text/html')
  let html = page ? new TextDecoder().decode(file.bytes) : ''
  let assets = page ? await modules?.() : undefined
  if (assets && pack) {
    let base = baseOf(mount, path, false)
    let roots = pageRoots(html, mount, mount, () => false, base, assets)
    if (roots.length) assets = withPack(assets, await pack(roots, assets))
  }
  let etag = `"${file.version}${await tagOf(assets)}"`
  let headers = { etag, 'cache-control': 'no-cache' }
  if (status == 200 && req.headers.get('if-none-match') == etag) {
    return new Response(null, { status: 304, headers })
  }
  let body = page
    ? dressed(
      html,
      path,
      await reporter(),
      assets,
      mount,
    )
    : file.bytes
  return new Response(body, {
    status,
    headers: { ...headers, 'content-type': type },
  })
}

// A kept package module, `file` under `MODULES_AT`, or an app's compiled
// module.
let held = async (store: Pick<Kept, 'read'>, file: string | AppModule) =>
  await (typeof file == 'string'
    ? servedModule(store, file)
    : servedAppModule(store, file)) ?? missing()

/** What a request for one of the release's addresses answers. A script
 * asked for with its query naming its compiled module (@yaks/esbuild/file
 * `moduleQuery`), and a package module at
 * `MODULES_AT`, answer from `modules` where the host lends them; a release
 * whose modules fail to compile is `report`ed, and its pages load their
 * scripts as written. */
export let fileAt = async (
  file: Read,
  req: Request,
  reporter: () => Promise<Script>,
  modules?: Lent['modules'],
  report?: (error: unknown) => unknown,
): Promise<Response> => {
  let url = new URL(req.url)
  if (modules && url.pathname.startsWith(MODULES_AT)) {
    return held(modules.store, url.pathname.slice(MODULES_AT.length))
  }
  let at = decoded(url.pathname)
  if (at == null || inside(at)) return missing()
  let named = queried(url.searchParams)
  if (modules && named && scripted.test(at)) return held(modules.store, named)
  let config = await configOf(file)
  let root = rootOf('', config)
  // A module worker is started at its entry's own address, which no map
  // reaches: that address is the worker as linked (@yaks/esbuild/link).
  if (modules && scripted.test(at)) {
    let worker = (await modules.hashed().catch(() => null))?.linking
      ?.workers[`${root}${at}`.slice(1)]
    if (worker) return held(modules.store, { name: worker })
  }
  let assets = modules && (async () => {
    try {
      let hashed = await modules.hashed()
      return hashed ? hashedAssets(hashed, root) : undefined
    } catch (e) {
      report?.(e)
      return undefined
    }
  })
  // The server source is never served, even where `main` names a file inside
  // the served folder.
  if (`${root}${at}` == `/${config.main ?? WORKER}`) return missing()
  let found = await resolve(
    at,
    (p) => file(`${root}${p}`),
    missingOf(config.assets),
    loadsAsset(req),
  )
  if (!found) return missing()
  if ('to' in found) {
    return new Response(null, { status: 307, headers: { location: found.to } })
  }
  let clean = found.status == 200 && !loadsAsset(req) &&
    `/${found.path}` == at &&
    pageAlias(at, config.assets)
  let move = clean && pageMove(req, aliasLocation(clean))
  if (move && !await file(root + clean)) {
    return new Response(null, { status: 308, headers: { location: move } })
  }
  return answer(
    req,
    found.file,
    found.path,
    reporter,
    found.status,
    assets,
    modules?.pack,
  )
}

// The reporter, read once; a read that failed is asked again by the next
// page.
let kept: Promise<Script> | undefined
let reporting = () =>
  kept ??= script().then(inline).catch((e) => {
    kept = undefined
    throw e
  })

export let routes = (
  host: { report?: (error: unknown, context?: Partial<Context>) => unknown },
  { store }: Options,
): Route[] => {
  let file = store.file
  if (!file) return []
  // Breaks a minute the release's pages may report, all together: a page in a
  // render loop that throws every frame must not file one a frame.
  let over = flood(30)
  return [{
    method: 'GET',
    path: '/*',
    handle: (req) =>
      fileAt(file, req, reporting, store.modules, (e) => host.report?.(e)),
    says: 'the release’s own files',
  }, {
    method: 'POST',
    path: '/api/report',
    handle: door({
      flooding: () => over('page'),
      file: (b) => host.report?.(...thrown(b)),
    }),
    says: 'what the release’s pages report broke',
  }]
}
