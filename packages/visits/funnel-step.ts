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
import { isFleetAddress } from '@yaks/platform/bots'
import { CTAS, type Step } from './funnel.ts'
import { fromOurs, type Host, spaceHost } from '@yaks/platform/host'
import { arrival, cameFrom, checked } from './platform-arrival.ts'
import { PAGE } from '@yaks/platform/routes'
import { VARIANTS } from './variant.ts'
import { stepOf, type Taker, type Visited } from './view-point.ts'
import { isPerson, isPhone } from './visitor.ts'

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
  name: Step,
  req?: Request,
  { button, who, campaign, test, page, kept, taker, seconds }: {
    button?: string
    who?: Who
    campaign?: string
    test?: boolean
    page?: string
    kept?: boolean
    taker?: Taker
    seconds?: number
  } = {},
): void => {
  let check = !!req && checked(arrival(req))
  if (!env.VIEWS || (req && !kept && !check && !isPerson(req))) return
  write(env.VIEWS, () =>
    stepOf(name, req as Visited | undefined, {
      button,
      test: test || check || tested(who),
      taker,
      came: campaign,
      page,
      seconds,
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
 * written, the apex, whose a post is (./own-network.ts `takerOf`), nobody
 * named for a stranger's, and where the home pages are mounted: `/` at the
 * apex, the home app's own path on its space's hostname. A beacon carries the
 * page's cookies. */
export type StepDoor = {
  env: Steps & Host
  taker: (req: Request) => Promise<Taker | undefined>
  mount?: string
}

// Whether a page of ours sent a post: the apex's, or one at the address the
// post was sent to, which a browser with no `Sec-Fetch-Site` says by `Origin`.
let ours = (req: Request, env: Host) =>
  fromOurs(req, env) || req.headers.get('origin') == new URL(req.url).origin

// Whether the game a home page opens sent a post, from its space's own host.
let fromGame = (req: Request, env: Host, space?: string) =>
  !!space && req.headers.get('origin') == `https://${spaceHost(env, space)}`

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
  { env, taker, mount }: StepDoor,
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
  { env, taker, mount }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let path = (await req.text()).slice(0, 80)
  let page = homeAt(path, mount)
  if ((page || listing(path)) && ours(req, env)) {
    let them = await taker(req)
    if (page) {
      step(env, 'home_loaded', req, { page: page.name, taker: them })
    }
    let app = badgeOf(req, path)
    if (app) step(env, 'badge_loaded', req, { button: app, taker: them })
  }
  return new Response(null, { status: 204 })
}

/** Where a home page's script (public/cta.js) posts that somebody began to
 * type in its box. */
export let TYPED = '/api/typed'

/**
 * Count somebody typing in a home page's box, before they send anything: a
 * browser's post, from a page of ours, of the home page's own path, sent once
 * a page at the first letters a person puts there. It says nothing of the
 * words. Apart when it is no stranger's; any other post is answered alike and
 * counts nothing.
 */
export let typed = async (
  req: Request,
  { env, taker, mount }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let page = homeAt((await req.text()).slice(0, 80), mount)
  if (page && ours(req, env)) {
    step(env, 'typed', req, { page: page.name, taker: await taker(req) })
  }
  return new Response(null, { status: 204 })
}

/** Where a landing page's script (@yaks/site home/game.js) posts that the game
 * it opens was started, and where that game's own page posts how the wait for
 * it ended (@yaks/game/loading). */
export let PLAYED = '/api/played'

// The seconds of play a page says, and the step each is.
let PLAYS = new Map<string, Step>([
  ['0', 'played'],
  ['60', 'played_1m'],
  ['180', 'played_3m'],
])

// What a page says of one start of the game, each with the seconds since the
// tap: the tap itself, then the one way the wait for it ended. A page that died
// is said by the next one opened in that browser.
let WAITS = new Map<string, Step>([
  ['tapped', 'play_tapped'],
  ['ready', 'play_ready'],
  ['stopped', 'play_stopped'],
  ['left', 'play_left'],
  ['died', 'play_died'],
])

// The longest wait kept as it was: an hour, past which it says only that.
let LONGEST = 3600

// The seconds a page says a wait took, to a tenth, or nothing it could be.
let waited = (said = '') =>
  /^\d{1,9}(\.\d)?$/.test(said) ? Math.min(LONGEST, Number(said)) : undefined

/**
 * Count a game started in place on a landing page, and how long it was
 * played: a browser's post, from a page of ours, of the page's own path and
 * the seconds played so far, sent as the game starts and once at each of a
 * minute and three minutes of the page showing it. The page also posts each
 * start (`/games tapped 0`), and the game, from its own space's host (./variant.ts
 * `plays`), how the wait ended (`/games ready 12.3`, `/games died 18`), kept as a step, a page, that number and
 * whether it was a phone (./view-point.ts `stepOf`). That post carries no
 * cookie and nobody is looked up for it, so somebody signed in counts with
 * strangers; one from an agent's check ends in `test` and counts apart. It says nothing of who
 * played or what they did. Apart when it is no stranger's; any other post is
 * answered alike and counts nothing.
 */
export let played = async (
  req: Request,
  { env, taker, mount }: StepDoor,
): Promise<Response> => {
  if (req.method != 'POST') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 })
  }
  let [path = '', said = '', took, mark] = (await req.text()).slice(0, 96)
    .split(' ')
  let page = homeAt(path, mount), seconds = waited(took)
  let name = seconds == null ? PLAYS.get(said) : WAITS.get(said)
  // A game's page says only how its own wait ended.
  let game = seconds != null && said != 'tapped' &&
    fromGame(req, env, page?.plays)
  if (page && name && (ours(req, env) || game)) {
    let test = mark == 'test'
    let phone = isPhone(req.headers.get('user-agent') ?? '')
    step(
      env,
      name,
      req,
      seconds == null ? { page: page.name, taker: await taker(req) } : {
        page: page.name,
        seconds,
        button: phone ? 'phone' : 'other',
        test,
        kept: test,
      },
    )
  }
  return new Response(null, { status: 204 })
}
