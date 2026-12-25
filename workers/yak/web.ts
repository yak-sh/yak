// The @yaks/web page over one store: an app's, or an Operator's for the
// platform's admin (admin.ts). Assets are built from the package at deploy;
// this door only mounts that page onto the store's existing API and identity.
import type { Env } from './env.ts'
import type { Hosting } from '../../packages/browse/hosting.ts'
import { reportTag } from '@yaks/tracker/early-report'
import {
  asset as namedAsset,
  assetFile,
  feedbackTag,
  interaction,
  named,
} from './sheets.ts'
import { ADDRESS } from '@yaks/platform/routes'

/** The data editor's skin beside its page, by `name` (@yaks/serving/ladder
 * `door`): SVG filters must share its origin. */
export let dataAsset = async (
  req: Request,
  env: Pick<Env, 'ASSETS'>,
  name: string,
) => {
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
export let INSPECTOR = 'inspector.js'
export let DIRECTORY_INSPECTOR = 'directory-inspector.js'

export let webHost = (at: string): Hosting => ({
  page: at + '/_web',
  api: at + '/api',
  apply: at + '/api/apply',
  owner: at + '/_web/owner',
})
export let webAsset = async (req: Request, env: Env, name: string) => {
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
 * `inspecting`, a script built with the inspector's views, names no owner, so it only reads,
 * and loads the platform's scripts from the apex it is on. */
export let webPage = async (
  req: Request,
  env: Env,
  at: string,
  person: string,
  inspecting?: string,
) => {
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
  let host = { ...webHost(at), storage: `${at}:${person}` }
  let page = (await asset.text()).replaceAll('/web/', host.page + '/web/')
  // Keep a cached browser page from mixing one deploy's JS with another.
  let version = encodeURIComponent(env.CF_VERSION_METADATA?.id ?? '')
  let assets = '/web/'
  page = page.replaceAll(
    assets + 'app.js"',
    `${assets}${inspecting ?? 'app.js'}?v=${version}"`,
  )
    .replaceAll(assets + 'styles.css"', `${assets}styles.css?v=${version}"`)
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
