/**
 * Counting yaks.app's own funnel (D-123514, T-135225): each step a stranger
 * takes from the home page to buying a plan and coming back, counted where it
 * happens and read back as a count a step (./funnel-read.ts). It rides on the
 * Visits dataset: a step is a data point under the index `FUNNEL`
 * (./view-point.ts), which no app's eid can be, with the step where a view
 * keeps its app's slug. So it keeps what a view keeps (where the request came
 * from, its country, browser or bot) and no more: no person, no cookie, no IP,
 * and nothing that joins a step to whoever took it. Three months, as for a
 * view.
 *
 * @module
 */
import { type Dataset, write } from '@yaks/cloudflare/analytics-engine'
import { caught } from '@yaks/workerd/defects'
import { isFleetAddress } from './bots.ts'
import { CTAS, type Step } from './funnel.ts'
import { fromOurs, type Host } from './host.ts'
import { arrival, cameFrom, checked } from './platform-arrival.ts'
import { PAGE } from './routes.ts'
import { VARIANTS } from './variant.ts'
import { stepOf, type Visited } from './view-point.ts'
import { isPerson } from './visitor.ts'

/** Where steps are written; unbound, none is. */
export type Steps = { VIEWS?: Dataset }

/** Whom a step is for: a person's address, or the addresses of the owners
 * of the space it is for. An address nobody knows (null) is a person's. */
export type Who = string | null | readonly (string | null)[]

/**
 * Count one step. Fire-and-forget, as a view is (yaks.app's views.ts `viewed`):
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
 * its preview. One taken by somebody `signed` in, such as an owner looking at
 * their own home page, is no stranger's, and is counted apart as `signed_in`.
 */
export let step = (
  env: Steps,
  name: Step,
  req?: Request,
  { button, who, campaign, test, page, kept, signed }: {
    button?: string
    who?: Who
    campaign?: string
    test?: boolean
    page?: string
    kept?: boolean
    signed?: boolean
  } = {},
): void => {
  let check = !!req && checked(arrival(req))
  if (!env.VIEWS || (req && !kept && !check && !isPerson(req))) return
  write(env.VIEWS, () =>
    stepOf(name, req as Visited | undefined, {
      button,
      test: test || check || tested(who),
      signed,
      came: campaign,
      page,
    }), (e) => caught(e, { request: 'funnel write' }))
}

// Whether a step is the fleet's: it is for somebody, and every address it is
// for is one the fleet holds (./bots.ts `isFleetAddress`).
let tested = (who: Who = []) => {
  let all = [who].flat()
  return all.length > 0 && all.every((a) => a != null && isFleetAddress(a))
}

/** Where a page's script (public/cta.js) posts the call to action clicked. */
export let CLICKED = '/api/click'

/** What the doors a page's script posts to are answered with: where steps are
 * written, the apex, and whether a post came from somebody signed in, by its
 * session cookie. A beacon carries the page's cookies. */
export type StepDoor = {
  env: Steps & Host
  signed: (req: Request) => Promise<boolean>
}

/**
 * Count a click on a call to action: a browser's post, from a page of ours, of
 * a name in CTAS, apart when somebody signed in clicked it. Any other post is
 * answered alike and counts nothing.
 */
export let clicked = async (
  req: Request,
  { env, signed }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let name = (await req.text()).slice(0, 64)
  if (CTAS.some((c) => c.name == name) && fromOurs(req, env)) {
    step(env, 'click', req, {
      button: name,
      signed: await signed(req),
    })
  }
  return new Response(null, { status: 204 })
}

/** Where a page's script (public/cta.js) posts the page it runs on: a home
 * page, or an app's own page (app-page.ts). */
export let LOADED = '/api/loaded'

// Whether a path is an app's own page, `/apps/<name>`, as app-page.ts reads it.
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
 * nothing here. A visit by somebody signed in is counted apart (`step`). The
 * script sends only the path; the browser's referer says the rest. Any other
 * post is answered alike and counts nothing.
 */
export let loaded = async (
  req: Request,
  { env, signed }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let path = (await req.text()).slice(0, 80)
  let page = VARIANTS.find((v) => v.path == path)
  if ((page || listing(path)) && fromOurs(req, env)) {
    let them = await signed(req)
    if (page) {
      step(env, 'home_loaded', req, { page: page.name, signed: them })
    }
    let app = badgeOf(req, path)
    if (app) step(env, 'badge_loaded', req, { button: app, signed: them })
  }
  return new Response(null, { status: 204 })
}
