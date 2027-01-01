// The files every platform page's document loads (./document.ts), said as data
// for whoever builds or serves them (@yaks/web/assets).
import * as io from '@yaks/file/io'
import type { Asset } from '@yaks/web/assets'
import { kitSheet, pageSheet, SKINS } from '@yaks/identity/skins'
import { SHARED } from './page-imports.ts'

let here = (path: string) => new URL(path, import.meta.url)
let of = (specifier: string) => new URL(import.meta.resolve(specifier))

// What a page's scripts leave to the page to load once.
let paged = { external: Object.keys(SHARED) }

export let pageAssets: Asset[] = [
  { name: '_overlays.js', bundle: here('./overlay-browser.ts'), named: true },
  // A signed-in page kept by that worker (@yaks/web/keep), loaded beside
  // the navigator (@yaks/site/document).
  { name: '_keep.js', bundle: here('./keep-browser.ts'), named: true },
  // React and React DOM, for every platform page (@yaks/site/page-imports).
  { name: '_react.js', bundle: here('./page-react.ts'), named: true },
  // The Operator chat's conversation (@yaks/operator/operator-rows), for its page alone.
  { name: '_page-client.js', bundle: of('@yaks/client'), named: true },
  {
    name: '_dates.js',
    bundle: of('@yaks/dashboard/dates-browser'),
    named: true,
  },
  { name: '_drop.js', bundle: of('@yaks/ui/drop-page'), named: true },
  // A field that reads its value from a file (@yaks/site/document).
  {
    name: '_drop-field.js',
    bundle: of('@yaks/ux/drop-field-browser'),
    named: true,
  },
  // A signed-in page's links followed in place (@yaks/site/document).
  { name: '_navigate.js', bundle: of('@yaks/web/navigate'), named: true },
  { name: '_ready.js', bundle: of('@yaks/web/ready'), named: true },
  // A link off the page's site opens in a new tab (every page shell).
  { name: 'away.js', bundle: of('@yaks/web/away'), named: true },
  {
    name: '_interaction.js',
    bundle: of('@yaks/serving/interaction-browser'),
    named: true,
  },
  {
    name: '_jump.js',
    bundle: of('@yaks/dashboard/jump-browser'),
    named: true,
    ...paged,
  },
  { name: '_search.js', bundle: of('@yaks/ux/search-browser'), named: true },
  // A list's conditions as pills, and its orders (@yaks/ux Refine).
  {
    name: '_refine.js',
    bundle: of('@yaks/ux/refine-browser'),
    named: true,
    ...paged,
  },
  // A Select opens the kit's list of its choices (@yaks/site/document).
  { name: '_select.js', bundle: of('@yaks/ux/select-browser'), named: true },
  // A form the browser sends shows it is sending (@yaks/site/document).
  { name: '_sending.js', bundle: of('@yaks/ux/sending'), named: true },
  // A swipe sideways on a phone opens the page's sidebar (pages.ts).
  { name: '_swipe.js', bundle: of('@yaks/ux/swipe'), named: true },
  // A pane's edge dragged to resize it (frame.ts `grip`).
  { name: '_resize.js', bundle: of('@yaks/ux/resize'), named: true },
  { name: '_fit-list.js', bundle: of('@yaks/ux/fit-list'), named: true },
  {
    name: '_composer.js',
    bundle: of('@yaks/ux/composer-browser'),
    named: true,
  },
  {
    name: '_image-fallback.js',
    bundle: of('@yaks/ux/image-fallback'),
    named: true,
  },
  { name: '_contents.js', bundle: of('@yaks/ui/contents'), named: true },
  // Session replay (@yaks/replay): the gate every platform page loads
  // (@yaks/site/sheets `replay`), the recorder it loads for a tab it records, and
  // the admin's player and heatmap with the player's sheet.
  { name: '_replay.js', bundle: of('@yaks/replay/start'), named: true },
  { name: '_replay-record.js', bundle: of('@yaks/replay/record'), named: true },
]

let kept = (name: string, named = false): Asset => ({
  name,
  file: here('./static/' + name),
  ...named ? { named } : {},
})

/** The files kept as they are: the page's classic scripts, its icons, its
 * font and the yak (./mascot.ts). */
export let pageFiles: Asset[] = [
  // What breaks in a page is told to the tracker.
  { name: 'report.js', file: of('@yaks/tracker/page'), named: true },
  kept('deploy.js', true),
  kept('idle.js', true),
  kept('favicon-32.png', true),
  kept('apple-touch-icon.png', true),
  kept('connector-512.png'),
  kept('yak.webp'),
  kept('og.png'),
  ...['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese']
    .map((subset) => kept(`nunito-${subset}.woff2`)),
  ...[...io.readDirSync(here('./static/mascot/'))]
    .map(({ name }) => kept('mascot/' + name)),
]

/** A page's stylesheets, one root for each skin, over the kit's
 * (./sheet-assets.ts `kit`). */
export let pageSheets: Asset[] = [
  kept('site.css'),
  { name: '_nunito.css', file: here('./nunito.css') },
  {
    name: '_connected-activity.css',
    file: of('@yaks/connector/connected-activity.css'),
  },
  { name: '_connections.css', file: of('@yaks/connections/connections.css') },
  { name: '_pages-layout.css', file: of('@yaks/dashboard/pages.css') },
  ...SKINS.map(({ name }) => ({
    name: pageSheet(name),
    named: true,
    body: () =>
      `@import url('${kitSheet(name)}');\n@import url('_pages-layout.css');`,
  })),
]
