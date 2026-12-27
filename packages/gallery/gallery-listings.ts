import {
  type Directory,
  NO_UPTAKE,
  type OnOffer,
} from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import { appUrl as url, type Host, url as siteUrl } from '@yaks/platform/host'
import { type Reputation, reputation, reputed } from './gallery-reputation.ts'
import { opens } from '@yaks/visits/visits'

/** Space whose public copies demonstrate otherwise private apps. */
export let DEMO: string = 'yourname'

export type Shown = {
  eid: string
  /** the platform-wide name `app_install` takes */
  name: string
  title: string
  about: string
  /** the app's own address */
  at: string
  /** when we listed it — the order the page is in, newest first */
  since: string
  space: Space
  app: App
  shot?: string
  /** what yaks.app says of it (@yaks/gallery/gallery-reputation), where a listing read it */
  reputation?: Reputation
}

export let shownOf = (space: Space, app: App, env: Host): Shown => ({
  eid: app.eid,
  name: app.published!.name,
  title: app.title,
  about: app.published!.about,
  at: url(space, app, env),
  since: app.gallery?.listedAt ?? '',
  space,
  app,
})

// Every published app as a stranger can open it. It reads the offers
// (directory.ts) rather than a query of its own, because a page for an app is
// a published app and nothing else: unpublishing is what takes an app out of
// that list, and it takes it out of this one at the same moment without a
// second rule to keep in step. A private app opens as its copy in the demo
// space, where there is one a stranger can open.
export let shown = async (
  dir: Directory,
  env: Host = {},
): Promise<Shown[]> => shownFrom(await dir.offers(), env)

let shownFrom = (offers: OnOffer[], env: Host): Shown[] => {
  let demos = new Map(
    offers.filter(({ space, app }) =>
      space.slug == DEMO && opens(app) && app.installed?.of
    ).map((offer) => [offer.app.installed!.of, offer]),
  )
  return offers.map(({ space, app }) => {
    let shown = shownOf(space, app, env)
    let demo = app.access == 'private' ? demos.get(app.eid) : null
    return demo ? { ...shown, at: url(demo.space, demo.app, env) } : shown
  })
}

/** Whether a stranger can open a listing at its `at`: the app opens to
 * strangers, or `at` is its copy in the demo space. A private app with
 * neither opens only for its own people. */
export let openable = (a: Shown, env: Host = {}): boolean =>
  opens(a.app) || a.at != url(a.space, a.app, env)

/** Each listing with what yaks.app says of it: its review, its installs,
 * counted in one read, and whether we feature it or its space. */
export let reputing = async (
  dir: Directory,
  all: Shown[],
): Promise<Shown[]> => {
  let n = await dir.uptakes(
    all.map((a) => ({ of: a.app.eid, maker: a.space.eid })),
  )
  return all.map((a) => ({
    ...a,
    reputation: reputation(a.app, n.get(a.app.eid) ?? NO_UPTAKE, a.space),
  }))
}

// Every app on the gallery, newest listing first, each with its reputation,
// read in one trip to the directory (directory.ts `galleryListings`).
export let listed = async (
  dir: Pick<Directory, 'galleryListings'>,
  env: Host = {},
): Promise<Shown[]> => {
  let { offers, uptakes } = await dir.galleryListings()
  return shownFrom(offers, env)
    .filter(({ app }) => app.gallery?.listedAt)
    .sort((a, b) => b.since.localeCompare(a.since))
    .map((a) => ({
      ...a,
      reputation: reputation(
        a.app,
        uptakes.get(a.app.eid) ?? NO_UPTAKE,
        a.space,
      ),
    }))
}

// The line an agent runs to give somebody their own copy. It is the whole
// point of a listing: a gallery you cannot install from is a picture of apps.
export let install = (a: Shown): string => `app_install(name: '${a.name}')`

// Matching by words, over the title and the description and nothing else —
// which is all a listing has to be matched on, and all it should be: a gallery
// entry is two short strings its owner wrote, so a word that is in neither is
// a word this app does not answer.
//
// Ranked in memory rather than through an index: the whole listing is read for
// the page anyway, both fields are already in hand, and an FTS table over them
// would be a second copy of two strings that live on one row. When there is a
// vector ranker to lean on (@yaks/recall, T-34473) this is the seam it lands
// at — one function, over the rows this one already has.
let words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? []

export let found = (all: Shown[], asked: string, limit = 10): Shown[] => {
  let want = [...new Set(words(asked))]
  if (!want.length) return all.slice(0, limit)
  let scored = all.map((a) => {
    let title = words(a.title)
    let about = words(a.about)
    let name = words(a.name)
    // A hit in the title is worth more than one in the description: a title is
    // what the thing IS, and a description mentions everything around it.
    let score = want.reduce(
      (n, w) =>
        n + (title.includes(w) ? 3 : 0) + (name.includes(w) ? 2 : 0) +
        (about.includes(w) ? 1 : 0),
      0,
    )
    return { a, score }
  }).filter((s) => s.score > 0)
  scored.sort((x, y) => y.score - x.score || x.a.since.localeCompare(y.a.since))
  return scored.slice(0, limit).map((s) => s.a)
}

// What `gallery_search` answers: the lines an agent reads, each carrying the
// install line, because the next thing to do with a result is take a copy.
export let said = (hits: Shown[], asked: string, env: Host = {}): string =>
  hits.length
    ? hits.map((a) =>
      `- ${a.title}${a.about ? ` — ${a.about}` : ''}\n  ${a.at}\n  ${
        a.reputation ? `${reputed(a.reputation).join('; ')}\n  ` : ''
      }${install(a)}`
    ).join('\n')
    : `nothing in the gallery answers ${
      asked ? `"${asked}"` : 'that'
    }. The whole gallery is ${
      siteUrl(env, '/gallery')
    }, and app_published lists every app ` +
      'anybody has offered, listed here or not'

// The whole of `gallery_search`, in one function, because it is answered at
// two doors: the signed-in tool (tools.ts) and the pre-auth one (preauth.ts
// `Looks`, mcp.ts), which must answer a stranger exactly what they would get
// signed in. The gallery is public — that is what being listed means — so
// there is nothing here to narrow per caller, and one function is what keeps
// the two answers from drifting.
let TOP = 25

export let searched = async (
  dir: Pick<Directory, 'galleryListings'>,
  args: Record<string, unknown>,
  env: Host = {},
): Promise<string> => {
  let asked = typeof args.words == 'string' ? args.words : ''
  let want = typeof args.limit == 'number' && args.limit > 0
    ? Math.min(Math.floor(args.limit), TOP)
    : 10
  return said(found(await listed(dir, env), asked, want), asked, env)
}
