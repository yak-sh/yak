// The @yaks/web page over one store: an app's, or an Operator's for the
// platform's admin. Its assets are built from the package at deploy; this
// mounts that page onto the store's existing API and identity.
import { esc } from '@yaks/html/escape'
import { FEEDBACK_PILL, skin } from '@yaks/identity/skins'
import { type Host, url } from '@yaks/platform/host'
import { ACCOUNT_SIDECAR_FOLD, APP_SIDECAR_FOLD } from '@yaks/platform/names'
import { ADDRESS } from '@yaks/platform/routes'
import { asset as namedAsset, NAMES } from '@yaks/platform/site-assets'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { reportTag } from '@yaks/tracker/early-report'
import { DATA_TIMING } from './ladder.ts'

/** What mounting the page takes of its host: the built files, and the deploy
 * they came with. */
export type Mounting = Host & {
  ASSETS: { fetch(req: Request): Promise<Response> }
  CF_VERSION_METADATA?: { id: string }
}

/** The addresses a mounted page is told (@yaks/browse/hosting `Hosting`). */
export type Address = {
  page: string
  api: string
  apply: string
  owner: string
}

/** The same observer in platform pages and the platform's mounted editors. */
export let interaction = (
  env: Host,
  names: Record<string, string> = NAMES,
  base?: string,
): string =>
  `<script type="module" src="${
    namedAsset(env, '_interaction.js', names, base)
  }" data-yak-interaction="${
    base ? base + DATA_TIMING : url(env, INTERACTION_PATH)
  }"></script>`

/** The feedback-only pill for pages with no other sidecar. */
export let feedbackTag = (script: string, mount?: string): string =>
  `<script src="${
    esc(script)
  }" defer fetchpriority="low" data-yak-sidecar="${FEEDBACK_PILL}"${
    mount ? ` data-yak-at="${esc(mount)}"` : ''
  } data-sidecar-save="${
    mount ? esc(`${mount}api/${APP_SIDECAR_FOLD}`) : ACCOUNT_SIDECAR_FOLD
  }"></script>`

/** The source behind a content-made address, for one no longer deployed. */
export let named = (path: string): string | null => {
  let [, name, ext] = path.match(/^\/_yak\/(.+)\.[0-9a-f]{10}(\.\w+)$/) ?? []
  return name ? `/${name}${ext}` : null
}

/** Serve the current flattened stylesheet when a page names one from an
 * earlier deploy. Its relative URLs still resolve from the same directory.
 * The browser must not keep these bytes under the old fingerprint. */
export let assetFile = async (
  req: Request,
  files: { fetch(req: Request): Promise<Response> },
  names: Record<string, string> = NAMES,
): Promise<Response> => {
  let at = new URL(req.url)
  let page = await files.fetch(req)
  if (page.status != 404) return page
  let was = named(at.pathname)
  let current = was?.endsWith('.css') && names[was.slice(1)]
  if (!current || at.pathname == '/' + current) return page
  at.pathname = '/' + current
  let sheet = await files.fetch(new Request(at, req))
  if (!sheet.ok) {
    await sheet.body?.cancel()
    return page
  }
  await page.body?.cancel()
  let grown = new Response(sheet.body, sheet)
  grown.headers.set('cache-control', 'no-store')
  return grown
}

/** The data editor's skin beside its page, by `name` (@yaks/serving/ladder
 * `door`): SVG filters must share its origin. */
export let dataAsset = async (
  req: Request,
  env: Pick<Mounting, 'ASSETS'>,
  name: string,
): Promise<Response> => {
  let response = await assetFile(
    new Request(new URL('/' + name, req.url), req),
    env.ASSETS,
  )
  let was = response.status == 404 ? named('/' + name) : null
  if (!was) return response
  await response.body?.cancel()
  let at = new URL(req.headers.get(ADDRESS) ?? req.url)
  at.pathname = at.pathname.slice(0, -name.length) + was.slice(1)
  return Response.redirect(at.href, 302)
}
/** The page's script with the inspector's views (assets.ts `drawn`), over an
 * Operator's store and over the directory's. */
