// One page view as Analytics Engine keeps it: what views.ts counts and reads
// back, and what yak-front (front/) writes for a page it answers from the edge.
// Nothing here imports past arrival.ts, @yaks/platform/arrival,
// @yaks/platform/visitor and
// variant.ts, which import at most @yaks/platform/cookie, isbot and
// @yaks/sql/core, and @yaks/ui/ahead, so the front Worker can hold it.
import { arrival, cameFrom, campaign } from '@yaks/platform/platform-arrival'
import { type Arrival, referred, sourceOf } from '@yaks/platform/arrival'
import { classed, isPerson, type Visited } from '@yaks/platform/visitor'
import { PATHS } from '@yaks/platform/variant'
import { lookingAhead } from '@yaks/ui/ahead'

export type { Visited }
export { referred }

/** A hedged kernel read returns the view's identity to the front. */
export let FRONT_VIEW = 'x-yak-front-view'

// A blob is capped rather than trusted: a path is whatever the visitor typed,
// and 16 KB is the budget for all six of them together.
let CAP = 512

let clipped = (s: string) => (s.length > CAP ? s.slice(0, CAP) : s)

/** One page view, in the order Analytics Engine columns are read back in. */
export type View = {
  app: string
  space: string
  slug: string
  path: string
  country: string
  from: string
  client: string
  status: number
}

/**
 * The data point a view is written as. `blobN` is positional — Cloudflare
 * gives the columns no names — so this order is the schema, and every query in
 * this file reads it back by that order. Appending is safe; reordering is not.
 */
export let point = (v: View) => ({
  indexes: [v.app],
  blobs: [v.space, v.slug, v.path, v.country, v.from, v.client].map(clipped),
  doubles: [v.status],
})

/** Whether an answer is a page view: an HTML page answered 200. */
export let isView = (res: Response) =>
  res.status == 200 &&
  (res.headers.get('content-type') ?? '').startsWith('text/html')

/** The data point one view of this page is written as. */
export let pointOf = (
  req: Visited,
  res: Response,
  at: { app: string; space: string; slug: string },
) => {
  let url = new URL(req.url)
  return point({
    ...at,
    path: url.pathname,
    country: req.cf?.country ?? '',
    from: referred(req.headers.get('referer'), url.host),
    client: classed(req),
    status: res.status,
  })
}

/**
 * The data point a page that ran is written as (views.ts `ran`): a person's
 * visit, at the path the page says it is and from the site it says linked
 * here, with the country its post came from. Its request was counted as the
 * page was answered (`pointOf`); this says the page ran in a browser. After
 * the view's own blobs, where yaks.app's funnel keeps its step's, it says the
 * campaign its browser first arrived by (`CAMPAIGN`), on that browser's first
 * page alone; then the browser it ran in (`VISITOR`, its instrument), so one
 * visitor's pages are joined across visits, and, on its first page, where
 * it first came from (`SOURCE`, @yaks/platform/arrival `sourceOf`).
 */
export let ranOf = (
  req: Visited,
  said: { path?: unknown; from?: unknown },
  at: { app: string; space: string; slug: string },
  { visitor = '', first }: { visitor?: string; first?: Arrival | null } = {},
) => {
  let p = point({
    ...at,
    path: typeof said.path == 'string' ? said.path : '',
    country: req.cf?.country ?? '',
    from: referred(
      typeof said.from == 'string' ? said.from : null,
      new URL(req.url).host,
    ),
    client: 'person',
    status: 200,
  })
  let tags = first?.said ?? {}
  let named = [tags.utm_source, tags.utm_medium, tags.utm_campaign]
  p.blobs.push(
    clipped(named.some(Boolean) ? named.map((n) => n ?? '').join('/') : ''),
    '',
    '',
    visitor,
    first ? clipped(sourceOf(first)) : '',
  )
  return p
}

// ---- yaks.app's own funnel (funnel.ts, D-123514) ---------------------------

/** The index yaks.app's own steps are written under. An app's index is its
 * eid, so no app's count ever reads one of these. */
export let FUNNEL = 'yaks.app'

/**
 * The data point one step of yaks.app's funnel is written as: a view of the
 * platform itself, whose slug is the step. The request, where there is one,
 * says what a view says of it, and after it the campaign its arrival names
 * (arrival.ts), the call to action clicked, for a click (funnel.ts
 * `clicked`), or the app whose badge was followed, for a follow
 * (`badgeFollowed`), and the home page its visitor opened last (arrival.ts), or
 * the one `page` names, for a visit its script counted (funnel.ts `loaded`); a
 * step taken away from any request (a person coming back, a newcomer's first
 * app) says only the step and the campaign `came`, the one its taker arrived
 * by (directory.ts `stepper`). A step a test account took
 * (@yaks/platform/bots) says `test` where a view says who asked, so it is
 * counted apart from a person's.
 */
export let stepOf = (
  step: string,
  req?: Visited,
  { button = '', test = false, signed = false, came = '', page }: {
    button?: string
    test?: boolean
    signed?: boolean
    came?: string
    page?: string
  } = {},
) => {
  let url = req && new URL(req.url)
  let p = point({
    app: FUNNEL,
    space: '',
    slug: step,
    path: url?.pathname ?? '',
    country: req?.cf?.country ?? '',
    from: req && url ? referred(req.headers.get('referer'), url.host) : '',
    client: test ? 'test' : signed ? 'signed_in' : req ? classed(req) : '',
    status: 0,
  })
  p.blobs.push(
    clipped(req ? campaign(arrival(req)) : came),
    clipped(button),
    clipped(page ?? (req ? arrival(req)?.page ?? '' : '')),
  )
  return p
}

// Whether this answer at the apex is one of its pages opened: a GET answered
// with a page, or a 304 for a page the browser holds, opened rather than
// fetched ahead.
let opened = (req: Request, res: Response) =>
  req.method == 'GET' && (res.status == 304 || isView(res)) &&
  !lookingAhead(req)

/** Whether this answer at the apex is a person opening one of its pages
 * (`opened`), by a browser rather than a crawler. */
export let isPage = (req: Request, res: Response) =>
  opened(req, res) && isPerson(req)

/** The app whose badge, or whose paid space's line "Website by yaks.app",
 * was followed to this page at the apex: the app its own address names
 * (`?app=`, @yaks/platform/woven `badgeOf` and `bylineOf`), where it is a
 * page opened (`opened`); else null. Whose follow it counts as, a person's, a
 * test's or nobody's, is the funnel's to say (funnel.ts `step`), as for a
 * home page's visit (`isHome`). A step for it names the app where a click
 * names its call to action (funnel.ts `badges`). */
export let badgeFollowed = (req: Request, res: Response): string | null =>
  opened(req, res) ? cameFrom(new URL(req.url))?.app ?? null : null

/** Whether this answer at the apex is a visit to a home page: a GET of `/`
 * or of a home page's own address (variant.ts) that was answered, and not
 * only looked ahead at (@yaks/ui/ahead). A 304 is a
 * browser coming back to a page it holds, and is a visit too. Whose visit it
 * counts as, a person's, a test's or nobody's, is the funnel's to say
 * (funnel.ts `step`). */
export let isHome = (req: Request, path: string, res: Response) =>
  PATHS.includes(path) && req.method == 'GET' && res.status < 400 &&
  !lookingAhead(req)
