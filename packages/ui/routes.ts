/** The static guide composes the installed ./ui facets. Query links select
 * theme, skin and colour scheme without loading any client script. A host
 * that reads no files (a Worker) draws the same page with sheets it built
 * (`Dress`). */
import type { Route } from '@yaks/api'
import { bytes } from '@yaks/api/asset'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Contents, Guide, title } from './guide.ts'
import { kits, skins, stylesheet, themes } from './kit.ts'
import { Pairs } from './Pairs.ts'
import { Panes } from './Panes.ts'
import { Tabs } from './Tabs.ts'
import type { Composition, Contributions, Skin, Theme } from './theme.ts'

let schemes = ['system', 'light', 'dark']
let base: Contributions = { kits, themes, skins }
let tabs = (all: string[], on: string, href: (pick: string) => string) =>
  h(
    Tabs,
    {},
    all.map((pick) =>
      h(
        Tabs.Tab,
        { key: pick, href: href(pick), mod: pick == on && 'on' },
        pick,
      )
    ),
  )

/** What a query names: a theme and a skin among those installed, the
 * defaults where it names none, and every theme and skin it could name. */
export let dressed = (
  theme: string = Object.keys(themes)[0],
  skin: string = Object.keys(skins)[0],
  contributed: Contributions = base,
): {
  c: Composition
  t: string
  k: string
  allThemes: Record<string, Theme>
  allSkins: Record<string, Skin>
} => {
  let available = {
    kits: { ...kits, ...contributed.kits },
    themes: { ...themes, ...contributed.themes },
    skins: { ...skins, ...contributed.skins },
    ux: contributed.ux,
  }
  let t = available.themes[theme] ? theme : Object.keys(available.themes)[0]
  let k = available.skins[skin] ? skin : 'base'
  let c: Composition = {
    kits: available.kits,
    ux: available.ux,
    theme: available.themes[t],
    skin: available.skins[k],
  }
  return { c, t, k, allThemes: available.themes, allSkins: available.skins }
}

// A file a sheet points at (a skin's pencil, its grain), which stylesheet()
// names by its whole address: the page asks the guide for it beside itself.
let FILED = /url\("(file:\/\/[^"#]+)(#[^"]*)?"\)/g
let TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  webp: 'image/webp',
  png: 'image/png',
  woff2: 'font/woff2',
}

/** What puts composition `c`, the theme and skin named `theme` and `skin`,
 * into the guide's head: a `<style>` or the `<link>`s of sheets built ahead. */
export type Dress = (
  c: Composition,
  theme: string,
  skin: string,
) => string | Promise<string>

/** The whole sheet inline, the files it points at asked of the guide beside
 * the page (`/ui/file`). */
let inline: Dress = async (c, theme, skin) =>
  `<style>${
    (await stylesheet(c)).replace(
      FILED,
      (_, at, fragment = '') =>
        `url("ui/file?${new URLSearchParams({ theme, skin, at })}${fragment}")`,
    )
  }</style>`

/** The guide's page, using contributions gathered by the page's host. */
export let page = async (
  theme?: string,
  scheme = 'system',
  skin?: string,
  contributed: Contributions = base,
  dress: Dress = inline,
): Promise<string> => {
  let { c, t, k, allThemes, allSkins } = dressed(theme, skin, contributed)
  let beside = Object.fromEntries(
    await Promise.all(
      Object.entries(contributed.beside ?? {}).map(async ([platform, draw]) =>
        [platform, await draw(c, k)] as const
      ),
    ),
  )
  let s = schemes.includes(scheme) ? scheme : 'system'
  let at = (theme: string, scheme: string, skin: string) =>
    `?${new URLSearchParams({
      theme,
      scheme,
      skin,
    })}`
  let switches = h(
    Pairs,
    {},
    h(Pairs.Key, {}, 'theme'),
    h(
      Pairs.Value,
      {},
      tabs(Object.keys(allThemes), t, (pick) => at(pick, s, k)),
    ),
    h(Pairs.Key, {}, 'scheme'),
    h(Pairs.Value, {}, tabs(schemes, s, (pick) => at(t, pick, k))),
    h(Pairs.Key, {}, 'skin'),
    h(
      Pairs.Value,
      {},
      tabs(['base', ...Object.keys(allSkins)], k, (pick) => at(t, s, pick)),
    ),
  )
  let shell = h(
    Panes,
    {},
    h(
      Panes.Pane,
      { mod: 'nav' },
      h(Panes.Top, {}, switches),
      h(
        Panes.Body,
        {},
        h(Contents, {
          composition: c,
          entry: (stop: string) => ({ href: `#${stop}` }),
        }),
      ),
    ),
    h(
      Panes.Pane,
      { mod: 'main' },
      h(Panes.Body, {}, h(Guide, { composition: c, beside })),
    ),
  )
  let forced = s == 'system' ? '' : ` style="color-scheme: ${s}"`
  return `<!doctype html><html${forced}><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">' +
    `<title>${title}</title>${await dress(c, t, k)}</head>` +
    `<body>${renderToString(shell)}</body></html>`
}

/** A file the page's sheet points at, and only such a file. */
let file = async (q: URLSearchParams, contributed?: Contributions) => {
  let at = q.get('at') ?? ''
  let { c } = dressed(
    q.get('theme') ?? undefined,
    q.get('skin') ?? undefined,
    contributed,
  )
  if (!at || !(await stylesheet(c)).includes(`url("${at}`)) {
    return new Response('not a file of this guide', { status: 404 })
  }
  let type = TYPES[at.split('.').pop()!] ?? 'application/octet-stream'
  return new Response(await bytes(new URL(at)), {
    headers: { 'content-type': type },
  })
}

/** A host passes its gathered facets; a standalone guide shows the base. */
export let routes = (host?: { ui: Contributions }): Route[] => [{
  method: 'GET',
  path: '/ui',
  handle: async (req) => {
    let q = new URL(req.url).searchParams
    return new Response(
      await page(
        q.get('theme') ?? undefined,
        q.get('scheme') ?? undefined,
        q.get('skin') ?? undefined,
        host?.ui,
      ),
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    )
  },
}, {
  method: 'GET',
  path: '/ui/file',
  handle: (req) => file(new URL(req.url).searchParams, host?.ui),
}]
