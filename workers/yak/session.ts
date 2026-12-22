// Who is asking (D-32318 §Auth): the platform session cookie, verified with
// the shared secret (lib/token.ts), joined to the person's membership in the
// space the request is for. The kernel is the one reader of the cookie —
// what serves an app gets the vouch instead, and never the cookie — and the
// only writer of it, so a client cannot send one: every request to a store is
// built from scratch by `storeOf` (door.ts), which strips the set before it
// stamps its own.
//
// The rule is not kept here. `member`, `grant` and `access` are @yaks/member's
// components, and the two questions they answer — may this level read a thing
// in this mode (`reads`), may it write one (`edits`, or `writes` for a level
// alone) — are that package's own words, asked at each door with `who.role` and
// the app's `access` in hand. The kernel's `Role` is member's `Level` and its
// `Access` is member's `Mode`, so a door and the graph that enforces it
// (graph.ts `authenticating`, @yaks/member's precondition guard) read the same
// predicate off the same words, with nothing in between to drift.
//
// The cookie's life is here too, at the bottom: how long one lasts, what one
// is minted as, and the renewal that makes a session slide. The doors that
// mint one (identity.ts) and the router the renewal hangs off (index.ts) are
// elsewhere; what a session is belongs beside who is asking.
import { COOKIE, cookie, opened, seal, sign } from '@yaks/platform/token'
import type { Directory } from './directory.ts'
import type { Role } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { apex, type Host } from '@yaks/platform/host'
import { ADDRESS, hostOf } from '@yaks/platform/routes'
import { agentEid, agentRow, instrumentEid } from '@yaks/platform/instrument'
import type { Bundle } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import type { Withholds } from '@yaks/model'
import type { Claims } from '@yaks/platform/token'
import * as browsers from './browser-sessions.ts'
import {
  HOST_COOKIE,
  sessionCookie,
  verifiedSession,
} from './browser-cookie.ts'

import { APP_ROLES, FRIEND_READER, PASSES } from '@yaks/platform/app-authority'
import type { ServiceAuthority } from '@yaks/connections'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'

export type Who = {
  /** The bearer covers this app's data and optionally its commands. */
  appToken?: { readOnly: boolean }
  /** A customer operation, never merchant store membership. */
  service?: ServiceAuthority
  /** Explicit platform administrative access, vouched by the kernel. */
  administrative?: boolean
  person: string | null
  /** Display name, when it arrived with this person’s routing snapshot. */
  title?: string | null
  skin?: string
  sidecar?: SidecarFold
  /** Earlier guest instruments this person claimed, freshly read from the directory. */
  browsers?: string[]
  /** The writer credited for work authorized by this person. */
  actor?: string
  /** The agent this person's credential is held by (a connector client, the
   * CLI), by its name; absent for the person at their own browser. */
  agent?: string
  /** The outputs that agent's calls may start no model for. */
  withholds?: Withholds
  role: Role | null
  friend?: boolean
  roles?: string[]
  /** An Operator panel admitted to the content conversation for this app. */
  contentApp?: string
  /** The instrument the kernel verified, independent of the person's level. */
  via?: string
  /** How that instrument first came to the app, as its cookie said when the
   * app's worker was handed the visit (@yaks/platform/arrival `packed`). */
  arrived?: string
  /** The role above is held by a grant on the one app this request is for,
   * not by a seat on the space's roster (T-37615). A guest of one app reads
   * and writes that app's data and sees its page exactly as a member does, and
   * reaches nothing else in the space — its files included, since writing an
   * app's bytes stays a member's act (apps.ts, public/docs/sharing.md). */
  guest?: boolean
  /** A stranger at a private published app, served it from its sample or
   * from a store of their own (@yaks/platform/visits): `kept` once that store
   * became an app of theirs. Their role is that store's, and it never reaches
   * the floors only an owner stands on (graph.ts `VISITING`). */
  visit?: { kept: boolean }
  /** The app's own worker came back for this person, holding the grant the
   * kernel sealed when it handed them to it: the app chose to serve them, so
   * they are its customer, whatever their standing in its store. A customer
   * uses the services the app calls as themselves (service-call.ts
   * `serviceUser`); it opens nothing of the app's store. */
  customer?: true
  /** The unix second the credential this caller came in on dies at: the
   * cookie's `exp`, or a page token's. A sandboxed app's page token is minted
   * to die with it (page-token.ts). */
  until?: number
  /** The revocable browser credential behind a page token. */
  session?: string
  /** The caller came in on a sign-in lent to one render (lib/token.ts
   * `render`), which names no session row, and neither does its page token. */
  render?: true
  /** That render is a look (look.ts), asked for by this platform admin: the
   * page reads as the person sees it and changes nothing. */
  look?: string
  /** Whether the app's access lets this caller in, where a door that admits
   * strangers to some commands asks (@yaks/platform/app-command `admits`). */
  reads?: boolean
  /** The passes this browser holds on the app, working now, by their `pass`
   * rows' eids (@yaks/platform/passes): what a caller who holds nothing else
   * reads and uploads there. */
  passes?: string[]
}

