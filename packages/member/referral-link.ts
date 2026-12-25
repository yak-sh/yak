/** Referral links and the browser cookie that carries them to sign-up.
 * @module
 */
import { cookieValue } from '@yaks/platform/cookie'
import { INVITED } from '@yaks/platform/names'

let EID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
let eidOf = (value?: string | null): string | undefined => {
  let eid = value?.toLowerCase()
  return eid && EID.test(eid) ? eid : undefined
}

/** The app a badge or byline links from. */
export let appIn = (q: URLSearchParams): string | undefined =>
  eidOf(q.get('app'))

let CODE = /^[a-z0-9]{4,12}$/
/** Normalize a referral code carried by an address or cookie. */
export let parsedCode = (code?: string | null): string | undefined => {
  let c = code?.toLowerCase()
  return c && CODE.test(c) ? c : undefined
}

/// inviteAt('/i/K7q2m') -> 'k7q2m'
/// inviteAt('/i/k7q2m/') -> 'k7q2m'
/// inviteAt('/i/') -> undefined
/// inviteAt('/login') -> undefined
/** The code a person's invite link carries in its path, or undefined for any
 * other path. */
export let inviteAt = (path: string): string | undefined =>
  path.startsWith(INVITED)
    ? parsedCode(path.slice(INVITED.length).replace(/\/$/, ''))
    : undefined

/** The cookie the most recent referral link followed is kept in. */
export let REFERRAL = 'yak_ref'

/** The longest a browser keeps a cookie (Chrome's cap), so a visit renews
 * the referral cookie (`RENEW`) and it never lapses while its browser comes
 * back. */
export let KEPT_DAYS = 400

/** How long after it was last written a visit writes the referral cookie
 * again. */
export let RENEW = 86400_000

/** The referral link followed last, recording how it was shared. */
export type Referred =
  | { code: string }
  | { invitation: string }
  | { app: string }
  | { ref: string }
  | { from_app: string }
  | { from_space: string }

/// shareLink('https://yaks.app/docs?lang=en#start', 'k7q2m') -> 'https://yaks.app/docs?lang=en&ref=k7q2m#start'
/** An address shared by the person who holds `code`. */
export let shareLink = (href: string, code: string): string => {
  let url = new URL(href)
  url.searchParams.set('ref', code)
  return url.href
}

// One interpretation for both links and the cookies that retain them.
let refOf = (q: URLSearchParams): Referred | null => {
  let code = parsedCode(q.get('code')), ref = parsedCode(q.get('ref'))
  let invitation = eidOf(q.get('invitation')), app = appIn(q)
  let fromApp = eidOf(q.get('from_app')), fromSpace = eidOf(q.get('from_space'))
  return code
    ? { code }
    : invitation
    ? { invitation }
    : ref
    ? { ref }
    : app
    ? { app }
    : fromApp
    ? { from_app: fromApp }
    : fromSpace
    ? { from_space: fromSpace }
    : null
}

/// referredBy(new URL('https://yaks.app/i/K7q2m')) -> { code: 'k7q2m' }
/// referredBy(new URL('https://yaks.app/?ref=K7q2m')) -> { ref: 'k7q2m' }
/// referredBy(new URL('https://yaks.app/?utm_source=meta')) -> null
/** The source an address refers from. Only an invite path carries an invite. */
export let referredBy = (url: URL): Referred | null => {
  let code = inviteAt(url.pathname)
  if (code) return { code }
  let q = new URLSearchParams(url.searchParams)
  q.delete('code')
  q.delete('invitation')
  return refOf(q)
}

let refHeld = (req: Request) => {
  let value = cookieValue(req.headers.get('cookie'), REFERRAL)
  if (!value) return null
  let q = new URLSearchParams(value), at = Number(q.get('at'))
  let ref = refOf(q)
  return ref && { ref, at: Number.isFinite(at) ? at : 0 }
}

/// remembered({ code: 'k7q2m' }, 5) -> 'yak_ref=code=k7q2m&at=5; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax'
/** The `set-cookie` that keeps `ref` on the browser as the referral link it
 * followed last. */
export let remembered = (ref: Referred, now: number = Date.now()): string =>
  `${REFERRAL}=${new URLSearchParams({ ...ref, at: String(now) })}; ` +
  `Max-Age=${KEPT_DAYS * 86400}; Path=/; Secure; HttpOnly; SameSite=Lax`

/** The referral carried by the request, falling back to its earlier arrival. */
export let referred = (req: Request): Referred | null =>
  referredBy(new URL(req.url)) ?? refHeld(req)?.ref ?? null

/** The cookie a page opened should write, either for a new referral or to
 * renew an earlier one. A page can already have set its own (a seat offer). */
export let refKept = (
  req: Request,
  res: Response,
  now: number = Date.now(),
): string | null => {
  if (res.headers.getSetCookie().some((c) => c.startsWith(`${REFERRAL}=`))) {
    return null
  }
  let link = referredBy(new URL(req.url)), kept = refHeld(req)
  let same = link && kept &&
    JSON.stringify(link) == JSON.stringify(kept.ref)
  if (link && !same) return remembered(link, now)
  return kept && now - kept.at >= RENEW ? remembered(kept.ref, now) : null
}
