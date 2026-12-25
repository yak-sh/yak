import { asset, IMPORTS, NAMES } from '@yaks/platform/site-assets'
export { asset, client } from '@yaks/platform/site-assets'
// What a page names so it paints without waiting on a chain of sheets or on
// another site, and so a later page asks for none of it again. The bundle
// states the content-made names (assets.ts `planned`); without one, in a test or
// under `wrangler dev`, the sources answer instead.
import { type Host, url } from '@yaks/platform/host'
import { createElement as h } from 'react'
import { markup } from '@yaks/html'
import { SiteDashboard } from '@yaks/dashboard/site-header'
import { FEEDBACK_PILL } from '@yaks/identity/skins'
import { ACCOUNT_SIDECAR_FOLD, APP_SIDECAR_FOLD } from '@yaks/platform/names'
import { island } from '@yaks/dashboard/site-nav'
import { DATA_TIMING } from '@yaks/serving/ladder'
import { INTERACTION_PATH, OPEN_PATH } from '@yaks/timing/interaction'
import { EARLY_REPORT, reportTag } from '@yaks/tracker/early-report'
import { openScript } from '@yaks/serving/open-script'
import { opening } from '@yaks/dashboard/opening'
import { rewriteInstallLinks } from '@yaks/serving/install-icons'
import { MANIFEST } from '@yaks/platform/routes'
import { intoHead } from '@yaks/serving/woven'
import { openingHead } from '@yaks/web/opening'
import { releaseRecovery } from '@yaks/web/release-recovery'
import { importMap } from './page-imports.ts'
import { DOOR } from '@yaks/replay/privacy'
import { esc } from '@yaks/html/escape'

declare const YAK_HEAD_SCRIPTS: {
  open?: string
  opening?: string
  recovery?: string
} | undefined

let programs = typeof YAK_HEAD_SCRIPTS == 'undefined'
  ? undefined
  : YAK_HEAD_SCRIPTS

/** What the page scripts `names` import, preloaded (assets.ts
 * `scriptImports`): a phone fetches it beside the scripts, instead of
 * learning of each file from the one before. Each is at the site's root,
 * where the scripts and the import map name it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let imports = { '_a.js': ['_yak/chunk.A.js', '_yak/_react.1.js'], '_b.js': ['_yak/_react.1.js'] }
 * assertEquals(
 *   preloads(['_a.js', '_b.js', 'away.js'], imports),
 *   '<link rel="modulepreload" href="/_yak/chunk.A.js"><link rel="modulepreload" href="/_yak/_react.1.js">',
 * )
 * ```
 */
export let preloads = (names: Iterable<string>, imports = IMPORTS): string =>
  [...new Set([...names].flatMap((name) => imports[name] ?? []))]
    .map((at) => `<link rel="modulepreload" href="/${at}">`).join('')

/** Start the chat's modules before the parser reaches its transcript. */
export let chatPreloads = (env: Host): string =>
  [
    '_talk.js',
    '_words.js',
    '_page-client.js',
    'follow.js',
    'frames.js',
    'voice.js',
  ].map((name) => `<link rel="modulepreload" href="${asset(env, name)}">`)
    .join('\n') +
  '\n' +
  preloads(['_talk.js', '_talk-views.js', '_updates.js', '_inbox-actions.js'])

/** The same observer in platform pages and the platform's mounted editors. */
export let interaction = (env: Host, names = NAMES, base?: string) =>
  `<script type="module" src="${
    asset(env, '_interaction.js', names, base)
  }" data-yak-interaction="${
    base ? base + DATA_TIMING : url(env, INTERACTION_PATH)
  }"></script>`

/** What yaks.app's pages record for replay (@yaks/replay), and what they
 * never do: text is shown only in the site's public pages (sheets.ts
 * `sheeted`) and what a page marks `data-replay-show`, a conversation with an
 * Operator is an empty box, and the admin's pages are not recorded. */