/**
 * Who is asking at a door that takes a credential rather than a cookie alone
 * — the connector, the CLI (identity.ts `asking`, which is what mints one).
 * Beside `Who` because it is the same question one step earlier: `Who` is the
 * person and their seat in a space, this is the person and how they got in.
 */
export type Caller = {
  person: string
  /** A kernel-selected writer, separate from the authenticated person. */
  actor?: string
  /** The agent holding this credential, by its name ({@link Who} `agent`). */
  agent?: string
  /** The outputs calls to the address asked may start no model for
   * (@yaks/platform/listings `withholdsOf`). */
  withholds?: Withholds
  /** A verified instrument, independent of the authentication method below. */
  instrument?: string
  /** Stable identity of the OAuth connection, independent of token rotation. */
  connection?: string
  // How they got in. `grant` is the CLI's short-lived bearer (grants.ts),
  // which the identity door mints for a caller and verifies itself.
  via: 'session' | 'oauth' | 'grant'
  // The unix second this credential dies at — a bearer's own expiry, a
  // cookie's `exp`. `about` says it out loud (tools.ts), which is how a CLI
  // asks how long it has left.
  until?: number
  // A credential's grant id for OAuth or CLI. A CLI grant may name one space.
  grant?: string
  space?: string | null
  /** Stable identity for a session's space, including across a rename. */
  spaceEid?: string
}

export let nobody: Who = { person: null, role: null }

let liveSession = async (
  env: Env,
  token: string,
  claims: Claims,
  dir?: Directory,
) => {
  let via = claims.via ?? `session:${sha256(token)}`
  return await browsers.held(env, { ...claims, via }, dir)
    ? { ...claims, via }
    : null
}

/** The cookie's person and live credential, before its space is checked. */
export let sessionReading = async (
  req: Request,
  env: Env,
  dir?: Directory,
) => {
  let secret = env.SESSION_SECRET
  let token = sessionCookie(req, env)
  if (!token || !secret) return null
  let claims = await verifiedSession(req, token, secret)
  return claims && await liveSession(env, token, claims, dir)
}

/** The person a cookie that verifies names, and why the directory no longer
 * holds its session; null for one that does not verify, or holds. */
export let lapsed = async (req: Request, env: Env, dir?: Directory) => {
  let secret = env.SESSION_SECRET
  let token = sessionCookie(req, env)
  let claims = token && secret
    ? await verifiedSession(req, token, secret)
    : null
  if (!claims) return null
  let via = claims.via ?? `session:${sha256(token!)}`
  let why = await browsers.unheld(env, { ...claims, via }, dir)
  return why ? { person: claims.person, why } : null
}

/** A browser session within its reach. Account doors omit the space; app
 * doors name its eid. Full-account sessions keep every existing seat. */
