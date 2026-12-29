/**
 * Counting yaks.app's own funnel (D-123514, T-135225): each step a stranger
 * takes from the home page to buying a plan and coming back, counted where it
 * happens and read back as a count a step (./funnel-read.ts). It rides on the
 * Visits dataset: a step is a data point under the index `FUNNEL`
 * (./view-point.ts), which no app's eid can be, with the step where a view
 * keeps its app's slug. These aggregate points hold no person or browser ID.
 * Separate cohort points link just the visit and milestone IDs for 90 days.
 *
 * @module
 */
import { type Dataset, write } from '@yaks/cloudflare/analytics-engine'
import { caught } from '@yaks/workerd/defects'
import { isFleetAddress } from '@yaks/platform/bots'
import { CTAS, type Step } from './funnel.ts'
import { fromOurs, type Host } from '@yaks/platform/host'
import { arrival, cameFrom, checked } from './platform-arrival.ts'
import { PAGE } from '@yaks/platform/routes'
import { VARIANTS } from './variant.ts'
import { stepOf, type Taker, type Visited } from './view-point.ts'
import { COHORT, cohortStep } from './funnel-cohort.ts'
import { isPerson } from './visitor.ts'

/** Where steps are written; unbound, none is. */
export type Steps = { VIEWS?: Dataset }

/** Whom a step is for: a person's address, or the addresses of the owners
 * of the space it is for. An address nobody knows (null) is a person's. */
export type Who = string | null | readonly (string | null)[]

/**
 * Count one step. Fire-and-forget, as a view is (./page-views.ts `viewed`):
 * nothing waits on it, and a throw is one report rather than a broken door. A
 * step taken through a request is a person's only when a browser asked
 * (./visitor.ts `isPerson`): a crawler's, an assistant's or a script's, such as
 * an agent going through the sign-up live, counts as nothing, unless its
 * arrival names an agent's check (./platform-arrival.ts `checked`), which
 * counts as a test's whatever asked: Cloudflare's browser, which `yak admin
 * browse` drives, says it is `HeadlessChrome`, a bot's word. One for a test
 * account (`who`, ./bots.ts), such as an agent signing up through a browser, or
 * for the admin or the demo's holder, is counted apart from a person's. One
 * taken away from a request counts under the `campaign` its taker came by, and
 * apart when its taker is nobody's (`test`, directory.ts `stepper`), so an
 * agent's check's newcomer building is counted apart too. A step `kept` for
 * every client is written for a crawler's or an assistant's too, which the
 * funnel counts apart (`apart`): an invite link a messaging app fetched to draw
 * its preview. One whose `taker` is known to be no stranger, such as
 * somebody signed in or the platform owner's private window (./own-network.ts),
 * is counted apart under that word.
 */
export let step = (
  env: Steps,
  name: Step | 'plan_payment',
  req?: Request,
  { button, who, campaign, test, page, kept, taker, browser, person, at }: {
    button?: string
    who?: Who
    campaign?: string
    test?: boolean
    page?: string
    kept?: boolean
    taker?: Taker
    browser?: string
    person?: string
    at?: string
  } = {},
): void => {
  let check = !!req && checked(arrival(req))
  if (!env.VIEWS || (req && !kept && !check && !isPerson(req))) return
  let apart = test || check || tested(who)
  if (name != 'plan_payment') {
    write(env.VIEWS, () =>
      stepOf(name, req as Visited | undefined, {
        button,
        test: apart,
        taker,
        came: campaign,
        page,
      }), failed)
  }
  if (apart || taker || (!browser && !person) || !cohortStep(name, button)) {
    return
  }
  if (
    req && (req.headers.get('dnt') == '1' || req.headers.get('sec-gpc') == '1')
  ) return
  let time = at ? Date.parse(at) : Date.now()
  if (!Number.isFinite(time)) return
  write(env.VIEWS, () => ({
    indexes: [COHORT],
    blobs: [name, browser ?? '', person ?? ''],
    doubles: [time],
  }), failed)
}

let failed = (e: unknown) => caught(e, { request: 'funnel write' })

// Whether a step is the fleet's: it is for somebody, and every address it is
// for is one the fleet holds (./bots.ts `isFleetAddress`).
let tested = (who: Who = []) => {
  let all = [who].flat()
  return all.length > 0 && all.every((a) => a != null && isFleetAddress(a))
}

/** Where a page's script (public/cta.js) posts the call to action clicked. */
export let CLICKED = '/api/click'

