/** A browser's WebSocket to yaks.app can set no header, so its bearer token
 * rides in the subprotocol list beside the plain `yaks` the host answers
 * with: base64url without padding, because a subprotocol is an HTTP token and
 * `=` is not one. The Operator panel's socket bears its ticket this way.
 * @module */

import { fromBase64url, toBase64url } from '@yaks/fp'

/** The subprotocol the socket speaks, and the one the host's 101 names. */
export let PROTOCOL = 'yaks'

let BEARER = 'bearer.'

/// protocols('abc') -> ['yaks', 'bearer.YWJj']
/** The subprotocols a browser opens its socket with, for a bearer token. */
export let protocols = (token: string): string[] => [
  PROTOCOL,
  BEARER + toBase64url(new TextEncoder().encode(token)),
]

/// bearerOf('yaks, bearer.YWJj') -> 'abc'
/// bearerOf('yaks') -> null
/// bearerOf(null) -> null
/** The bearer token a socket's `sec-websocket-protocol` header carries, or
 * null when it carries none. */
export let bearerOf = (header: string | null): string | null => {
  let named = header?.split(',').map((p) => p.trim())
    .find((p) => p.startsWith(BEARER))
  if (!named) return null
  try {
    return new TextDecoder('utf-8', { fatal: true })
      .decode(fromBase64url(named.slice(BEARER.length))) || null
  } catch {
    return null
  }
}