export let sessionAt = async (
  req: Request,
  env: Env,
  space: string | null = null,
  dir?: Directory,
) => {
  let claims = await sessionReading(req, env, dir)
  return claims && (!claims.space || claims.space == space) ? claims : null
}

/** The person a session cookie names, before its reach is checked (`whoIs`
 * checks that): what a door asks about beside the place, so one directory read
 * answers both. Nobody for a signed-out browser. */
export let sessionPerson = async (
  req: Request,
  env: Pick<Env, 'SESSION_SECRET'> & Host,
): Promise<string | null> => {
  let secret = env.SESSION_SECRET
  let token = sessionCookie(req, env)
  if (!token || !secret) return null
  return (await verifiedSession(req, token, secret))?.person ?? null
}

export let whoIs = async (
  req: Request,
  env: Env,
  roleOf: (person: string) => Promise<Role | null>,
  space: string | null = null,
  dir?: Directory,
): Promise<Who> => {
  let secret = env.SESSION_SECRET
  let token = sessionCookie(req, env)
  if (!token || !secret) return nobody
  let offered = await verifiedSession(req, token, secret)
  let [claims, role] = offered && (!offered.space || offered.space == space)
    ? await Promise.all([
      liveSession(env, token, offered, dir),
      roleOf(offered.person),
    ])
    : [null, null]
  if (!claims) {
    let browser = await browserOf(req, secret, env)
    return browser
      ? { ...nobody, via: browser.via, until: browser.exp }
      : nobody
  }
  return {
    person: claims.person,
    role,
    until: claims.exp,
    via: instrumentEid(claims.via ?? `session:${sha256(token)}`),
    // Render sign-ins are deliberately rowless. A derived session ID on
    // their page token would require a browser session the render never made.
    ...claims.render
      ? { render: true as const, ...claims.look ? { look: claims.look } : {} }
      : { session: browsers.sessionId(claims) },
  }
}

// The headers an app is handed in the cookie's place.
export let vouched = (who: Who): Record<string, string> => ({
  ...(who.person ? { 'x-yak-person': who.person } : {}),
  ...(who.person && who.actor ? { 'x-yak-actor': who.actor } : {}),
  ...(who.role ? { 'x-yak-role': who.role } : {}),
  ...(who.roles ? { [APP_ROLES]: who.roles.join(',') } : {}),
  ...(who.via ? { 'x-yak-via': instrumentEid(who.via) } : {}),
  ...(who.person && who.browsers
    ? { 'x-yak-browsers': who.browsers.join(',') }
    : {}),
  ...(who.administrative ? { 'x-yak-administrative': '1' } : {}),
  ...(who.friend ? { [FRIEND_READER]: '1' } : {}),
  ...(who.visit ? { 'x-yak-visit': '1' } : {}),
  ...(who.passes?.length ? { [PASSES]: who.passes.join(',') } : {}),
})

/** The caller a store was handed, read back off the headers {@link vouched}
 * wrote, so a store can vouch the same caller to another store. The headers
 * say that a stranger is visiting, never whether their store is kept yet.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let who = { person: 'ada', role: 'editor' as const, via: crypto.randomUUID() }
 * assertEquals(vouched(vouchedAs(new Headers(vouched(who)))), vouched(who))
 * ```
 */
export let vouchedAs = (headers: Headers): Who => {
  let browsers = headers.get('x-yak-browsers')
  return {
    person: headers.get('x-yak-person'),
    role: headers.get('x-yak-role') as Role | null,
    ...(headers.has(APP_ROLES)
      ? { roles: headers.get(APP_ROLES)!.split(',') }
      : {}),
    ...(headers.has('x-yak-actor')
      ? { actor: headers.get('x-yak-actor')! }
      : {}),
    ...(headers.has('x-yak-via') ? { via: headers.get('x-yak-via')! } : {}),
    ...(browsers ? { browsers: browsers.split(',') } : {}),
    ...(headers.get('x-yak-administrative') == '1'
      ? { administrative: true }
      : {}),
    ...(headers.has(FRIEND_READER) ? { friend: true } : {}),
    ...(headers.get('x-yak-visit') == '1' ? { visit: { kept: false } } : {}),
    ...(headers.get(PASSES)
      ? { passes: headers.get(PASSES)!.split(',').filter(Boolean) }
      : {}),
  }
}

