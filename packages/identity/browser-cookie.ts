import { COOKIE, cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import { apex, type Host } from '@yaks/platform/host'
import { hostOf } from '@yaks/platform/routes'
import { opened } from '@yaks/platform/seal'
import { instrumentEid } from '@yaks/platform/instrument'
import { sha256 } from '@yaks/graph/sha256'
import { cookie, verify } from './token.ts'

/** What reading a browser's session takes of its host: the apex it answers
 * at, and the secret its sessions are signed with. */
export type Keeping = Host & { SESSION_SECRET?: string }

// Every shared cookie issued before this migration has expired by then.
export let SHARED_UNTIL: number = Date.parse('2027-02-16T00:00:00Z')

/** The session token a request carries: at the apex its protected cookie,
 * elsewhere the shared one. */
export let sessionCookie = (
  req: Request,
  env: Host = {},
  now: number = Date.now(),
): string | null => {
  let header = req.headers.get('cookie')
  if (hostOf(req, env) != apex(env)) return cookieValue(header)
  return cookieValue(header, HOST_COOKIE) ??
    (now < SHARED_UNTIL ? cookieValue(header) : null)
}

// Browsing, page admission and renewal verify the same seal on one request.
// Only the signature is shared. Each door still checks directory standing.
/** What a verified session says, or null for one that is not. */
export type Verified = Awaited<ReturnType<typeof verify>>

let verified = new WeakMap<Request, {
  token: string
  secret: string
  claims: ReturnType<typeof verify>
}>()

export let verifiedSession = async (
  req: Request,
  token: string,
  secret: string,
): Promise<Verified> => {
  let read = verified.get(req)
  if (read?.token != token || read.secret != secret) {
    read = { token, secret, claims: verify(token, secret) }
    verified.set(req, read)
  }
  let claims = await read.claims
  return claims && claims.exp * 1000 > Date.now() ? claims : null
}

/** The claims of a look's sign-in a request comes in on (look.ts), or null
 * for any other cookie or none. */
export let looking = async (
  req: Request,
  env: Keeping,
): Promise<Verified> => {
  let token = env.SESSION_SECRET && sessionCookie(req, env)
  if (!token) return null
  let claims = await verifiedSession(req, token, env.SESSION_SECRET!)
  return claims?.look ? claims : null
}

/** An apex cookie is host-only, secure and rooted, so no space can shadow it. */
export let hostCookie = (token: string, life: number): string =>
  cookie(token, '', life).replace(`${COOKIE}=`, `${HOST_COOKIE}=`)

/** Copy session changes, including sign-out, to the apex's protected cookie. */
export let protectedCookie = async (
  req: Request,
  env: Keeping,
  res: Response,
): Promise<Response> => {
  if (hostOf(req, env) != apex(env) || res.status == 101) return res
  let headers = new Headers(res.headers)
  let changed = false
  for (let set of res.headers.getSetCookie()) {
    if (!set.startsWith(`${COOKIE}=`)) continue
    changed = true
    headers.append(
      'set-cookie',
      set.replace(`${COOKIE}=`, `${HOST_COOKIE}=`)
        .replace(/;\s*Domain=[^;]+/i, ''),
    )
  }
  let token = !changed &&
    !cookieValue(req.headers.get('cookie'), HOST_COOKIE) &&
    sessionCookie(req, env)
  if (token && env.SESSION_SECRET) {
    let claims = await verifiedSession(req, token, env.SESSION_SECRET) ??
      await opened<{ exp: number }>('browser', token, env.SESSION_SECRET)
    let life = Math.floor((claims?.exp ?? 0) - Date.now() / 1000)
    if (life > 0) {
      changed = true
      headers.append('set-cookie', hostCookie(token, life))
    }
  }
  if (!changed) return res
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

// Ninety days of inactivity; activity keeps a session alive without limit.
// The cookie is minted for this long and re-minted past half its life
// (`slid`), so a browser or a CLI that keeps asking never signs out and one
// that goes quiet for ninety days does. The cookie is the browser's; an
// agent's token has the provider's own, shorter life.
export let SESSION: number = 90 * 24 * 60 * 60

/** The browser a cookie names. */
export type Browser = {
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

// This only excludes a possible identity; it grants no standing. A browser
// seal has no person. Signature verification still happens at the ordinary
// session door; malformed/unknown cookies conservatively take that door.
export let possiblePerson = (req: Request): boolean => {
  let header = req.headers.get('cookie')
  if (!header) return false
  let token = cookieValue(header, HOST_COOKIE) ?? cookieValue(header)
  if (!token) return false
  try {
    let part = token.split('.')[0]
    let value = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')))
    return typeof value != 'object' || value == null || 'person' in value
  } catch {
    return true
  }
}

/** Public-only rendering, never a cookie's standing. */
export let anonymousRead = (req: Request): boolean =>
  (req.method == 'GET' || req.method == 'HEAD') &&
  !possiblePerson(req) &&
  !['authorization', 'upgrade', 'x-yak-caller'].some((h) => req.headers.has(h))

export let anonymousPage = (req: Request): boolean =>
  anonymousRead(req) &&
  !/\/(?:api|_web)(?:\/|$)|\/~/.test(new URL(req.url).pathname)
