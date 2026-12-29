/**
 * `@yaks/visits/visitor` — who asked for a page: a person, a likely bot, a
 * bot Cloudflare verified, or, before visits were told apart, unknown
 * (T-4012, T-4019). One classification for every count of
 * visits: an app's Who visited, the admin's pages and yaks.app's own funnel.
 *
 * A visit is marked twice, as two data points with nothing joining them:
 *
 * 1. The request, when the page is answered ({@link classed}): `verified`
 *    where Cloudflare names a verified bot's category, `agent` for an AI
 *    assistant naming itself, `bot` for anything else that is plainly not a
 *    person's browser, and `browser` for the rest.
 * 2. The page's own script, once it runs (yaks.app's `seen` door): `person`.
 *    A fetch that never runs the page never says so, and that is most bots,
 *    a scanner that names Chrome among them.
 *
 * So a count is read from both ({@link split}): people are the pages whose
 * script ran, the verified bots are the requests Cloudflare named, and every
 * other request is a likely bot's. Before {@link SINCE}, when pages had not
 * all begun to say they ran, a `browser` request no page answers for is
 * unknown: a person's or a scraper's, and nothing kept tells which. The
 * other words were judged then too, by the hand-written list `isbot` later
 * replaced, and still count as bots; the user agent and Cloudflare's verdict
 * were never kept, so nothing more can be judged.
 *
 * Signals there are and are not (T-4012):
 *
 * - Cloudflare's `request.cf.verifiedBotCategory` is set on yaks.app's plan
 *   (Pro): AhrefsBot arrived as `Search Engine Optimization`.
 * - `request.cf.botManagement` arrives, but its score is 99 and `verifiedBot`
 *   false on every request, AhrefsBot's too: Bot Management is Enterprise's,
 *   and its score is not ours to read (the zone's analytics refuse
 *   `botScore`).
 * - The user agent, against `isbot`'s maintained list.
 * - No maintained list of datacenter networks fits a Worker, but the few
 *   clouds whose rented browsers run a page's script are listed by number
 *   (`NETWORKS`), since the script alone does not tell them apart.
 * - Cookies and request rates would mean keeping who someone is, which a
 *   visit never does.
 *
 * ```ts
 * import { classed, split } from '@yaks/visits/visitor'
 * import { equal } from '@yaks/testing'
 *
 * let asked = (ua: string, cf = {}) =>
 *   classed(Object.assign(new Request('https://x.test/', {
 *     headers: { 'user-agent': ua },
 *   }), { cf }))
 * let chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ' +
 *   '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
 * equal(asked(chrome), 'browser')
 * equal(asked(chrome, { verifiedBotCategory: 'AI Assistant' }), 'verified')
 * equal(asked('Mozilla/5.0 (compatible; AhrefsBot/7.0)'), 'bot')
 * equal(asked('curl/8.5.0'), 'bot')
 * equal(split({ person: 3, browser: 10, bot: 4, verified: 1 }), {
 *   people: 3, bots: 11, verified: 1, unknown: 0,
 * })
 * equal(split({ ran: 2, early: 120 }), {
 *   people: 2, bots: 0, verified: 0, unknown: 118,
 * })
 * ```
 *
 * @module
 */
import { isbot } from 'isbot'
import type { Split } from '@yaks/dashboard/visit-counts'
import { and, eq, type Expr, fn, lit, lt } from '@yaks/sql/core'

/** A request as the runtime hands it over, with Cloudflare's own facts on
 * it: the client's country, the network (autonomous system) it asked from,
 * and the category of a bot Cloudflare verified. */
export type Visited = Request & {
  cf?: {
    country?: string
    asn?: number
    asOrganization?: string
    verifiedBotCategory?: string
  }
}

/** What a visit's data point says asked, in one word. */
export type Kind =
  | 'person'
  | 'browser'
  | 'verified'
  | 'agent'
  | 'bot'
  | 'test'

// The AI assistants and the answer engines, which are neither a person's
// browser nor an old-fashioned crawler. Tested before `isbot`, which counts
// them as bots, so they are told apart.
let AGENTS =
  /claude|anthropic|gptbot|chatgpt|openai|oai-search|perplexity|gemini|google-extended|cohere|bytespider|amazonbot|meta-externalagent|applebot-extended|ccbot|duckassist|youbot/i

// The shape every browser's user agent has: `Mozilla/5.0`, its platform in
// parentheses, then its engine and the engine's version (Chrome, Edge, Safari
// and every in-app browser say `AppleWebKit/…`, Firefox `Gecko/…`). A scanner
// that borrows a browser's words seldom borrows the shape: `Mozilla/5.0
// (compatible; …)`, `Mozilla/5.0 (l9scan/…; +https://leakix.net)`, a bare
// `Mozilla/5.0`, `Mozilla/5.0 (Macintosh) AppleWebKit Safari` or a greeting.
// Over yaks.app's home page visits from 2026-11-07 to 11-21 every one without
// it that the crawler list let through, 187 of 871, was one Cloudflare rates
// automated, and no request it rates a likely human lacked it (T-2299).
let BROWSER = /^Mozilla\/5\.0 \([^)]+\) (AppleWebKit|Gecko)\/\d/

