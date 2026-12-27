/**
 * `@yaks/visits/arrival` — how a visitor first came to a yaks app: the
 * site that linked them, the page they landed on, and the campaign tags and
 * ad click ids their link carried (T-7201).
 *
 * A browser is already one anonymous, first-party visitor to every app it
 * opens: the instrument the platform's cookie holds (`via`), which its writes
 * carry and a sign-in keeps. What it never kept is how that browser first
 * came. The page's own script says so once it runs (the app's `seen` door),
 * and the first time a browser says it, its arrival is kept in a cookie of
 * the app's own ({@link cookieOf}), named for the app, on its host and under
 * its mount, so no other app, not even its space's home app at `/`, and no
 * third party reads it. Every later request into the app
 * carries it: yaks.app hands it on to the app's worker and store as a header
 * (`ARRIVED_HEADER`), and what the visitor then does (a sign-up through a
 * form, a checkout) keeps it as `arrived{at, landing, from, source, said}`,
 * so an order or a registration says how its person first arrived, long after
 * the cookie and the visit counts are gone.
 *
 * A link is believed as it came: a visitor can only misstate their own
 * arrival, and each value is capped. The referrer is kept as a host and
 * nothing more, so a search's terms never are.
 *
 * ```ts
 * import { arrivalOf, arrived, heard, told } from '@yaks/visits/arrival'
 * import { equal } from '@yaks/testing'
 *
 * let a = arrivalOf({
 *   path: '/print-your-book',
 *   from: 'https://www.google.com/',
 *   search: '?utm_source=news&utm_campaign=winter&q=x',
 * }, 'printbound.net', '2026-12-09T14:42:14.000Z')
 * equal(arrived(a), {
 *   at: '2026-12-09T14:42:14.000Z',
 *   landing: '/print-your-book',
 *   from: 'www.google.com',
 *   source: 'news',
 *   said: { utm_source: 'news', utm_campaign: 'winter' },
 * })
 * let app = '6f1c1b3e-0b5e-4c4a-9d1a-2b8f8c1d7e10'
 * let cookie = told(a, '/', app).split(';')[0]
 * equal(heard(cookie, app), a)
 * equal(heard(cookie, 'another-app'), null)
 * ```
 *
 * @module
 */
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { cookieValue } from '@yaks/platform/cookie'

/** Where an app's page says it ran, from the app's root (./page-views.ts
 * `pageRan`). */
export let SEEN: string = '/_web/seen'

/** How a visitor first came: when, the path they landed on, the host that
 * linked them (empty for none), and the campaign tags and click ids their
 * link carried. */
export type Arrival = {
  at: string
  landing: string
  from: string
  said: Record<string, string>
}

/** An arrival as a row keeps it, with its {@link sourceOf} beside it. */
export type Arrived = Arrival & { source: string }

/** The name of the cookie an arrival at the app `app` (its eid) rides in. */
export let cookieOf = (app: string) => `yak_arrived_${app}`

/** How long the cookie is kept: the longest a browser keeps one. */
export let KEPT_DAYS = 400

let TAG = /^utm_(source|medium|campaign|content|term)$/
let CLICK = /^[a-z]{1,8}clid$/

/** A query parameter that records where a link came from, not what it
 * opens: a `utm_*` tag or an ad network's click id (`gclid`, `fbclid`). */
export let attributionTag = (name: string): boolean =>
  TAG.test(name) || CLICK.test(name)

// A value is whatever the link said, so it is capped rather than trusted.
let CAP = 200

let clip = (s: string) => s.slice(0, CAP)

/**
 * The site that linked a visitor here, as a host and nothing more: no path,
 * no query. A link from the same `host` refers nobody.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(referred('https://www.google.com/search?q=a', 'a.test'), 'www.google.com')
 * assertEquals(referred('https://a.test/x', 'a.test'), '')
 * assertEquals(referred('nonsense', 'a.test'), '')
 * ```
 */
export let referred = (referer: string | null, host: string): string => {
  let from = ''
  try {
    from = referer ? new URL(referer).host : ''
  } catch { /* An address that does not parse links nobody. */ }
  return from == host ? '' : from
}

/** The campaign tags and click ids in an address's query. */
export let tagsOf = (search: string): Record<string, string> => {
  let said: Record<string, string> = {}
  for (let [k, v] of new URLSearchParams(search)) {
    if (attributionTag(k) && v) said[k] = clip(v)
  }
  return said
}

