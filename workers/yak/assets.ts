// yaks.app's own files, as a browser fetches them from Cloudflare's ASSETS,
// said as data and written into public/ by @yaks/web/assets `write`.
//
// Made, and gitignored: the store client an app's pages import
// (the app binding of @yaks/client) is `_client.js`, served at
// `./api/client.js`. The page can draw its HTTP result before loading the live
// replica. Feature modules load when the app uses them. The browser modules of packages and of
// this Worker the platform's pages load, each with all it imports. The
// Operator chat page's words (`_words.js`, @yaks/operator/page-words). The site's own
// pages (site/mod.ts) and the documentation's (docs.ts `DRAWINGS`). And the
// kit's share of the look (sheet-assets.ts `kit`), with what it points at
// under `_ui/`. Those last three are drawn
// (`drawn`), from modules loaded only to draw them, so what only names the
// files by their bytes loads none.
//
// Named by their bytes, so a later page never asks again (`planned`): the
// stylesheets, each root with its `@import`s written in place, so a page
// waits on one fetch instead of a chain, and its `light-dark()` pairs said
// again in halves (@yaks/ui `halved`); what a sheet points at (the pencil,
// the paper, the fonts); and the scripts and icons the pages name. Each
// keeps answering at its own address too, as pages already shipped name it.
import { type Asset, make, plan, reading, write } from '@yaks/web/assets'
import { CHUNK } from '@yaks/cli/page'
import { parse } from 'es-module-lexer/js'
import { halved } from '@yaks/ui'
import { compactStyle } from '@yaks/esbuild/inline'
import {
  doorScript,
  homeFigures,
  homeScript,
  homeStyle,
  layout,
  skyScript,
  skyStyle,
} from '@yaks/site/home/assets'
import { playerStyle } from '@yaks/replay/assets'
import {
  FEEDBACK_PILL,
  nativeSkin,
  sidecarScript,
  SKINS,
} from '@yaks/identity/skins'
import { kitAssets, nativeLooks, productSkin } from '@yaks/identity/skin-assets'
import { operatorChatScript } from '../../packages/operator/operator-chat-asset.ts'
import { kit } from '@yaks/site/sheet-assets'
import { SHEETS } from '@yaks/site/ui-guide'
import { AGENT, MARKDOWN } from '../../plugins/yaks-app/docs.ts'
import { docFile } from '../../plugins/yaks-app/files.ts'
import { pageDocs } from '@yaks/operator/page-words'
import { chatAssets } from '@yaks/operator/page-assets'
import { pageAssets, pageFiles, pageSheets } from '@yaks/site/page-assets'
import { SHARED } from '@yaks/site/page-imports'
import {
  CLIENT_IMPORTS,
  CLIENT_MODULES,
} from '../../packages/store/client-modules.ts'
import { cornerTools, pinned } from '../../packages/serving/corner.js'

let here = (path: string) => new URL(path, import.meta.url)
let of = (specifier: string) => new URL(import.meta.resolve(specifier))

// Each classic script can be woven inline or loaded on its own.
let cornerPiece = (name: string): Asset => ({
  name,
  named: true,
  body: async () => {
    let piece = await Deno.readTextFile(here('../../packages/serving/' + name))
    return `;(() => {\nlet pinned = (${pinned})\nlet { inCorner, previewed, shade, withBody } = (${cornerTools})()\n${piece}\n})()\n`
  },
})

// A bundle a page runs as a classic script, woven inline or by its address.
// Wrapped, so none of its names land in the scope it shares with an app's own
// scripts, where an app declaring the same name would not run at all.
let classic = (name: string, bundle: URL): Asset => ({
  name,
  named: true,
  body: async (signal) => {
    let code = await make({ name, bundle }, signal)
    let text = typeof code == 'string' ? code : new TextDecoder().decode(code)
    return `;(() => {\n${text}\n})()\n`
  },
})

