// Where a visit to yaks.app came from, as the link that brought it says: its
// `utm_*` tags and an ad network's click id (a `…clid` parameter, the one an
// ad network appends to the link it sent someone along). The first page a link
// opens keeps them in a cookie of their own on the apex, so a sign-up minutes
// later still says which campaign, and which click, it came from. A link with
// neither keeps nothing, and a later link that carries them replaces them.
// A home page opened (variant.ts) is kept in the same cookie, beside the
// tags, so the click, the build and the sign-up that follow a visit to
// /churches count under the church page; the home page opened last is the one
// kept. A link from an app's badge names that app (`?app=`, @yaks/platform/woven
// `badgeOf`), kept the same way.
//
// A referral link (a personal share or invite, a space invitation, or a link
// from an app) is kept apart in the platform’s referral cookie: the most
// recent one followed, so a sign-up after browsing a while, or
// on a later visit, credits whoever's link it was (referral.ts `credit`). A
// link that refers nobody, a campaign's, leaves it as it was.
//
// A sign-up keeps the arrival it carried on the person (`arrivedOf`, the
// directory's `arrived`), so where somebody came from outlives the cookie.
// The funnel counts its steps by the campaign and the home page (funnel.ts),
// and an ad network is told of a visit its click brought (conversions.ts).
// The edge front uses the same arrival and referral handling.
import { classed, isPerson } from '@yaks/platform/visitor'
import { lookingAhead } from '@yaks/ui/ahead'
import { CHECK } from '@yaks/platform/bots'
import { shown, VARIANTS } from './variant.ts'
import { cookieValue } from '@yaks/platform/cookie'
import {
  appIn,
  inviteAt,
  parsedCode,
  type Referred,
  referred as referralOf,
  refKept,
} from '@yaks/platform/referral-link'
import { attributionTag } from '@yaks/platform/arrival'

/** The cookie an arrival is kept in, apart from the session's. */
export let COOKIE = 'yak_came'

/** How long an arrival is kept: an ad network's own window for a click. */
export let DAYS = 90

export { attributionTag }

// A value is whatever the link said, so it is capped rather than trusted.
let CAP = 200

/** An arrival: the tags and click ids its link carried, when, in ms, the
 * name of the home page its visitor opened last, if any, the app whose
 * badge the link was, if it was one, and the code of the invite link that
 * brought them, if one did. */
export type Came = {
  at: number
  said: Record<string, string>
  page?: string
  app?: string
  invite?: string
}

/**
 * What an address says of where it came from, or null when it says nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let url = new URL('https://yaks.app/?utm_source=meta&fbclid=Ab1&q=x')
 * assertEquals(cameFrom(url, 5), {
 *   at: 5,
 *   said: { utm_source: 'meta', fbclid: 'Ab1' },
 * })
 * assertEquals(cameFrom(new URL('https://yaks.app/?q=x')), null)
 * let app = '6f1c1b3e-0b5e-4c4a-9d1a-2b8f8c1d7e10'
 * assertEquals(cameFrom(new URL(`https://yaks.app/?app=${app}`), 5), {
 *   at: 5,
 *   said: {},
 *   app,
 * })
 * assertEquals(cameFrom(new URL('https://yaks.app/?app=recipes')), null)
 * assertEquals(cameFrom(new URL('https://yaks.app/i/k7q2m?utm_source=agent-check'), 5), {
 *   at: 5,
 *   said: { utm_source: 'agent-check' },
 *   invite: 'k7q2m',
 * })
 * ```
 */
export let cameFrom = (url: URL, now = Date.now()): Came | null => {
  let said: Record<string, string> = {}
  for (let [k, v] of url.searchParams) {
    if (attributionTag(k) && v) said[k] = v.slice(0, CAP)
  }
  let app = appIn(url.searchParams)
  let invite = inviteAt(url.pathname)
  return Object.keys(said).length || app || invite
    ? came(now, said, undefined, app, invite)
    : null
}

let read = (value: string): Came | null => {
  let q = new URLSearchParams(value), at = Number(q.get('at'))
  let page = VARIANTS.find((v) => v.name == q.get('page'))?.name
  let invite = parsedCode(q.get('invite'))
  q.delete('at'), q.delete('page'), q.delete('invite')
  let link = cameFrom(new URL(`https://x/?${q}`), at)
  if (!Number.isFinite(at) || at <= 0) return null
  return page || link || invite
    ? came(at, link?.said ?? {}, page, link?.app, invite)
    : null
}