/** The writer a platform record of this caller's act names (M-31958): the
 * agent holding the person's credential, or the person at their own browser.
 * `rows` is the agent's directory row, written with the record. */
export let acting = (who: Who): { who: Who; rows: Bundle[] } =>
  who.person && who.agent && !who.actor
    ? {
      who: { ...who, actor: agentEid(who.person, who.agent) },
      rows: [agentRow(who.person, who.agent)],
    }
    : { who, rows: [] }

// The header a write adds to that vouch: what to call this person, so the
// store titles the person row it mints beside their rows (graph.ts `#vouching`)
// and a byline resolves to `{eid, name}` (listing.ts `named`). The name is
// the one they chose, else the front of their address (directory.ts
// `nameAt`); their address stays in the directory, since an app's store
// learns a name and never an address book (T-32654).
//
// Read at the write doors only — a read never mints a person, and every page
// load would otherwise pay for a name nobody wrote down — and by every write
// door: the page's (apps.ts `acting`) had it while the agent's routed write
// did not, so a loan written through graph_apply left the lending store
// calling the borrower a bare uuid (C-32800 item 5).
export let titling = async (
  dir: { nameAt: (person: string) => Promise<string | null> },
  person: string | null,
): Promise<Record<string, string>> => {
  let title = person && await dir.nameAt(person)
  return title ? { 'x-yak-title': title } : {}
}

// ── The cookie's life ──────────────────────────────────────────────────────

// Ninety days of inactivity; activity keeps a session alive without limit.
// The cookie is minted for this long and re-minted past half its life
// (`slid`), so a browser or a CLI that keeps asking never signs out and one
// that goes quiet for ninety days does. The cookie is the browser's; an
// agent's token has the provider's own, shorter life.
export let SESSION = 90 * 24 * 60 * 60

type Browser = {
  via: string
  exp: number
  /** The verified outside id whose stored receipts still use their old eid. */
  source?: string
}

let browserIdentity = (source: string, exp: number): Browser => {
  let via = instrumentEid(source)
  return { via, exp, ...source != via ? { source } : {} }
}

/** The browser's instrument off its cookie, whether signed in or out. A
 * browser seal authenticates no person and never opens as a session. */
export let browserOf = async (
  req: Request,
  secret: string | undefined,
  env: Host = {},
): Promise<Browser | null> => {
  let token = sessionCookie(req, env)
  if (!token || !secret) return null
  let claims = await verifiedSession(req, token, secret)
  if (claims) {
    return browserIdentity(
      claims.via ?? `session:${sha256(token)}`,
      claims.exp,
    )
  }
  let browser = await opened<Browser>('browser', token, secret)
  return browser && typeof browser.via == 'string' && browser.via &&
      typeof browser.exp == 'number' && browser.exp * 1000 > Date.now()
    ? browserIdentity(browser.via, browser.exp)
    : null
}

// What this platform needs to keep a session: the secret it signs with, and
// the apex the cookie is shared across.
type Keeper = Env

// The cookie's Domain: the platform's own apex, so one sign-in serves every
// space's hostname. On a dev host there is no domain to share — an IP takes
// no Domain attribute at all — so the cookie stays host-only.
// The cookie names the host the browser addressed. A custom domain's request
// is carried to its space's address (@yaks/platform/routes `aim`), which
// leaves the browser's own host in ADDRESS; a cookie for `yaks.app` set from
// there is one the browser drops.
export let domainOf = (req: Request, env: Host) => {
  let address = req.headers.get(ADDRESS)
  let host = address ? new URL(address).hostname : hostOf(req, env)
  return host == apex(env) || host.endsWith(`.${apex(env)}`) ? apex(env) : ''
}

