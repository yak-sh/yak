// One page view as Analytics Engine keeps it: what ./page-views.ts counts and reads
// back, and what yak-front (front/) writes for a page it answers from the edge.
// Its imports stay as light as the front Worker can hold: ./arrival.ts,
// ./platform-arrival.ts, ./visitor.ts and what of @yaks/platform they read.
import { arrival, cameFrom, campaign } from './platform-arrival.ts'
import { type Arrival, referred, sourceOf } from './arrival.ts'
import { classed, isPerson, type Visited } from './visitor.ts'
import { PATHS } from './variant.ts'
import { lookingAhead } from '@yaks/ui/ahead'
import { clipped, point } from '@yaks/cloudflare/view-point'
export { point, type View } from '@yaks/cloudflare/view-point'

export type { Visited }
export { referred }

/** A hedged kernel read returns the view's identity to the front. */
export let FRONT_VIEW: string = 'x-yak-front-view'

/** Whether an answer is a page view: an HTML page answered 200. */
export let isView = (res: Response): boolean =>
  res.status == 200 &&
  (res.headers.get('content-type') ?? '').startsWith('text/html')

/** The data point one view of this page is written as. */
export let pointOf = (
  req: Visited,
  res: Response,
  at: { app: string; space: string; slug: string },
): ReturnType<typeof point> => {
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
 * The data point a page that ran is written as (./page-views.ts `pageRan`): a person's
 * visit, at the path the page says it is and from the site it says linked
 * here, with the country its post came from. Its request was counted as the
 * page was answered (`pointOf`); this says the page ran in a browser. After
 * the view's own blobs, where yaks.app's funnel keeps its step's, it says the
 * campaign its browser first arrived by (`CAMPAIGN`), on that browser's first
 * page alone; then the browser it ran in (`VISITOR`, its instrument), so one
 * visitor's pages are joined across visits, and, on its first page, where
 * it first came from (`SOURCE`, @yaks/visits/arrival `sourceOf`).
 */
export let ranOf = (
  req: Visited,
  said: { path?: unknown; from?: unknown },
  at: { app: string; space: string; slug: string },
  { visitor = '', first }: { visitor?: string; first?: Arrival | null } = {},
): ReturnType<typeof point> => {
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

// ---- yaks.app's own funnel (./funnel-step.ts, D-123514) -------------------

/** The index yaks.app's own steps are written under. An app's index is its
 * eid, so no app's count ever reads one of these. */
export let FUNNEL: string = 'yaks.app'

/** Whose a step is when it is no stranger's: somebody signed in, a signed-out
 * browser on a network the platform's owner is signed in on
 * (./own-network.ts), or one nothing could be asked about. */
export type Taker = 'signed_in' | 'owner_network' | 'untold'

/**
 * The data point one step of yaks.app's funnel is written as: a view of the
 * platform itself, whose slug is the step. The request, where there is one,
 * says what a view says of it, and after it the campaign its arrival names
 * (arrival.ts), the call to action clicked, for a click (./funnel-step.ts
 * `clicked`), or the app whose badge was followed, for a follow
 * (`badgeFollowed`), and the home page its visitor opened last (arrival.ts), or
 * the one `page` names, for a visit its script counted (./funnel-step.ts
 * `loaded`); a step taken away from any request (a person coming back, a
 * newcomer's first app) says only the step and the campaign `came`, the one its
 * taker arrived by (directory.ts `stepper`). A step a test account took
 * (@yaks/platform/bots) says `test` where a view says who asked, so it is
 * counted apart from a person's. A step with `seconds`, how long a game was
 * waited for (./funnel-step.ts `played`), says only that number after the
 * status, its page, who asked in a word and, where a click names its button,
 * `phone` or `other`: no country, site or campaign.
 */
export let stepOf = (
  step: string,
  req?: Visited,
  { button = '', test = false, taker, came = '', page, seconds }: {
    button?: string
    test?: boolean
    taker?: Taker
    came?: string
    page?: string
    seconds?: number
  } = {},
): ReturnType<typeof point> => {
  let client = test ? 'test' : taker ?? (req ? classed(req) : '')
  if (seconds != null) req = undefined
  let url = req && new URL(req.url)
  let p = point({
    app: FUNNEL,
    space: '',
    slug: step,
    path: url?.pathname ?? '',
    country: req?.cf?.country ?? '',
    from: req && url ? referred(req.headers.get('referer'), url.host) : '',
    client,
    status: 0,
  })
  p.blobs.push(
    clipped(req ? campaign(arrival(req)) : came),
    clipped(button),
    clipped(page ?? (req ? arrival(req)?.page ?? '' : '')),
  )
  if (seconds != null) p.doubles.push(seconds)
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
export let isPage = (req: Request, res: Response): boolean =>
  opened(req, res) && isPerson(req)

/** The app whose badge, or whose paid space's line "Website by yaks.app",
 * was followed to this page at the apex: the app its own address names
 * (`?app=`, @yaks/serving/woven `badgeOf` and `bylineOf`), where it is a
 * page opened (`opened`); else null. Whose follow it counts as, a person's, a
 * test's or nobody's, is the funnel's to say (./funnel-step.ts `step`), as for
 * a home page's visit (`isHome`). A step for it names the app where a click
 * names its call to action (./funnel-read.ts `badges`). */
export let badgeFollowed = (req: Request, res: Response): string | null =>
  opened(req, res) ? cameFrom(new URL(req.url))?.app ?? null : null

/** Whether this answer at the apex is a visit to a home page: a GET of `/`
 * or of a home page's own address (variant.ts) that was answered, and not
 * only looked ahead at (@yaks/ui/ahead). A 304 is a
 * browser coming back to a page it holds, and is a visit too. Whose visit it
 * counts as, a person's, a test's or nobody's, is the funnel's to say
 * (./funnel-step.ts `step`). */
export let isHome = (req: Request, path: string, res: Response): boolean =>
  PATHS.includes(path) && req.method == 'GET' && res.status < 400 &&
  !lookingAhead(req)
