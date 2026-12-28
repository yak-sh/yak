// The canvas, exported as `@yaks/web/canvas`: the module `/web/app.js`
// answers, the configured application mounted with the views of every plugin
// that draws, bundled for the browser (@yaks/cli/page `bundle`).
//
// Its recipe says what it is made of by name, the same in a checkout and in a
// release, so a release makes a fresh install's canvas ahead (`prepare`, run
// by bin/publish.ts) and a host composed the same way
// answers with that instead of bundling on the person's machine.

import { located, type Plug, subpaths, used } from '@yaks/cli/config'
import { facetsOf as selected } from '@yaks/host/config'
import { ahead, bundle, keep, type Written } from '@yaks/cli/page'
import type { Registry } from '@yaks/render'
import { application } from './app.ts'
import type { Options } from './routes.ts'

type Views = {
  views?: Registry
  inspectViews?: unknown[]
  places?: { href: string; page?: { routed?: boolean } }[]
  home?: unknown
  tabs?: unknown[]
  pinned?: unknown
  ranking?: unknown
  aside?: unknown
}

let draws = (facet: Views | null) =>
  !!(facet?.views || facet?.inspectViews || facet?.places ||
    facet?.home || facet?.tabs || facet?.pinned || facet?.ranking ||
    facet?.aside)

let facetsOf = (plugins: Plug[]) =>
  subpaths(plugins.map((p) => [used(p), 'views'])) as Promise<(Views | null)[]>

// The plugins composed without their `./routes`, whose routed pages would ask
// a door this host does not serve.
let unrouted = (plugins: Plug[]): Set<string> => {
  let routed = new Set(
    plugins.filter((p) => selected(p)?.includes('routes') ?? true).map(used),
  )
  return new Set(plugins.map(used).filter((name) => !routed.has(name)))
}

/** Page paths contributed by the same views the canvas mounts. */
export let viewPages = async (plugins: Plug[]): Promise<string[]> => {
  let without = unrouted(plugins)
  return (await facetsOf(plugins)).flatMap((facet, i) =>
    (facet?.places ?? []).flatMap(({ href, page }) =>
      page && !(page.routed && without.has(used(plugins[i]))) &&
        /^\/[a-z][a-z0-9-]*$/.test(href)
        ? [href]
        : []
    )
  )
}

/** What the canvas of `plugins` is made of, and the entry it bundles. */
export let canvas = async (
  plugins: Plug[],
  options: Options = {},
): Promise<{ recipe: string; entry: Written }> => {
  let names = plugins.map(used)
  let facets = await facetsOf(plugins)
  let views = names.filter((_, i) => draws(facets[i]))
  let without = unrouted(plugins)
  let dropped = [
    ...new Set(
      names.filter((name, i) =>
        without.has(name) && facets[i]?.places?.some((p) => p.page?.routed)
      ),
    ),
  ]
  let chosen = await application(plugins, options.app)
  let specs = views.map((p) => import.meta.resolve(located(`${p}/views`)))
  let code = [
    `import ${JSON.stringify(new URL('./browser.ts', import.meta.url).href)}`,
    `import { mount } from ${JSON.stringify(chosen.mount.href)}`,
    ...specs.map((s, i) => `import * as f${i} from ${JSON.stringify(s)}`),
    `await mount([${
      specs.map((_, i) =>
        `{ ...f${i}, package: ${JSON.stringify(views[i])}${
          options.offers && !options.offers.includes(views[i])
            ? ', places: [], pinned: undefined'
            : dropped.includes(views[i])
            ? `, places: f${i}.places.filter((p) => !p.page?.routed)`
            : ''
        } }`
      ).join(',')
    }], ${JSON.stringify(options.home) ?? 'undefined'})`,
  ].join('\n')
  return {
    recipe: JSON.stringify({
      app: chosen.plugin,
      views,
      home: options.home,
      ...dropped.length ? { dropped } : {},
      ...options.offers ? { offers: options.offers } : {},
    }),
    entry: { code, at: chosen.entry },
  }
}

/** The canvas of `plugins`: the one a release made ahead for the same
 * recipe, or else bundled now. */
export let made = async (
  plugins: Plug[],
  options: Options = {},
  signal?: AbortSignal,
): Promise<string> => {
  let { recipe, entry } = await canvas(plugins, options)
  return (await ahead(recipe)) ?? bundle(entry, signal)
}

/** Make the canvas of `plugins` ahead, into `dir`. */
export let prepare = async (dir: URL, plugins: Plug[]): Promise<void> => {
  let { recipe, entry } = await canvas(plugins)
  await keep(dir, recipe, await bundle(entry))
}
