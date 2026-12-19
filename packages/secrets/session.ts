// A session carried in a cookie, exported as `@yaks/secrets/session`: the
// value a server hands a browser once it knows who is asking, read back on
// later requests with no store and no round trip. The cookie holds a token
// signed for the session's label (./signed.ts) carrying the value and when it
// expires; a token that is forged, signed under another secret or label, or
// past its expiry reads as no session.

import { opened, signed } from './signed.ts'

/** Where a session lives and how long it lasts. */
export type Session = {
  /** the cookie's name */
  cookie: string
  /** the label its tokens are signed for; the cookie's name unless given */
  label?: string
  /** how long one lasts, in seconds */
  maxAge: number
  /** the path the cookie rides on; `/` unless given */
  path?: string
}

/** A session's three acts. */
export type Sessions<T> = {
  /** the `set-cookie` header that starts a session holding `value` */
  issue(value: T, secret: string, now?: number): Promise<string>
  /** the value the request's session holds, or null when it has none, or one
   * that is forged or expired */
  read(request: Request, secret: string, now?: number): Promise<T | null>
  /** the `set-cookie` header that ends the session */
  ended: string
}

let held = (header: string | null, name: string) => {
  for (let part of (header ?? '').split(';')) {
    let at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() == name) {
      return part.slice(at + 1).trim()
    }
  }
  return null
}

let keyed = (secret: string) => {
  if (!secret) throw new Error('A session needs a secret')
  return secret
}

/**
 * A session in the cookie `s.cookie`, secure, HTTP-only and same-site.
 *
 * ```ts
 * import { session } from '@yaks/secrets/session'
 * import { equal } from '@yaks/testing'
 *
 * let party = session<string>({ cookie: 'party', maxAge: 3600 })
 * let header = await party.issue('family', 'secret', 0)
 * let asked = new Request('https://a.test', { headers: { cookie: header } })
 * equal(await party.read(asked, 'secret', 1000), 'family')
 * equal(await party.read(asked, 'secret', 3600_000), null)
 * equal(await party.read(asked, 'other', 1000), null)
 * ```
 */
export let session = <T>(s: Session): Sessions<T> => {
  let label = s.label ?? s.cookie
  let attributes = (age: number) =>
    `; Path=${s.path ?? '/'}; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`
  return {
    issue: async (value, secret, now = Date.now()) =>
      `${s.cookie}=${await signed(
        label,
        { value, expires: now + s.maxAge * 1000 },
        keyed(secret),
      )}${attributes(s.maxAge)}`,
    read: async (request, secret, now = Date.now()) => {
      let token = held(request.headers.get('cookie'), s.cookie)
      if (!token) return null
      let claims = await opened<{ value?: T; expires?: unknown }>(
        label,
        token,
        keyed(secret),
      )
      return claims && typeof claims.expires == 'number' &&
          claims.expires > now
        ? claims.value ?? null
        : null
    },
    ended: `${s.cookie}=${attributes(0)}`,
  }
}
