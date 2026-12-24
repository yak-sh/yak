// The platform session token (D-32318 §Auth): what the kernel worker trusts
// about who is asking, minted once at sign-in and verified on every request
// before session.ts checks its revocable directory row. A token is
// `<claims>.<mac>`: the
// claims are base64url JSON `{person, space, exp}` — the person's eid, the
// space the sign-in happened at (null for the platform-wide door), and a unix
// second the token dies at — and the mac is HMAC-SHA256 over the claims text
// under the session's own key. An edited or forged token fails the mac, an old
// one fails `exp`. WebCrypto authenticates a seal when signing or verifying;
// opens can reuse that result for the exact seal and key. The role a person
// holds is membership, read from the directory, never a claim: a token
// cannot promote.
//
// The seal under it is @yaks/platform/seal, which signs every other value the
// kernel has to be sure it wrote. Nothing here reads a cookie or an env: the
// kernel's session.ts reads the cookie, the login page (T-32327) mints one with
// `sign` and sets it with `cookie`.
import { COOKIE } from '@yaks/platform/cookie'
import { open, seal } from '@yaks/platform/seal'

export type Claims = {
  person: string
  space: string | null
  exp: number
  /** The browser this session was signed in from, when it names one. */
  via?: string
  /** The directory row that can end this session. Absent on old cookies. */
  session?: string
  /** A sign-in lent to one render (preview.ts): it ends when it was signed
   * to, never slides into a session, and is never kept as a browser. */
  render?: true
  /** A look (workers/yak/look.ts): a render's sign-in the platform admin, this
   * person, asked for, to read the person's own pages and never write. */
  look?: string
}

export let sign = (claims: Claims, secret: string): Promise<string> =>
  seal('session', claims, secret)

// The claims a session token carries, or null for anything but a well-formed
// session token under this secret that has not expired. `legacy` says it was
// sealed before 2c05d0f6, so the answer carries it re-minted (session.ts
// `slid`). `now` is milliseconds, the clock a test hands in.
export let verify = async (
  token: string,
  secret: string,
  now: number = Date.now(),
): Promise<(Claims & { legacy?: true }) | null> => {
  let o = await open('session', token, secret)
  let c = o?.value as Record<string, unknown> | undefined
  if (!o || !c) return null
  if (typeof c.person != 'string' || typeof c.exp != 'number') return null
  if (c.exp * 1000 <= now) return null
  return {
    person: c.person,
    space: (c.space as string | null) ?? null,
    exp: c.exp,
    ...(typeof c.via == 'string' && c.via ? { via: c.via } : {}),
    ...(typeof c.session == 'string' && c.session
      ? { session: c.session }
      : {}),
    ...(c.render === true ? { render: true as const } : {}),
    ...(c.render === true && typeof c.look == 'string' && c.look
      ? { look: c.look }
      : {}),
    ...(o.legacy ? { legacy: true as const } : {}),
  }
}

// The Set-Cookie value that carries a token: platform-wide by domain, never
// readable by a page's script, sent on top-level navigations from elsewhere
// (Lax) so a link into an app arrives signed in.
//
// An EMPTY domain omits the Domain attribute entirely, which is host-only —
// the cookie sticks to the exact hostname that set it and travels to no other.
// A literal `Domain=` is malformed and a browser's handling of it is its own
// to decide, so the two real cases are named outright: a shared apex, or this
// one host. Custom-domain sign-in (identity.ts `handoff`) needs the host-only
// form, since a `yaks.app` cookie never rides to a customer's own hostname.
export let cookie = (
  token: string,
  domain: string,
  maxAge: number,
): string =>
  `${COOKIE}=${token}; ${domain ? `Domain=${domain}; ` : ''}` +
  `Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`