export let REPLAY = {
  show: '[data-site-home], [data-replay-show]',
  block: '[data-conversation]',
  skip: [
    '/admin',
    '/login',
    '/logout',
    '/__yak/signin',
    '/connect',
    '/invite',
    '/i',
    '/oauth',
    '/space/*/confirm',
    '/space/*/delete',
  ],
}

/** The share of tabs recorded. Every one, while there are this few. */
export let RATE = 1

/** The tag that decides whether a page is recorded for replay, and loads the
 * recorder once it is (@yaks/replay/start). */
export let replay = (env: Host, names = NAMES) =>
  `<script type="module" src="${
    asset(env, '_replay.js', names)
  }" data-yak-replay="${
    esc(JSON.stringify({
      ...REPLAY,
      to: url(env, DOOR),
      record: asset(env, '_replay-record.js', names),
      rate: RATE,
    }))
  }"></script>`

// The face nearly every page's text is in, asked for before the sheet is parsed.
let FONT = 'nunito-latin.woff2'

export let styleHint = (href: string): string =>
  `<${href}>; rel=preload; as=style`

let faviconTag = (href: string) =>
  `<link rel="icon" href="${href}" type="image/png" sizes="32x32">`

// The home app supplies the page. The site supplies its install identity.
let brand = (html: string, file: (name: string) => string) => {
  let manifest = false
  let page = rewriteInstallLinks(html, (rel) => {
    if (rel.includes('manifest')) manifest = true
    return ''
  })
  return intoHead(
    page,
    faviconTag(file('favicon-32.png')) +
      `<link rel="apple-touch-icon" sizes="180x180" href="${
        file('apple-touch-icon.png')
      }">` +
      (manifest ? `<link rel="manifest" href="/${MANIFEST}">` : ''),
  )
}

/** The head's links for one of the site's sheets, after the reporter
 * (page-report.ts), which runs before any of the page's own scripts so a
 * break in them reaches the tracker, and what the page shows while it opens
 * or when opening fails (@yaks/web/opening), inline before the sheet so it
 * works when no file of the page does, and the site's favicon, which every page
 * wears from here so none goes without it. A page that already wears the
 * reporter (`reported`) is given no second one, which would file each of
 * its breaks twice. Inline setup in `beforeSheet` runs before CSS can hold
 * the script and stop the HTML parser. */
export let links = (
  env: Host,
  sheet: string,
  {
    names = NAMES,
    base,
    reported = false,
    sidecar = reported,
    favicon = true,
    beforeSheet = '',
    skins,
  }: {
    names?: typeof NAMES
    base?: string
    reported?: boolean
    sidecar?: boolean
    favicon?: boolean
    beforeSheet?: string
    skins?: Record<string, string>
  } = {},
) => {
  // The active link stays when laying a held page over this one. Its
  // server-rendered choice may predate a change made on Profile.
  let choices = skins
    ? ` data-key="skin" data-kept data-skins="${esc(JSON.stringify(skins))}"`
    : ''
  let at = (name: string) => asset(env, name, names, base)
  let reporter = reportTag(
    at('report.js'),
    url(env, '/'),
    env.CF_VERSION_METADATA?.id,
  ) + `<script data-yak-early-report>${EARLY_REPORT}</script>\n`
  let timed = base ? base + DATA_TIMING + '?open=1' : url(env, OPEN_PATH)
  let icon = favicon ? faviconTag(at('favicon-32.png')) : ''
  let opens = openingHead(
    {
      ...opening(at('apple-touch-icon.png'), url(env, '/api/report')),
      deployment: env.CF_VERSION_METADATA?.id,
      deployedAt: env.CF_VERSION_METADATA?.timestamp,
      retryBlank: base == null,
    },
    programs?.opening,
  )
  return `${opens}${base ? '' : releaseRecovery(programs?.recovery)}${
    reported ? '' : reporter
  }${
    reported
      ? ''
      : `<script data-yak-open="${timed}">${
        openScript(undefined, undefined, programs?.open)
      }</script>`
  }${interaction(env, names, base)}${base ? '' : replay(env, names)}
${sidecar ? '' : feedbackTag(at('edit.js'), base?.split('_web/assets/')[0])}
${
    base
      ? ''
      : `<script type="module" src="${
        at('_jump.js')
      }" fetchpriority="low"></script>`
  }
