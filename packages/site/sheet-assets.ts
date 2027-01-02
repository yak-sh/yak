// The kit's share of yaks.app's look: @yaks/ui's Clover for the product and Pencil
// on Home, each composed with the parts the pages wear in yaks.app's cascade
// layers, and the sheets of the kit's own guide (ui-guide.ts), with what they
// point at under `_ui/`. The build writes them beside the rest of the site's
// files (assets.ts), gitignored as `_client.js` is.
import {
  appControlsStylesheet,
  appGuide,
  buttonStylesheet,
  type Composition,
  kit as parts,
  sheets,
  stylesheet,
} from '@yaks/ui'
import { kits as dashboard } from '@yaks/dashboard/ui'
import { kits as friends } from '@yaks/friends/ui'
import { kits as member } from '@yaks/member/ui'
import { kits as release } from '@yaks/release/ui'
import { phone } from '@yaks/native/ui'
import { dressed } from '@yaks/ui/routes'
import {
  APP_CONTROLS_CSS,
  APP_GUIDE_CSS,
  APP_SHELL_CSS,
  APP_SPECIMENS_JS,
  appSpecimens,
} from '@yaks/release/app-starter'
import {
  phoneSheet,
  SKINS,
  skinSheet,
  THEMES,
  themeSheet,
  UI as GUIDE,
} from './ui-guide.ts'
import type { Asset } from '@yaks/web/assets'
import { kitSheet, SKINS as choices } from '@yaks/identity/skins'
import { kitAssets, productSkin } from '@yaks/identity/skin-assets'

/** The kit's parts yaks.app's pages wear, in the order their sheets go,
 * which settles a tie, the order controls.css had them in: rows before the
 * card holding them (a card's child shrinks), a card before what rides one
 * or sits in one (a report's gap). The style guide wears
 * the catalog and the gallery the kit shows its parts in. */
export let WORN: string[] = [
  'base',
  'Button',
  'Field',
  'Search',
  'Select',
  'Choices',
  'Match',
  'Save',
  'Chip',
  'Chips',
  'Address',
  'Rows',
  'Tile',
  'Card',
  'Plan',
  'Section',
  'Layer',
  'Modal',
  'Dock',
  'Meter',
  'Reason',
  'Setup',
  'Sidecar',
  'Dot',
  'State',
  'Badge',
  'Group',
  'Form',
  'At',
  'Drop',
  'DropField',
  'More',
  'Menu',
  'Body',
  'Notice',
  'Toast',
  'ErrorNotice',
  'Loading',
  'Copy',
  'Empty',
  'Report',
  'Chart',
  'Metrics',
  'Funnel',
  'Table',
  'Tabs',
  'Icon',
  'Glyph',
  'Logo',
  'Tip',
  'Time',
  'Stamp',
  'Overlay',
  'SideNav',
  'Contents',
  'Check',
  'Pills',
  'Catalog',
  'Gallery',
  'Cards',
  'Identity',
  'Toolbar',
  'Transcript',
  'Highlight',
  'Attachments',
  'Lightbox',
  'Annotated',
  'Preview',
  'Palette',
  'Composer',
  'Popover',
  'Skip',
  'Head',
  'Shell',
  'AppShell',
  'IconButton',
  'Pairs',
  'Diff',
  'Stack',
]

/** What yaks.app wears of the kit. */
export let worn: Composition = {
  kits: {
    base: Object.fromEntries(WORN.map((name) => [name, parts[name]])),
    ...member,
    ...friends,
    ...dashboard,
    ...release,
  },
  ...productSkin(),
}

/** The site's kit stylesheets, by part. */
export let kitSheets = (): ReturnType<typeof sheets> => sheets(worn)

/** The layer of yaks.app's each piece of the kit's sheet sits in: the theme
 * its tokens, the document its base, every part a component, but the side and
 * the Updates and version cards sections: their rules settle how other parts sit in
 * them. */
let layer = (piece: string) =>
  piece == 'theme'
    ? 'tokens'
    : piece == 'base'
    ? 'base'
    : ['Sidebar', 'Update', 'Offer', 'Version'].includes(piece)
    ? 'sections'
    : 'components'

// The guide's sheets: each theme's tokens, and each skin's parts, which no
// theme changes.
let guide = (): Promise<[string, string][]> => {
  let dressing = (theme?: string, skin?: string) =>
    sheets(dressed(theme, skin, GUIDE).c)
  let tokens = THEMES.map(async (theme): Promise<[string, string]> => [
    themeSheet(theme),
    (['clover', 'linen'].includes(theme)
      ? "@import url('_nunito.css');\n"
      : '') + (await dressing(theme)).find(([piece]) => piece == 'theme')![1],
  ])
  let drawn = SKINS.map(async (skin): Promise<[string, string]> => [
    skinSheet(skin),
    (await dressing(undefined, skin)).filter(([piece]) => piece != 'theme')
      .map(([, css]) => css).join('\n'),
  ])
  return Promise.all([...tokens, ...drawn])
}

/** The kit's sheet in yaks.app's cascade layers, so nothing of the kit's
 * outranks a rule of the site's, the guide's sheets, and the files they point
 * at, by address. */
export let kit = async (): Promise<Asset[]> => {
  let pointed = new Map<string, URL>()
  let filed = kitAssets(pointed)
  let wornSheets = await kitSheets()
  let feedback = filed(
    wornSheets.filter(([name]) => ['Notice', 'Toast'].includes(name))
      .map(([, css]) => css).join('\n'),
  )
  let layered = (name: string, parts: [string, string][]) => {
    let css = filed(
      parts.map(([piece, css]) => `@layer ${layer(piece)} {\n${css}\n}`).join(
        '\n',
      ),
    )
    return {
      name,
      body: () => `@layer tokens, base, components, sections;\n${css}\n`,
    }
  }
  let variants = await Promise.all(
    choices.map(async ({ name }, i) =>
      layered(
        kitSheet(name),
        i
          ? await sheets({ kits: worn.kits, ...productSkin(name) })
          : wornSheets,
      )
    ),
  )
  let buttons = await buttonStylesheet()
  let appGuideSheet = filed(await stylesheet(appGuide))
  let appControls = filed(await appControlsStylesheet())
  let guides = (await guide()).map(([name, sheet]) => {
    let body = filed(sheet)
    return { name, body: () => body }
  })
  return [
    { name: APP_GUIDE_CSS.slice(1), body: () => appGuideSheet },
    { name: APP_CONTROLS_CSS.slice(1), body: () => appControls },
    { name: APP_SPECIMENS_JS.slice(1), body: appSpecimens },
    { name: '_button.css', body: () => buttons },
    { name: '_feedback.css', body: () => feedback },
    {
      name: '_tabs.css',
      file: new URL(import.meta.resolve('@yaks/ui/Tabs.css')),
    },
    ...variants,
    {
      name: APP_SHELL_CSS.slice(1),
      file: new URL(import.meta.resolve('@yaks/ui/AppShell.css')),
    },
    {
      name: '_surface.css',
      file: new URL(import.meta.resolve('@yaks/ui/Surface.css')),
    },
    ...guides,
    // Painted here, so the Worker that answers the guide loads no painter.
    ...SKINS.map((skin) => ({
      name: phoneSheet(skin),
      body: () => JSON.stringify(phone(dressed(undefined, skin, GUIDE).c)),
    })),
    ...[...pointed].map(([name, file]) => ({ name, file })),
  ]
}