// One session cookie, minted: the token this secret signs and the Set-Cookie
// that carries it — on the apex, or host-only on a customer's own domain.
// Signing in, the custom-domain handoff and the renewal below all mint the
// same thing, so a session's life is said in one place.
let renewed = async (
  req: Request,
  env: Env,
  secret: string,
  claims: Claims & { via: string; session: string },
) => {
  await browsers.keep(env, req, claims)
  return sign(claims, secret)
}

export let sessionStart = async (
  req: Request,
  env: Env,
): Promise<browsers.SessionSeed> => {
  let browser = await browserOf(req, env.SESSION_SECRET, env)
  return {
    eid: crypto.randomUUID(),
    via: browser?.source ?? browser?.via ?? crypto.randomUUID(),
    until: new Date((Math.floor(Date.now() / 1000) + SESSION) * 1000)
      .toISOString(),
    ...browsers.seen(req),
  }
}

export let minted = async (
  req: Request,
  env: Env,
  secret: string,
  person: string,
  space: string | null = null,
  prepared?: browsers.SessionSeed,
) => {
  if (prepared) {
    return cookie(
      await sign({
        person,
        space,
        via: prepared.via,
        session: prepared.eid,
        exp: Date.parse(prepared.until) / 1000,
      }, secret),
      domainOf(req, env),
      SESSION,
    )
  }
  let [browser, current] = await Promise.all([
    browserOf(req, secret, env),
    sessionAt(req, env, space),
  ])
  let token = await renewed(req, env, secret, {
    person,
    space,
    exp: Math.floor(Date.now() / 1000) + SESSION,
    via: browser?.source ?? browser?.via ?? crypto.randomUUID(),
    session: current?.person == person
      ? browsers.sessionId(current)
      : crypto.randomUUID(),
  })
  return cookie(token, domainOf(req, env), SESSION)
}

/** Explicit sign-out starts fresh guest work. The preceding instrument keeps
 * its directory claim and unfinished attribution receipts for that person. */
export let signedOut = async (req: Request, env: Env, secret: string) => {
  let token = sessionCookie(req, env)
  let claims = token && await verifiedSession(req, token, secret)
  if (claims) {
    let via = claims.via ?? `session:${sha256(token!)}`
    await browsers.end(env, {
      eid: browsers.sessionId({ ...claims, via }),
      person: claims.person,
      via: instrumentEid(via),
      until: new Date((Math.floor(Date.now() / 1000) + SESSION) * 1000)
        .toISOString(),
      agent: req.headers.get('user-agent') ?? 'Browser',
    })
  }
  let via = crypto.randomUUID()
  let exp = Math.floor(Date.now() / 1000) + SESSION
  return cookie(
    await seal('browser', { via, exp } satisfies Browser, secret),
    domainOf(req, env),
    SESSION,
  )
}

// Does the answer already say what this session is? Signing in and the
// handoff each set the cookie themselves, and each knows something about it
// that a blanket renewal does not.
let sets = (res: Response) =>
  new RegExp(`(?:^|,\\s*)${COOKIE}=`).test(res.headers.get('set-cookie') ?? '')

// The instrument each request's browser was given on it, where it came with
// none: nothing has been written with it, so it holds nothing
// (@yaks/platform/visits `ownOf` asks the directory nothing for it).
let born = new WeakMap<Request, string>()

/** Whether `via` was minted for this request, which `browsing` served. */
export let newcomer = (req: Request, via: string) =>
  born.get(req) == instrumentEid(via)

/** Serve an app with the browser's own vouched instrument. The same cookie
 * holds a browser seal while signed out and a session seal while signed in;
 * an old session gains an instrument without losing its person or standing.
 * The request handed to the door already carries it, so the first write is
 * stamped with the same instrument the browser receives in the answer. */