${icon}
<link rel="preload" href="${at(FONT)}" as="font" type="font/woff2" crossorigin>
${beforeSheet ? beforeSheet + '\n' : ''}<link rel="stylesheet" href="${
    at(sheet)
  }"${choices}>`
}

/** The feedback-only pill for pages with no other sidecar. */
export let feedbackTag = (script: string, mount?: string) =>
  `<script src="${
    esc(script)
  }" defer fetchpriority="low" data-yak-sidecar="${FEEDBACK_PILL}"${
    mount ? ` data-yak-at="${esc(mount)}"` : ''
  } data-sidecar-save="${
    mount ? esc(`${mount}api/${APP_SIDECAR_FOLD}`) : ACCOUNT_SIDECAR_FOLD
  }"></script>`

// The platform's scripts an app's page is woven (page-script.ts), the
// reporter first: the home app's pages come with them (site.ts `HOME`).
let WOVEN = /<script data-yak-at="[^"]*" data-yak-version="/
let SHEET = /<link rel="stylesheet" href="([\w-]+\.css)"\s*\/?>/

// A `src` or `href` naming a file at the site's root.
let NAMING = /\b(src|href)=(["'])\/?([\w.-]+)\2/g

/** A static page with its source's link swapped for what `links` says, the
 * nav's island beside it, beside its Sign in the link the island shows a
 * person signed in instead, and every other file of the site it
 * names at its content-made address. A page the home app served wears the
 * reporter already (`links`), and its island draws the pencil for a person
 * who may write it. The response preloads the sheet before the HTML arrives. */
export let sheeted = (html: string, env: Host, names = NAMES) => {
  let sheet = html.match(SHEET)?.[1]
  let woven = WOVEN.test(html)
  let preload = sheet ? styleHint(asset(env, sheet, names)) : undefined
  let body = brand(html, (name) => asset(env, name, names)).replace(
    /<head>/i,
    (head) => head + importMap((name) => asset(env, name, names)),
  )
    .replace(/<body([^>]*)>/i, (_, attrs: string) => {
      let classes = attrs.match(/\sclass=(?:"[^"]*"|'[^']*')/)?.[0] ?? ''
      return `<body${attrs.replace(classes, '')}><div data-site-home${classes}>`
    })
    .replace(/<\/body>/i, '</div></body>')
    .replace(
      SHEET,
      (_, name: string) =>
        links(env, name, {
          names,
          reported: woven,
          favicon: false,
          beforeSheet: island(
            asset(env, '_ready.js', names),
            woven ? asset(env, 'edit.js', names) : undefined,
          ),
        }),
    ).replace(
      '<header class="Top">',
      '<header class="AppShell_Bar Top">',
    ).replace(
      /<a\b[^>]*\sclass="[^"]*\bNav_SignIn\b[^"]*"[^>]*>[^<]*<\/a>/,
      (a) => html.includes('Nav_Open') ? a : a + markup(h(SiteDashboard, null)),
    )
    .replace(
      NAMING,
      (whole, attr, quote, name) =>
        names[name]
          ? `${attr}=${quote}${asset(env, name, names)}${quote}`
          : whole,
    )
  return { body, preload }
}

/** The source behind a content-made address, for one no longer deployed. */
export let named = (path: string) => {
  let [, name, ext] = path.match(/^\/_yak\/(.+)\.[0-9a-f]{10}(\.\w+)$/) ?? []
  return name ? `/${name}${ext}` : null
}

/** Serve the current flattened stylesheet when a page names one from an
 * earlier deploy. Its relative URLs still resolve from the same directory.
 * The browser must not keep these bytes under the old fingerprint. */
export let assetFile = async (
  req: Request,
  files: { fetch(req: Request): Promise<Response> },
  names = NAMES,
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