/** A browser's arrival at `now`, from what its first page that ran said: its
 * path, its referrer, and its query, of which only the attribution tags are
 * kept. `host` is the page's own. */
export let arrivalOf = (
  page: { path: string; from: string | null; search?: string | null },
  host: string,
  now: string,
): Arrival => ({
  at: now,
  landing: clip(page.path || '/'),
  from: clip(referred(page.from, host)),
  said: tagsOf(page.search ?? ''),
})

// The ad networks whose click ids say who sent a visitor when no tag does.
let CLICKS: Record<string, string> = {
  gclid: 'google ads',
  dclid: 'google ads',
  fbclid: 'facebook',
  ttclid: 'tiktok',
  twclid: 'x',
  yclid: 'yandex',
}

/**
 * Where an arrival came from, in a word: its `utm_source`, else the ad
 * network its click id names, else the site that linked it, else `direct`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = { at: '', landing: '/' }
 * assertEquals(sourceOf({ ...at, from: 'www.google.com', said: {} }), 'google.com')
 * assertEquals(sourceOf({ ...at, from: '', said: { gclid: 'x' } }), 'google ads')
 * assertEquals(sourceOf({ ...at, from: 'x.test', said: { utm_source: 'news' } }), 'news')
 * assertEquals(sourceOf({ ...at, from: '', said: {} }), 'direct')
 * ```
 */
export let sourceOf = (a: Arrival): string => {
  let click = Object.keys(a.said).find((k) => CLICK.test(k))
  return a.said.utm_source ||
    (click ? CLICKS[click] ?? click : '') ||
    a.from.replace(/^www\./, '') ||
    'direct'
}

/** An arrival as a row keeps it: `arrived{at, landing, from, source,
 * said}`. */
export let arrived = (a: Arrival): Arrived => ({ ...a, source: sourceOf(a) })

/** An arrival in one string, as its cookie and its header carry it. */
export let packed = (a: Arrival): string =>
  String(
    new URLSearchParams({
      at: a.at,
      landing: a.landing,
      ...a.from ? { from: a.from } : {},
      ...a.said,
    }),
  )

/**
 * An arrival packed into at most `most` characters, as a payment provider's
 * tag takes it: its tags dropped, the last first, until it fits.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let a = { at: '2026-12-09T00:00:00.000Z', landing: '/', from: '', said: { utm_source: 'news', utm_term: 'x'.repeat(200) } }
 * assertEquals(fitted(a, 100), 'at=2026-12-09T00%3A00%3A00.000Z&landing=%2F&utm_source=news')
 * ```
 */
export let fitted = (a: Arrival, most = 500): string => {
  let said = Object.entries(a.said), out = packed(a)
  while (out.length > most && said.length) {
    said.pop()
    out = packed({ ...a, said: Object.fromEntries(said) })
  }
  return out.slice(0, most)
}

/** The arrival a {@link packed} string says, or null where it says none. */
export let unpacked = (value: string | null | undefined): Arrival | null => {
  if (!value) return null
  let q = new URLSearchParams(value)
  let at = q.get('at') ?? ''
  if (Number.isNaN(Date.parse(at))) return null
  return {
    at,
    landing: clip(q.get('landing') || '/'),
    from: clip(q.get('from') ?? ''),
    said: tagsOf(String(q)),
  }
}

/** The arrival at the app `app` a request's Cookie header carries, or
 * null. */
export let heard = (cookie: string | null, app: string): Arrival | null => {
  try {
    return unpacked(
      decodeURIComponent(cookieValue(cookie, cookieOf(app)) ?? ''),
    )
  } catch {
    return null
  }
}

/** The Set-Cookie that keeps `a` for the app `app` mounted at `path`. */
export let told = (a: Arrival, path: string, app: string): string =>
  `${cookieOf(app)}=${encodeURIComponent(packed(a))}; Path=${path}; Max-Age=${
    KEPT_DAYS * 86400
  }; Secure; HttpOnly; SameSite=Lax`

/** The arrival a request into the app `app` carries: the header yaks.app
 * handed on, else the app's own cookie. */
export let carried = (req: Request, app: string): Arrival | null =>
  unpacked(req.headers.get(ARRIVED_HEADER)) ??
    heard(req.headers.get('cookie'), app)