export let browsing = async (
  req: Request,
  env: Keeper,
  serve: (req: Request) => Promise<Response>,
  remember = true,
): Promise<Response> => {
  let secret = env.SESSION_SECRET
  if (!secret) return serve(req)
  let offered = await verifiedSession(
    req,
    sessionCookie(req, env) ?? '',
    secret,
  )
  if (offered?.render) return serve(req)
  let browser = await browserOf(req, secret, env)
  if (
    browser && (!offered || offered.via && !offered.legacy) &&
    browser.exp - Date.now() / 1000 > SESSION / 2
  ) return serve(req)
  let claims = offered ? await sessionAt(req, env, offered.space) : null
  if (offered && !claims) browser = null
  let via = browser?.source ?? browser?.via ?? crypto.randomUUID()
  if (!browser) born.set(req, instrumentEid(via))
  let exp = Math.floor(Date.now() / 1000) + SESSION
  let token = claims
    ? await renewed(req, env, secret, {
      person: claims.person,
      space: claims.space,
      session: browsers.sessionId(claims),
      via,
      exp,
    })
    : await seal('browser', { via, exp } satisfies Browser, secret)
  let headers = new Headers(req.headers)
  let kept = (headers.get('cookie') ?? '').split(';').map((c) => c.trim())
    .filter((c) =>
      c && c.split('=')[0] != COOKIE &&
      (hostOf(req, env) != apex(env) || c.split('=')[0] != HOST_COOKIE)
    )
  headers.set(
    'cookie',
    [
      ...kept,
      `${COOKIE}=${token}`,
      ...hostOf(req, env) == apex(env) ? [`${HOST_COOKIE}=${token}`] : [],
    ].join('; '),
  )
  let res = await serve(new Request(req, { headers }))
  if (!remember || res.status == 101 || sets(res)) return res
  let out = new Headers(res.headers)
  out.append('set-cookie', cookie(token, domainOf(req, env), SESSION))
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: out,
  })
}

// The session slides (T-35380). `SESSION` was always meant as a span of NOT
// signing in — the cookie was minted once and never renewed, which made it a
// hard limit instead — so an answer to a request whose cookie is past half
// its life carries a fresh one: the same person, the same standing, another
// ninety days. Activity keeps a session for as long as it goes on; only
// ninety days of silence ends one.
//
// Copies share a directory row, so ending the session ends every copy.
//
// It happens on the way out of the router (index.ts), where every request
// passes whatever door answered it, because every door has to slide and no
// door should have to remember to. An answer that sets the cookie itself is
// left alone (`sets`), and so is a socket, which has no body to copy. A
// sign-in lent to one render (`render`) ends when it was signed to.
export let slid = async (
  req: Request,
  env: Keeper,
  res: Response,
): Promise<Response> => {
  if (res.status == 101 || !env.SESSION_SECRET || sets(res)) return res
  let token = sessionCookie(req, env)
  if (!token) return res
  let offered = await verifiedSession(req, token, env.SESSION_SECRET)
  // A cookie sealed before 2c05d0f6 is re-minted on sight, whatever its age,
  // so the old ones leave as their people come back (lib/token_legacy.ts).
  if (
    !offered || offered.render ||
    !offered.legacy && offered.exp - Date.now() / 1000 > SESSION / 2
  ) return res
  let claims = await sessionAt(req, env, offered.space)
  if (!claims) return res
  let headers = new Headers(res.headers)
  headers.append(
    'set-cookie',
    cookie(
      await renewed(req, env, env.SESSION_SECRET, {
        person: claims.person,
        space: claims.space,
        via: claims.via,
        session: browsers.sessionId(claims),
        exp: Math.floor(Date.now() / 1000) + SESSION,
      }),
      domainOf(req, env),
      SESSION,
    ),
  )
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}