// What the page scripts leave to the page to load once (@yaks/site/page-imports).
let external = Object.keys(SHARED)
let paged = { external }
/** The files of the site but those it draws (`drawn`). */
export let ASSETS: Asset[] = [
  ...pageAssets,
  ...pageFiles,
  ...pageSheets,
  // The apex links this even where the home app has not been released.
  {
    name: 'manifest.webmanifest',
    file: here('../../apps/home/manifest.webmanifest'),
  },
  ...chatAssets,
  ...[...MARKDOWN, `${AGENT.path}.md`].map((path) => ({
    name: path.slice(1),
    file: docFile(path),
  })),
  { name: '_client.js', bundle: of('@yaks/store/client'), named: true },
  { name: '_operator-chat.js', body: operatorChatScript },
  ...Object.values(CLIENT_MODULES).map((name) => ({
    name,
    bundle: here('../../packages/store/' + name),
  })),
  ...Object.entries(CLIENT_IMPORTS).map(([name, external]) => ({
    name,
    bundle: here('../../packages/store/' + name),
    external,
  })),
  { name: '_draft.js', bundle: of('@yaks/draft/browser') },
  { name: '_outbox.js', bundle: of('@yaks/sync/outbox') },
  { name: '_wire.js', bundle: of('@yaks/vocab/wire') },
  {
    name: '_giving.js',
    bundle: of('@yaks/selling/giving-browser'),
    named: true,
  },
  {
    name: '_embedded-payment.js',
    bundle: of('@yaks/selling/embedded-payment'),
    named: true,
  },
  { name: 'chart.js', bundle: here('./chart.js'), named: true },
  { name: 'data.js', bundle: of('@yaks/data-editor/editor') },
  classic('release.js', here('../../packages/serving/release-entry.js')),
  cornerPiece('badge.js'),
  cornerPiece('edit.js'),
  // Edit mode on an app's page, loaded by its pencil.
  { name: '_edit.js', bundle: of('@yaks/serving/edit-mode') },
  // Each native download and each hosted side-car carries one skin.
  ...SKINS.map(({ name }): Asset => ({
    name: nativeSkin(name),
    body: () => JSON.stringify(nativeLooks(name)),
  })),
  { name: '_feedback.js', bundle: of('@yaks/feedback/browser') },
  ...[...SKINS, { name: '' }].map(({ name }): Asset => ({
    name: name ? sidecarScript(name) : FEEDBACK_PILL,
    body: async (signal) => {
      let code = await make({
        name: name ? sidecarScript(name) : FEEDBACK_PILL,
        bundle: of(
          name ? '@yaks/operator/app-sidecar' : '@yaks/friends/feedback-corner',
        ),
      }, signal)
      let { appSidecarLook } = await import('@yaks/operator/app-sidecar-view')
      let text = typeof code == 'string'
        ? code
        : new TextDecoder().decode(code as Uint8Array)
      return `${text}\nexport let look = ${
        JSON.stringify(await appSidecarLook(name, !name))
      };\n`
    },
  })),
  {
    name: '_operator-page-image.js',
    bundle: of('@yaks/operator/operator-page-image'),
  },
  // A walled draft's own drawing, outline, screen answers and controls, for
  // the frame page around it (public/location.js).
  { name: '_framed-draft.js', bundle: of('@yaks/serving/framed-draft') },
  {
    name: '_settings.js',
    bundle: of('@yaks/connections/settings-browser'),
    ...paged,
    named: true,
  },
  // The service worker (./service-worker.ts), at the root it serves, and
  // again at the address browsers that allowed notifications registered.
  { name: 'worker.js', bundle: here('./service-worker.ts') },
  { name: 'push.js', bundle: here('./service-worker.ts') },
  { name: '_sort.js', bundle: here('./sort.ts'), ...paged },
  // The Friends page kept current (@yaks/platform/friends-browser).
  {
    name: '_friends.js',
    bundle: of('@yaks/friends/friends-browser'),
    ...paged,
    named: true,
  },
  // The Profile page kept current (@yaks/identity/profile-browser).
  {
    name: '_profile.js',
    bundle: of('@yaks/identity/profile-browser'),
    ...paged,
    named: true,
  },
  // The sign-in card's passkeys (@yaks/identity/passkey-browser).
  {
    name: '_passkey.js',
    bundle: of('@yaks/identity/passkey-browser'),
    ...paged,
    named: true,
  },
  // The Shared with you page kept current (@yaks/member/shared-browser).
  {
    name: '_shared.js',
    bundle: of('@yaks/member/shared-browser'),
    ...paged,
    named: true,
  },
  // A space's Apps page kept current (@yaks/dashboard/space-apps-browser).
  {
    name: '_apps.js',
    bundle: of('@yaks/dashboard/space-apps-browser'),
    ...paged,
    named: true,
  },
  // The MCP tools called by hand (@yaks/connector/mcp-repl-browser).
  {
    name: '_mcp-repl.js',
    bundle: of('@yaks/connector/mcp-repl-browser'),
    ...paged,
    named: true,
  },
  // Agents and New app kept current (@yaks/connector/agents-browser).
  {
    name: '_agents.js',
    bundle: of('@yaks/connector/agents-browser'),
    ...paged,
    named: true,
  },
  // A space's Connections kept current
  // (@yaks/connections/connections-browser).
  {
    name: '_connections.js',
    bundle: of('@yaks/connections/connections-browser'),
    ...paged,
    named: true,
  },
  // A recovery key made in the browser, loaded when one is asked for
  // (@yaks/connections/recovery-browser).
  {
    name: '_recovery.js',
    bundle: of('@yaks/connections/recovery-browser'),
  },
  // A space's People page kept current (@yaks/member/people-browser).
  {
    name: '_people.js',
    bundle: of('@yaks/member/people-browser'),
    ...paged,
    named: true,
  },
  // A space's Visits kept current (@yaks/visits/visits-browser).
  {
    name: '_visits.js',
    bundle: of('@yaks/visits/visits-browser'),
    ...paged,
    named: true,
  },
  // A space's Billing kept current (@yaks/billing/plan-browser).
  {
    name: '_billing.js',
    bundle: of('@yaks/billing/plan-browser'),
    ...paged,
    named: true,
  },
  // A space's Trash kept current (@yaks/directory/trash-browser).
  {
    name: '_trash.js',
    bundle: of('@yaks/directory/trash-browser'),
    ...paged,
    named: true,
  },
  // A space's Selling kept current
  // (@yaks/selling/payment-browser).
  {
    name: '_payment.js',
    bundle: of('@yaks/selling/payment-browser'),
    ...paged,
    named: true,
  },
  // A space's Settings and Domains kept current
  // (@yaks/dashboard/space-pages-browser).
  {
    name: '_space-pages.js',
    bundle: of('@yaks/dashboard/space-pages-browser'),
    ...paged,
    named: true,
  },
  classic('_install.js', of('@yaks/serving/install-browser')),
  { name: '_replay-view.js', bundle: of('@yaks/replay/view'), named: true },
  { name: '_replay-view.css', file: playerStyle, named: true },
  { name: '_home.css', file: homeStyle, named: true },
  { name: '_layout.css', file: layout },
  {
    name: '_style-guide.css',
    body: () => "@import url('_ui.css');\n@import url('_layout.css');",
    named: true,
  },
  { name: '_home.js', bundle: homeScript, named: true },
  ...homeFigures,
  { name: 'sky.js', file: skyScript, named: true },
  { name: '_sky.css', file: skyStyle, named: true },
  { name: 'door.js', file: doorScript, named: true },
  { name: 'style.css', named: true },
  // The kit's own guide's sheets, drawn with the kit's (sheet-assets.ts).
  ...SHEETS.map((name) => ({ name, named: true })),
  ...[
    'cta.js',
    'saving.js',
    'location.js',
    'seen.js',
    'visit.js',
    'township-dues.js',
    'carousel.js',
    'wander.js',
  ].map((name) => ({ name, named: true })),
]