// Networks whose every request is a machine's, whatever browser it names: an
// ad network fetching and rendering an ad's landing page to review it, minutes
// after the ad is made and before anyone has seen it, says it is Chrome; and
// the clouds scrapers rent, whose browsers run a page's script as a person's
// does: of the 47 home page visits counted by their script from 2026-11-30 to
// 12-05, 7 came from Google Cloud, AWS and OVH (T-5779). By the autonomous
// system number Cloudflare reads the address as, and by the organisation's
// name for a number not listed.
let NETWORKS = {
  asns: new Set([
    32934, // Meta (Facebook)
    63293, // Meta (Facebook)
    54115, // Meta (Facebook)
    396982, // Google Cloud
    16509, // Amazon Web Services
    14618, // Amazon Web Services
    16276, // OVH
  ]),
  orgs: /^(facebook|meta platforms)\b/i,
}

let crawls = (cf: Visited['cf']) =>
  NETWORKS.asns.has(cf?.asn ?? 0) ||
  NETWORKS.orgs.test(cf?.asOrganization ?? '')

/// isPhone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148') -> true
/// isPhone('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36') -> true
/// isPhone('Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36') -> false
/// isPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15') -> false
/** Whether a user agent is a phone's, told as an app's opening is
 * (@yaks/serving/open-script): a tablet is not one. */
export let isPhone = (ua: string): boolean =>
  !/iPad|Tablet|Android(?!.*Mobile)/i.test(ua) &&
  /Mobile|iPhone|Android/i.test(ua)

/**
 * What kind of client asked for a page: `verified`, `agent`, `bot` or
 * `browser` — the only thing kept of its user agent and its network. An
 * absent UA, or one without a browser's shape, is a script or a scanner:
 * every browser sends one, and alike. A `browser` is a person's only once
 * its page runs.
 */
export let classed = (req: Request): Kind => {
  let ua = req.headers.get('user-agent')
  let cf = (req as Visited).cf
  return cf?.verifiedBotCategory
    ? 'verified'
    : !ua
    ? 'bot'
    : AGENTS.test(ua)
    ? 'agent'
    : isbot(ua) || !BROWSER.test(ua) || crawls(cf)
    ? 'bot'
    : 'browser'
}

/** Whether a person's browser may have asked. */
export let isPerson = (req: Request): boolean => classed(req) == 'browser'

/** When pages began saying they ran. Before it a `browser` request no page
 * answers for is unknown; from it, a likely bot's. */
export let SINCE = '2026-11-27 12:00:00'

// Whether a data point was written before pages said they ran.
let before = (timestamp: Expr) => lt(timestamp, fn('toDateTime', lit(SINCE)))

/**
 * A data point's kind for counting, from its word (`client`) and when it was
 * written (`timestamp`), as Analytics Engine SQL: `early` for a browser's
 * request before {@link SINCE}, `ran` for a page that ran before it, and
 * otherwise the word itself.
 */
export let kindOf = (client: Expr, timestamp: Expr): Expr =>
  fn(
    'if',
    and(eq(client, lit('browser')), before(timestamp)),
    lit('early'),
    fn(
      'if',
      and(eq(client, lit('person')), before(timestamp)),
      lit('ran'),
      client,
    ),
  )

// The kinds that are not a likely bot's request.
let NOT_BOTS = new Set([
  'person',
  'early',
  'browser',
  'verified',
  'ran',
  'test',
])

/**
 * Views by {@link kindOf}, split: people are the pages that ran; verified
 * bots the requests Cloudflare named; likely bots every other request, and a
 * browser's that no page that ran answers for; unknown a browser's before
 * {@link SINCE} that none answers for. A page can run with no request counted
 * (a page its app's own worker keeps), so those never go below none.
 */
export let split = (views: Partial<Record<string, number>>): Split => {
  let n = (kind: string) => views[kind] ?? 0
  let bots = Object.entries(views)
    .filter(([kind]) => !NOT_BOTS.has(kind))
    .reduce((sum, [, v]) => sum + (v ?? 0), 0)
  return {
    people: n('person') + n('ran'),
    bots: bots + Math.max(0, n('browser') - n('person')),
    verified: n('verified'),
    unknown: Math.max(0, n('early') - n('ran')),
  }
}

/** Every visit a split counts: what a list with bots shown sums. */
export let all = (s: Split) => s.people + s.bots + s.verified + s.unknown