let came = (
  at: number,
  said: Record<string, string>,
  page?: string,
  app?: string,
  invite?: string,
): Came => ({
  at,
  said,
  ...page ? { page } : {},
  ...app ? { app } : {},
  ...invite ? { invite } : {},
})

let held = (req: Request) => {
  let cookie = cookieValue(req.headers.get('cookie'), COOKIE)
  return cookie ? read(cookie) : null
}

// What a request's own address says, read once, so the arrival it keeps and
// the one it tells of are one and the same moment.
let landed = new WeakMap<Request, Came | null>()
let landing = (req: Request) => {
  if (!landed.has(req)) landed.set(req, cameFrom(new URL(req.url)))
  return landed.get(req)!
}

/**
 * The arrival a request carries: its own address's tags, else its cookie's,
 * and the home page it opens, else the one its cookie keeps. A link with
 * tags replaces the whole arrival, the page kept with it too.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = (path: string, cookie = '') =>
 *   new Request(`https://yaks.app${path}`, { headers: { cookie } })
 * assertEquals(arrival(at('/churches'))?.page, 'church')
 * assertEquals(arrival(at('/login', 'yak_came=page=church&at=5'))?.page, 'church')
 * assertEquals(arrival(at('/login?utm_source=x', 'yak_came=page=church&at=5'))?.page, undefined)
 * assertEquals(arrival(at('/login')), null)
 * assertEquals(arrival(at('/', 'yak_came=invite=k7q2m&at=5'))?.invite, 'k7q2m')
 * ```
 */
export let arrival = (req: Request): Came | null => {
  let link = landing(req), kept = link ? null : held(req)
  let page = shown(req)?.name ?? kept?.page
  let from = link ?? kept
  return from || page
    ? came(
      from?.at ?? Date.now(),
      from?.said ?? {},
      page,
      from?.app,
      from?.invite,
    )
    : null
}

let valued = (came: Came) =>
  String(
    new URLSearchParams({
      ...came.said,
      at: String(came.at),
      ...came.page ? { page: came.page } : {},
      ...came.app ? { app: came.app } : {},
      ...came.invite ? { invite: came.invite } : {},
    }),
  )

/** The referral a request carries, including cookies from before referrals
 * were kept apart from campaign arrivals. */
export let referred = (req: Request): Referred | null => {
  let ref = referralOf(req)
  if (ref) return ref
  let came = held(req)
  return came?.invite
    ? { code: came.invite }
    : came?.app
    ? { app: came.app }
    : null
}

// Whether an answer is a page a person opened: a GET or HEAD answered with
// HTML, or sent on (a redirect, a 304) to one, that was not only looked
// ahead at (a page warming its links, @yaks/ui/ahead).
let opened = (req: Request, res: Response) =>
  (req.method == 'GET' || req.method == 'HEAD') && !lookingAhead(req) &&
  (res.status >= 300 && res.status < 400 ||
    res.status < 300 &&
      (res.headers.get('content-type') ?? '').startsWith('text/html'))

/**
 * The answer to a page that changes its visitor's arrival (a link with tags,
 * a home page other than the one kept), keeping that arrival, and to one
 * that is a referral link or renews the one kept (`REFERRAL`), keeping that;
 * any other answer as it was. Apex only: no app's host ever sees it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = 'https://yaks.app/login?utm_source=meta'
 * let page = new Response('', { headers: { 'content-type': 'text/html' } })
 * assertEquals(keep(new Request(at), page).headers.has('set-cookie'), true)
 * let json = Response.json({})
 * assertEquals(keep(new Request(at), json).headers.has('set-cookie'), false)
 * let again = { headers: { cookie: 'yak_came=at=5&page=church' } }
 * let church = new Request('https://yaks.app/churches', again)
 * assertEquals(keep(church, page).headers.has('set-cookie'), false)
 * let ahead = { method: 'HEAD', headers: { purpose: 'prefetch' } }
 * let warmed = new Request('https://yaks.app/churches', ahead)
 * assertEquals(keep(warmed, page).headers.has('set-cookie'), false)
 * let badge = 'https://yaks.app/apps/recipes?app=6f1c1b3e-0b5e-4c4a-9d1a-2b8f8c1d7e10'
 * let kept = keep(new Request(badge), page).headers.getSetCookie()
 * assertEquals(kept.some((c) => c.startsWith('yak_ref=app=6f1c1b3e')), true)
 * let held = (at: number) =>
 *   new Request('https://yaks.app/pricing', { headers: { cookie: `yak_ref=code=k7q2m&at=${at}` } })
 * assertEquals(keep(held(5), page).headers.getSetCookie()[0].startsWith('yak_ref=code=k7q2m'), true)
 * assertEquals(keep(held(Date.now()), page).headers.has('set-cookie'), false)
 * ```
 */