/** Each named file's address of its bytes, and the bytes, as the build left
 * them in `dir`. */
/** The stylesheet as published at its content-made address. */
export let publishedStyle = (css: string): string => compactStyle(halved(css))

export let planned = (dir: string) => plan(ASSETS, reading(dir), publishedStyle)

/** What each page script imports beside itself, by path from the site's
 * root: its chunks, the shared modules it leaves to the page's import map
 * (@yaks/site/page-imports) at the names their bytes give them (`names`), and what
 * those import in turn. A page naming the script preloads them (@yaks/site/sheets
 * `preloads`), so a phone fetches them at once, not each after the one that
 * imports it. */
export let scriptImports = (
  dir: string,
  names: Record<string, string>,
): Record<string, string[]> => {
  let read = reading(dir)
  let imported = (name: string) =>
    parse(new TextDecoder().decode(read(name)))[0]
      .flatMap(({ d, n }) => d < 0 && n ? [n] : [])
  let walk = (name: string, found: Set<string>) => {
    for (let specifier of imported(name)) {
      let asset = SHARED[specifier]
      let at = asset ? names[asset] ?? asset : specifier.slice(1)
      if (!asset && !specifier.startsWith('/' + CHUNK + '.')) continue
      if (found.has(at)) continue
      found.add(at)
      walk(asset ?? at, found)
    }
    return found
  }
  return Object.fromEntries(
    ASSETS.filter((asset) => asset.bundle && (asset.split || asset.external))
      .map((asset) => [asset.name, [...walk(asset.name, new Set())]]),
  )
}

