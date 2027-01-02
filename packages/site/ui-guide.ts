// @yaks/ui's own guide at the apex (kept-page.ts `UI_GUIDE`): every kit,
// UX kit, theme and skin yaks.app installs, drawn by the page the box serves
// at `/ui` (@yaks/ui/routes `page`). A Worker reads no file, so the build
// makes its sheets (sheet-assets.ts `kit`), one of each theme's tokens and one
// of each skin's parts, and the page links the two it is dressed in.
import { url } from '@yaks/platform/host'
import type { Served } from './crawlers.ts'
import * as dashboard from '@yaks/dashboard/ui'
import * as friends from '@yaks/friends/ui'
import * as member from '@yaks/member/ui'
import * as release from '@yaks/release/ui'
import { type Beside, type Contributions, gather } from '@yaks/ui/contributions'
import { dressed, page } from '@yaks/ui/routes'
import * as base from '@yaks/ui/ui'
import { ux } from '@yaks/ux/ui'
import { asset } from '@yaks/platform/site-assets'

/** What the guide shows: the ./ui facets of the packages yaks.app wears. */
export let UI: Contributions = gather([
  base,
  member,
  friends,
  dashboard,
  release,
  { ux },
])

let { allThemes, allSkins } = dressed(undefined, undefined, UI)

/** The sheet of a theme's tokens. */
export let themeSheet = (theme: string): string => `_guide.theme.${theme}.css`

/** The sheet of the parts as a skin draws them (`base`, the kit's own). */
export let skinSheet = (skin: string): string => `_guide.skin.${skin}.css`

/** Every theme and skin the guide offers, by name. */
export let THEMES: string[] = Object.keys(allThemes)
export let SKINS: string[] = ['base', ...Object.keys(allSkins)]

/** Every sheet the guide links. */
export let SHEETS: string[] = [
  ...THEMES.map(themeSheet),
  ...SKINS.map(skinSheet),
]

/** The specimens as the iPhone draws them in a skin. */
export let phoneSheet = (skin: string): string => `_guide.iphone.${skin}.json`

/** The guide, dressed as the query asks. Public, and kept from search like
 * the site's style guide. */
export let answer = async (req: Request, env: Served): Promise<Response> => {
  let q = new URL(req.url).searchParams
  let html = await page(
    q.get('theme') ?? 'clover',
    q.get('scheme') ?? undefined,
    q.get('skin') ?? 'clover',
    {
      ...UI,
      beside: {
        iPhone: async (_, skin): Promise<Beside> => {
          let drawn = await env.ASSETS.fetch(
            new Request(url(env, `/${phoneSheet(skin)}`)),
          )
          if (!drawn.ok) {
            throw new Error(`the iPhone's ${skin}: ${drawn.status}`)
          }
          return await drawn.json()
        },
      },
    },
    (_, theme, skin) =>
      [themeSheet(theme), skinSheet(skin)].map((name) =>
        `<link rel="stylesheet" href="${asset(env, name)}">`
      ).join(''),
  )
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'x-robots-tag': 'noindex, follow',
    },
  })
}