export let keep = (req: Request, res: Response): Response => {
  if (!opened(req, res)) return res
  let came = arrival(req), value = came && valued(came)
  let set = [
    value && value != cookieValue(req.headers.get('cookie'), COOKIE)
      ? `${COOKIE}=${value}; Max-Age=${DAYS * 86400}; Path=/; Secure; ` +
        'HttpOnly; SameSite=Lax'
      : null,
    refKept(req, res),
  ].filter((c): c is string => !!c)
  if (!set.length) return res
  let out = new Response(res.body, res)
  for (let c of set) out.headers.append('set-cookie', c)
  return out
}

/**
 * The campaign the funnel counts an arrival under: its source, medium and
 * campaign tags, as `source/medium/campaign`, or '' with none of them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let said = { utm_source: 'meta', utm_campaign: 'pilot', fbclid: 'Ab1' }
 * assertEquals(campaign({ at: 1, said }), 'meta//pilot')
 * assertEquals(campaign({ at: 1, said: { fbclid: 'Ab1' } }), '')
 * assertEquals(campaign(null), '')
 * ```
 */
export let campaign = (came: Came | null) => {
  let s = came?.said ?? {}
  let parts = [s.utm_source, s.utm_medium, s.utm_campaign]
  return parts.some(Boolean) ? parts.map((p) => p ?? '').join('/') : ''
}

/** Whether an arrival is an agent's check of a live page: its link names the
 * fleet's checks as its source (@yaks/platform/bots `CHECK`), whatever
 * browser, or script saying it is one, took it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = (path: string, cookie = '') =>
 *   arrival(new Request(`https://yaks.app${path}`, { headers: { cookie } }))
 * assertEquals(checked(at('/?utm_source=agent-check')), true)
 * assertEquals(checked(at('/api/loaded', 'yak_came=utm_source=agent-check&at=5')), true)
 * assertEquals(checked(at('/?utm_source=meta')), false)
 * assertEquals(checked(at('/')), false)
 * ```
 */
export let checked = (came: Came | null) => came?.said.utm_source == CHECK

/** Whether an arrival carries any ad network's click id. */
export let clicked = (came: Came | null) =>
  Object.keys(came?.said ?? {}).some((k) =>
    !k.startsWith('utm_') && attributionTag(k)
  )

/** What a step of a visit tells an ad network (conversions.ts): a page seen,
 * or a person signing up. */
export type Told = 'view' | 'signup'

/** One thing a visit did, as an ad network is told it: what it was, the page,
 * when, the browser's address and user agent, and the arrival. */
export type Conversion = {
  told: Told
  id: string
  url: string
  at: number
  ip: string
  agent: string
  came: Came
}

/**
 * What this request tells an ad network, or null when no ad network's click
 * brought it or no person sent it: a visit nobody's ad sent is told to nobody,
 * and nor is a crawler following an ad's link (@yaks/platform/visitor), the network's
 * own among them.
 */
export let conversionOf = (
  told: Told,
  req: Request,
  now = Date.now(),
): Conversion | null => {
  let came = isPerson(req) ? arrival(req) : null
  if (!came || !clicked(came)) return null
  let url = new URL(req.url)
  return {
    told,
    id: crypto.randomUUID(),
    url: `${url.origin}${url.pathname}`,
    at: now,
    ip: req.headers.get('cf-connecting-ip') ?? '',
    agent: req.headers.get('user-agent') ?? '',
    came,
  }
}

/** The way somebody first came in: the home page's box, the sign-in page, an
 * assistant's connector, an invitation's link, a letter or a text to the
 * platform, or an app's own sign-in. */
export type Door =
  | 'box'
  | 'login'
  | 'connector'
  | 'invitation'
  | 'email'
  | 'text'
  | 'app'

/** Where a person came from when they first came in, as the directory keeps
 * it (`arrived`), from the door, the arrival their browser carried, if any,
 * and the assistant, inviter or app the door names. `agent` is their browser's
 * user agent, kept when an ad's click brought them, for what the ad network
 * is told if they sign up (`joinedBy`): for a day at most (arrivals.ts
 * `forgotten`). */