/** What the build draws: the Operator store's words as its chat page's
 * graph holds them, the site's pages, the documentation's (docs.ts
 * `DRAWINGS`), the admin's inspectors (config.ts `inspectorPlugins`), the kit's
 * sheet, and the puppeteer a script's browser runs. */
export let drawn = async (): Promise<Asset[]> => {
  let [
    { page, PAGES },
    { operatorVocab },
    sheet,
    docs,
    { made: inspector },
    { directoryInspectorPlugins, inspectorPlugins },
    { DIRECTORY_INSPECTOR, INSPECTOR, inspectorSheet },
    { styles },
    { app: browse },
  ] = await Promise.all([
    import('./site/mod.ts'),
    import('./operator-store.ts'),
    kit(),
    import('../../plugins/yaks-app/docs.ts'),
    import('@yaks/web/canvas'),
    import('./config.ts'),
    import('@yaks/serving/web-page'),
    import('@yaks/web/page'),
    import('@yaks/browse/web'),
  ])
  let markdown = (file: string) => Deno.readTextFile(docFile(file))
  return [
    {
      name: '_words.js',
      body: () =>
        `export default ${JSON.stringify(pageDocs(operatorVocab.docs))}\n`,
    },
    {
      name: `_web/${INSPECTOR}`,
      body: async (signal) => await inspector(inspectorPlugins, {}, signal),
    },
    {
      name: `_web/${DIRECTORY_INSPECTOR}`,
      body: async (signal) =>
        await inspector(
          directoryInspectorPlugins,
          { offers: ['@yaks/directory'] },
          signal,
        ),
    },
    // The inspectors wear yaks.app's skins, with the font and textures its
    // other pages load.
    ...SKINS.map(({ name }) => ({
      name: `_web/${inspectorSheet(name)}`,
      body: async () => {
        let { theme, skin } = productSkin(name)
        return "@import url('/_nunito.css');\n" +
          kitAssets()(await styles(browse, { theme, skin }))
            .replaceAll('url("_ui/', 'url("/_ui/')
      },
    })),
    ...Object.keys(PAGES).map((name) => ({ name, body: () => page(name) })),
    ...docs.DRAWINGS.map((path) => ({
      name: docs.drawingAt(path).slice(1),
      body: () => docs.drawn(path, markdown),
    })),
    {
      name: '_puppeteer.js',
      body: async () => (await import('./puppeteer-asset.ts')).puppeteer(),
    },
    ...sheet,
  ]
}

/** Write every file into `to`, leaving none of an earlier build's names or
 * kit behind. */
export let build = async (to = here('./public/').pathname) =>
  write(to, [...ASSETS, ...await drawn()], {
    fresh: ['_ui', '_docs', 'docs'],
    sheet: publishedStyle,
  })

if (import.meta.main) await build()