/** What the doors a page's script posts to are answered with: where steps are
 * written, the apex, whose a post is (./own-network.ts `takerOf`), nobody
 * named for a stranger's, and where the home pages are mounted: `/` at the
 * apex, the home app's own path on its space's hostname. A beacon carries the
 * page's cookies. */
export type StepDoor = {
  env: Steps & Host
  taker: (req: Request) => Promise<Taker | undefined>
  mount?: string
  browser?: (req: Request) => Promise<string | undefined>
  remember?: (send: (req: Request) => Promise<Response>) => Promise<Response>
}

// Whether a page of ours sent a post: the apex's, or one at the address the
// post was sent to, which a browser with no `Sec-Fetch-Site` says by `Origin`.
let ours = (req: Request, env: Host) =>
  fromOurs(req, env) || req.headers.get('origin') == new URL(req.url).origin

// A page's path as the apex has it, from its path under `mount`.
let unmounted = (path: string, mount = '/') =>
  path.startsWith(mount) ? '/' + path.slice(mount.length) : path

// The home page at a path under `mount`.
let homeAt = (path: string, mount?: string) => {
  let at = unmounted(path, mount)
  return VARIANTS.find((v) => v.path == at)
}

/**
 * Count a click on a call to action: a browser's post, from a page of ours, of
 * a name in CTAS, apart when it is no stranger's. Any other post is
 * answered alike and counts nothing.
 */
export let clicked = async (
  req: Request,
  { env, taker, mount, browser }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let name = (await req.text()).slice(0, 64)
  if (CTAS.some((c) => c.name == name) && ours(req, env)) {
    let on = URL.parse(req.headers.get('referer') ?? '')
    step(env, 'click', req, {
      button: name,
      page: arrival(req)?.page ?? (on ? homeAt(on.pathname, mount)?.name : ''),
      taker: await taker(req),
      browser: await browser?.(req),
    })
  }
  return new Response(null, { status: 204 })
}

/** Where a page's script (public/cta.js) posts the page it runs on: a home
 * page, or an app's own page (@yaks/gallery/app-page). */
export let LOADED = '/api/loaded'

// Whether a path is an app's own page, `/apps/<name>`, as @yaks/gallery/app-page reads it.
let listing = (path: string) =>
  path.startsWith(PAGE) && /^[^/]+$/.test(path.slice(PAGE.length))

// The app whose badge or line a page's post was sent from: the one the page's
// address names (`?app=`, ./platform-arrival.ts `cameFrom`), as the browser
// gives that address in the post's referer, when it is the page the post names.
let badgeOf = (req: Request, path: string) => {
  let from = URL.parse(req.headers.get('referer') ?? '')
  return from?.pathname == path ? cameFrom(from)?.app : undefined
}

/**
 * Count a visit from the page's own script, beside the step its request
 * counted: a browser's post, from a page of ours, of its own path. A home
 * page's (./variant.ts) is `home_loaded` beside `home`, under the path's
 * variant and the arrival's campaign, as a click's; a home page's or an app's
 * own page's that an app's badge or line opened is `badge_loaded` beside
 * `badge`, naming that app. A fetch that never runs the page never posts, so a
 * scanner with a browser's user agent, which the request's step counts, adds
 * nothing here. A visit that is no stranger's is counted apart (`step`). The
 * script sends only the path; the browser's referer says the rest. Any other
 * post is answered alike and counts nothing.
 */
export let loaded = async (
  req: Request,
  { env, taker, mount, browser, remember }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let path = (await (remember ? req.clone() : req).text()).slice(0, 80)
  let page = homeAt(path, mount)
  if ((page || listing(path)) && ours(req, env)) {
    let them = await taker(req)
    let send = (r: Request, via?: string) => {
      if (page) {
        step(env, 'home_loaded', r, {
          page: page.name,
          taker: them,
          browser: via,
        })
      }
      let app = badgeOf(r, path)
      if (app) step(env, 'badge_loaded', r, { button: app, taker: them })
      return new Response(null, { status: 204 })
    }
    let link = page && !them && isPerson(req) && !checked(arrival(req)) &&
      req.headers.get('dnt') != '1' && req.headers.get('sec-gpc') != '1'
    let via = link ? await browser?.(req) : undefined
    return link && remember && !via
      ? remember(async (r) => send(r, await browser?.(r)))
      : send(req, via)
  }
  return new Response(null, { status: 204 })
}