export let INSPECTOR: string = 'inspector.js'
export let DIRECTORY_INSPECTOR: string = 'directory-inspector.js'
/** The inspectors' stylesheet in a person's choice of yaks.app's skins. */
export let inspectorSheet = (name?: string | null): string =>
  `inspector-${skin(name)}.css`

export let webHost = (at: string): Address => ({
  page: at + '/_web',
  api: at + '/api',
  apply: at + '/api/apply',
  owner: at + '/_web/owner',
})
export let webAsset = async (
  req: Request,
  env: Mounting,
  name: string,
): Promise<Response> => {
  let response = await env.ASSETS.fetch(
    new Request(new URL('/_web/' + name, req.url), req),
  )
  if (name != 'manifest.webmanifest' || !response.ok) return response
  let value = await response.json() as {
    id: string
    scope: string
    start_url: string
    icons: { src: string }[]
  }
  let root = new URL(req.url).pathname.split('/_web/')[0] + '/_web/'
  return Response.json({
    ...value,
    id: root,
    scope: root,
    start_url: root,
    icons: value.icons.map((icon) => ({
      ...icon,
      src: root + icon.src.slice(1),
    })),
  }, {
    headers: {
      'content-type': 'application/manifest+json',
      'cache-control': 'no-store',
    },
  })
}

/** The page mounted at `at` for `person`. The admin's runs
 * `inspecting`, a script built with the inspector's views in yaks.app's `skin`, names no owner, so it only reads,
 * and loads the platform's scripts from the apex it is on. */
export let webPage = async (
  req: Request,
  env: Mounting,
  at: string,
  person: string,
  inspecting?: { script: string; skin?: string },
): Promise<Response> => {
  let path = new URL(req.url).pathname
  if (path == at + '/_web/owner') {
    return Response.json(inspecting ? {} : { owner: person }, {
      headers: { 'cache-control': 'no-store' },
    })
  }
  // Cloudflare answers `/_web/index.html` with a redirect to its directory.
  let asset = await env.ASSETS.fetch(
    new Request(new URL('/_web/', req.url), req),
  )
  if (!asset.ok) return asset
  let host = {
    ...webHost(at),
    storage: `${at}:${person}`,
    ...inspecting ? { readOnly: true } : {},
  }
  let page = (await asset.text()).replaceAll('/web/', host.page + '/web/')
  // Keep a cached browser page from mixing one deploy's JS with another.
  let version = encodeURIComponent(env.CF_VERSION_METADATA?.id ?? '')
  let assets = '/web/'
  page = page.replaceAll(
    assets + 'app.js"',
    `${assets}${inspecting?.script ?? 'app.js'}?v=${version}"`,
  )
    .replaceAll(
      assets + 'styles.css"',
      `${assets}${
        inspecting ? inspectorSheet(inspecting.skin) : 'styles.css'
      }?v=${version}"`,
    )
  page = page.replace(
    'rel="manifest"',
    'rel="manifest" crossorigin="use-credentials"',
  )
  // JSON lives as data, never executable text supplied by an app or person.
  let base = inspecting ? undefined : host.page + '/assets/'
  let mount = inspecting ? '/' : at + '/'
  let file = (name: string) => namedAsset(env, name, undefined, base)
  let data = JSON.stringify(
    host,
  ).replaceAll('<', '\\u003c')
  page = page.replace(
    '<head>',
    `<head><script>globalThis.YAK_WEB=${data}</script>${
      reportTag(file('report.js'), mount)
    }${inspecting ? '' : feedbackTag(file('edit.js'), mount)}${
      interaction(env, undefined, base)
    }`,
  )
  return new Response(req.method == 'HEAD' ? null : page, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      ...inspecting
        ? {
          'content-security-policy': "frame-ancestors 'none'",
          'x-robots-tag': 'noindex',
        }
        : {},
    },
  })
}
