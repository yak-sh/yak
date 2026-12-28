// Who is asking (D-32318 §Auth): the platform session cookie, verified with
// the shared secret (token.ts), joined to the person's membership in the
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
import { COOKIE, cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import { domainOf, hostOf } from '@yaks/platform/routes'
import { seal } from '@yaks/platform/seal'
import { apex } from '@yaks/platform/host'
import { instrumentEid } from '@yaks/platform/instrument'
import { nobody, type Who } from '@yaks/platform/caller'
import type { Role } from '@yaks/platform/directory-types'
import { sha256 } from '@yaks/graph/sha256'
import type { Withholds } from '@yaks/model'
import { type Claims, cookie, sign } from './token.ts'
import {
  type BrowserSessions,
  seen,
  sessionId,
  type Sitting,
} from './browser-sessions.ts'
import type { SessionSeed } from './browser-session-rows.ts'
import {
  type Browser,
  browserOf,
  hostCookie,
  type Keeping,
  SESSION,
  sessionCookie,
  verifiedSession,
} from './browser-cookie.ts'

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
   * (@yaks/connector/listings `withholdsOf`). */
  withholds?: Withholds
  /** A verified instrument, independent of the authentication method below. */
  instrument?: string
  /** Digital commerce is not offered at the caller’s connector address. */
  commerceRestricted?: true
  /** Stable identity of the OAuth connection, independent of token rotation. */
  connection?: string
  // How they got in. `grant` is the CLI's short-lived bearer
  // (@yaks/identity/grants), which the identity door mints for a caller and
  // verifies itself.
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

/** The person a session cookie names, before its reach is checked (`whoIs`
 * checks that): what a door asks about beside the place, so one directory read
 * answers both. Nobody for a signed-out browser. */
export let sessionPerson = async (
  req: Request,
  env: Keeping,
): Promise<string | null> => {
  let secret = env.SESSION_SECRET
  let token = sessionCookie(req, env)
  if (!token || !secret) return null
  return (await verifiedSession(req, token, secret))?.person ?? null
}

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

// Does the answer already say what this session is? Signing in and the
// handoff each set the cookie themselves, and each knows something about it
// that a blanket renewal does not.
let sets = (res: Response) =>
  res.headers.getSetCookie().some((set) =>
    set.startsWith(`${COOKIE}=`) || set.startsWith(`${HOST_COOKIE}=`)
  )

// The instrument each request's browser was given on it, where it came with
// none: nothing has been written with it, so it holds nothing
// (@yaks/visits/visits `ownOf` asks the directory nothing for it).
let born = new WeakMap<Request, string>()

/** Whether `via` was minted for this request, which `browsing` served. */
export let newcomer = (req: Request, via: string): boolean =>
  born.get(req) == instrumentEid(via)

/** A cookie's claims whose session the directory holds. */
export type Live = Claims & { via: string }

/** The session cookie's readers and its writers, over a host's sessions. */
export type Sessions<E> = {
  sessionReading: (
    req: Request,
    env: E,
    dir?: Sitting,
  ) => Promise<Live | null>
  lapsed: (
    req: Request,
    env: E,
    dir?: Sitting,
  ) => Promise<{ person: string; why: string } | null>
  sessionAt: (
    req: Request,
    env: E,
    space?: string | null,
    dir?: Sitting,
  ) => Promise<Live | null>
  whoIs: (
    req: Request,
    env: E,
    roleOf: (person: string) => Promise<Role | null>,
    space?: string | null,
    dir?: Sitting,
  ) => Promise<Who>
  sessionStart: (req: Request, env: E) => Promise<SessionSeed>
  minted: (
    req: Request,
    env: E,
    secret: string,
    person: string,
    space?: string | null,
    prepared?: SessionSeed,
  ) => Promise<string>
  signedOut: (req: Request, env: E, secret: string) => Promise<string>
  browsing: (
    req: Request,
    env: E,
    serve: (req: Request) => Promise<Response>,
    remember?: boolean,
  ) => Promise<Response>
  slid: (req: Request, env: E, res: Response) => Promise<Response>
}

/** The session cookie over the browser sessions a host keeps. */
export let sessionsOf = <E extends Keeping>(
  browsers: Pick<BrowserSessions<E>, 'held' | 'unheld' | 'keep' | 'end'>,
): Sessions<E> => {
  let liveSession = async (
    env: E,
    token: string,
    claims: Claims,
    dir?: Sitting,
  ) => {
    let via = claims.via ?? `session:${sha256(token)}`
    return await browsers.held(env, { ...claims, via }, dir)
      ? { ...claims, via }
      : null
  }

  /** The cookie's person and live credential, before its space is checked. */
  let sessionReading = async (
    req: Request,
    env: E,
    dir?: Sitting,
  ) => {
    let secret = env.SESSION_SECRET
    let token = sessionCookie(req, env)
    if (!token || !secret) return null
    let claims = await verifiedSession(req, token, secret)
    return claims && await liveSession(env, token, claims, dir)
  }

  /** The person a cookie that verifies names, and why the directory no longer
   * holds its session; null for one that does not verify, or holds. */
  let lapsed = async (req: Request, env: E, dir?: Sitting) => {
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
  let sessionAt = async (
    req: Request,
    env: E,
    space: string | null = null,
    dir?: Sitting,
  ) => {
    let claims = await sessionReading(req, env, dir)
    return claims && (!claims.space || claims.space == space) ? claims : null
  }

  let whoIs = async (
    req: Request,
    env: E,
    roleOf: (person: string) => Promise<Role | null>,
    space: string | null = null,
    dir?: Sitting,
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
        : { session: sessionId(claims) },
    }
  }

  // One session cookie, minted: the token this secret signs and the Set-Cookie
  // that carries it — on the apex, or host-only on a customer's own domain.
  // Signing in, the custom-domain handoff and the renewal below all mint the
  // same thing, so a session's life is said in one place.
  let renewed = async (
    req: Request,
    env: E,
    secret: string,
    claims: Claims & { via: string; session: string },
  ) => {
    await browsers.keep(env, req, claims)
    return sign(claims, secret)
  }

  let sessionStart = async (
    req: Request,
    env: E,
  ): Promise<SessionSeed> => {
    let browser = await browserOf(req, env.SESSION_SECRET, env)
    return {
      eid: crypto.randomUUID(),
      via: browser?.source ?? browser?.via ?? crypto.randomUUID(),
      until: new Date((Math.floor(Date.now() / 1000) + SESSION) * 1000)
        .toISOString(),
      ...seen(req),
    }
  }

  let sessionSet = (
    req: Request,
    env: E,
    token: string,
    space?: string | null,
  ) => {
    let domain = domainOf(req, env)
    // A space's sign-in must not overwrite the account cookie for other hosts.
    return space && domain
      ? hostCookie(token, SESSION)
      : cookie(token, domain, SESSION)
  }

  let minted = async (
    req: Request,
    env: E,
    secret: string,
    person: string,
    space: string | null = null,
    prepared?: SessionSeed,
  ) => {
    if (prepared) {
      return sessionSet(
        req,
        env,
        await sign({
          person,
          space,
          via: prepared.via,
          session: prepared.eid,
          exp: Date.parse(prepared.until) / 1000,
        }, secret),
        space,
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
        ? sessionId(current)
        : crypto.randomUUID(),
    })
    return sessionSet(req, env, token, space)
  }

  /** Explicit sign-out starts fresh guest work. The preceding instrument keeps
   * its directory claim and unfinished attribution receipts for that person. */
  let signedOut = async (req: Request, env: E, secret: string) => {
    let token = sessionCookie(req, env)
    let claims = token && await verifiedSession(req, token, secret)
    if (claims) {
      let via = claims.via ?? `session:${sha256(token!)}`
      await browsers.end(env, {
        eid: sessionId({ ...claims, via }),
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

  /** Serve an app with the browser's own vouched instrument. The same cookie
   * holds a browser seal while signed out and a session seal while signed in;
   * an old session gains an instrument without losing its person or standing.
   * The request handed to the door already carries it, so the first write is
   * stamped with the same instrument the browser receives in the answer. */
  let browsing = async (
    req: Request,
    env: E,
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
        session: sessionId(claims),
        via,
        exp,
      })
      : await seal('browser', { via, exp } satisfies Browser, secret)
    let headers = new Headers(req.headers)
    let protectedHere = hostOf(req, env) == apex(env) ||
      cookieValue(headers.get('cookie'), HOST_COOKIE) != null
    let kept = (headers.get('cookie') ?? '').split(';').map((c) => c.trim())
      .filter((c) =>
        c && c.split('=')[0] != COOKIE &&
        (!protectedHere || c.split('=')[0] != HOST_COOKIE)
      )
    headers.set(
      'cookie',
      [
        ...kept,
        `${COOKIE}=${token}`,
        ...protectedHere ? [`${HOST_COOKIE}=${token}`] : [],
      ].join('; '),
    )
    let res = await serve(new Request(req, { headers }))
    if (!remember || res.status == 101 || sets(res)) return res
    let out = new Headers(res.headers)
    out.append(
      'set-cookie',
      protectedHere && hostOf(req, env) != apex(env)
        ? hostCookie(token, SESSION)
        : sessionSet(req, env, token, claims?.space),
    )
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
  let slid = async (
    req: Request,
    env: E,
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
      sessionSet(
        req,
        env,
        await renewed(req, env, env.SESSION_SECRET, {
          person: claims.person,
          space: claims.space,
          via: claims.via,
          session: sessionId(claims),
          exp: Math.floor(Date.now() / 1000) + SESSION,
        }),
        claims.space,
      ),
    )
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  }

  return {
    sessionReading,
    lapsed,
    sessionAt,
    whoIs,
    sessionStart,
    minted,
    signedOut,
    browsing,
    slid,
  }
}