export type Arrived = {
  at: string
  door: Door
  page?: string
  campaign?: string
  said?: Record<string, string>
  app?: string
  assistant?: string
  inviter?: string
  client?: string
  agent?: string
  clicked?: string
}

/** What kind of client `req` is (@yaks/platform/visitor `classed`), or `test`
 * for one whose arrival names an agent's check. */
export let clientOf = (req: Request, came: Came | null): string =>
  checked(came) ? 'test' : classed(req)

/**
 * The `arrived` somebody first coming in through `door` keeps, at `now`: what
 * its arrival says, whoever else brought them, and, where their request is in
 * hand, the kind of client that made it. `app` is the app door's. Nothing it
 * does not know is written.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = '2026-11-19T00:00:00.000Z'
 * let came = { at: 5, said: { utm_source: 'meta', fbclid: 'Ab1' }, page: 'church' }
 * assertEquals(arrivedOf(came, 'login', { now: at }), {
 *   at,
 *   door: 'login',
 *   page: 'church',
 *   campaign: 'meta//',
 *   said: { utm_source: 'meta', fbclid: 'Ab1' },
 * })
 * assertEquals(arrivedOf(null, 'connector', { now: at, assistant: 'Claude' }), {
 *   at,
 *   door: 'connector',
 *   assistant: 'Claude',
 * })
 * let agent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
 *   'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
 * let safari = new Request('https://yaks.app/login', {
 *   headers: { 'user-agent': agent },
 * })
 * assertEquals(arrivedOf(came, 'app', { now: at, app: 'books', req: safari }), {
 *   at,
 *   door: 'app',
 *   page: 'church',
 *   campaign: 'meta//',
 *   said: { utm_source: 'meta', fbclid: 'Ab1' },
 *   app: 'books',
 *   client: 'browser',
 *   agent,
 *   clicked: '1970-01-01T00:00:00.005Z',
 * })
 * ```
 */
export let arrivedOf = (
  came: Came | null,
  door: Door,
  { now = new Date().toISOString(), assistant, inviter, app, req }: {
    now?: string
    assistant?: string
    inviter?: string
    app?: string
    req?: Request
  } = {},
): Arrived => {
  let said = came?.said ?? {}, named = campaign(came)
  let brought = door == 'app' ? app : came?.app
  let client = req && clientOf(req, came)
  // Kept until they sign up, for what the ad's network is told (`joinedBy`).
  let agent = client == 'browser' && clicked(came)
    ? req?.headers.get('user-agent')
    : undefined
  return {
    at: now,
    door,
    ...came?.page ? { page: came.page } : {},
    ...named ? { campaign: named } : {},
    ...Object.keys(said).length ? { said } : {},
    ...brought ? { app: brought } : {},
    ...assistant ? { assistant: assistant.slice(0, CAP) } : {},
    ...inviter ? { inviter } : {},
    ...client ? { client } : {},
    ...came && agent
      ? {
        agent: agent.slice(0, CAP),
        clicked: new Date(came.at).toISOString(),
      }
      : {},
  }
}

/**
 * What an ad network is told of a sign-up kept as `arrived`, made once its
 * person has a space, when no request of theirs is in hand: null unless an
 * ad's click in a person's browser brought them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let came = { at: 5, said: { fbclid: 'Ab1' } }
 * let kept = {
 *   said: came.said,
 *   agent: 'Safari',
 *   clicked: '1970-01-01T00:00:00.005Z',
 * }
 * let told = joinedBy(kept, { id: 'ann', url: 'https://yaks.app/login', now: 9 })
 * assertEquals(told, {
 *   told: 'signup',
 *   id: 'ann',
 *   url: 'https://yaks.app/login',
 *   at: 9,
 *   ip: '',
 *   agent: 'Safari',
 *   came,
 * })
 * assertEquals(joinedBy(arrivedOf(came, 'email'), { id: 'bo', url: '' }), null)
 * ```
 */
export let joinedBy = (
  kept: Pick<Arrived, 'said' | 'agent' | 'clicked'>,
  { id, url, now = Date.now() }: { id: string; url: string; now?: number },
): Conversion | null => {
  let came = { at: Date.parse(kept.clicked ?? ''), said: kept.said ?? {} }
  return kept.agent && kept.clicked && clicked(came)
    ? { told: 'signup', id, url, at: now, ip: '', agent: kept.agent, came }
    : null
}
