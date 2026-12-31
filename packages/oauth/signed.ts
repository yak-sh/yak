// A client secret the client signs itself: a short-lived ES256 JWT naming the
// client, signed with a private key the provider holds the public half of.
// Apple's token endpoint takes nothing else as a client secret; any provider
// that does the same names the audience its JWT is for (client.ts
// `Provider.audience`) and its client keeps a key instead of a secret.

import { fromBase64, toBase64url } from '@yaks/fp'

/** A client's signing key: the provider's id for it, the issuer its JWTs
 * name (Apple's team id), and the PKCS #8 private key, PEM or bare base64. */
export type Key = { id: string; issuer: string; pem: string }

// A signed secret lives this long, and is minted again for each exchange.
let LIFE = 300

let part = (o: object) =>
  toBase64url(new TextEncoder().encode(JSON.stringify(o)))

/**
 * The client secret `client` signs with `key` for `audience`: an ES256 JWT
 * whose subject is the client id, standing for five minutes from `now`.
 *
 * ```ts
 * import { signedSecret } from './signed.ts'
 * import { claims } from './identity.ts'
 * import { toBase64 } from '@yaks/fp'
 * import { assertEquals } from '@std/assert'
 * let pair = await crypto.subtle.generateKey(
 *   { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
 * ) as CryptoKeyPair
 * let pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
 * let jwt = await signedSecret('app.services', {
 *   id: 'K1', issuer: 'TEAM', pem: toBase64(pkcs8),
 * }, 'https://id.test', 1000)
 * assertEquals(claims(jwt), {
 *   iss: 'TEAM', sub: 'app.services', aud: 'https://id.test', iat: 1, exp: 301,
 * })
 * ```
 */
export let signedSecret = (
  client: string,
  key: Key,
  audience: string,
  now: number = Date.now(),
): Promise<string> => signedToken(key, { sub: client, aud: audience }, now)

/** An ES256 JWT of `claims`, issued and signed by `key`, standing for five
 * minutes from `now`: what an API that takes a signed token in place of a key
 * is sent (App Store Connect's). */
export let signedToken = async (
  key: Key,
  claims: Record<string, unknown>,
  now: number = Date.now(),
): Promise<string> => {
  let iat = Math.floor(now / 1000)
  let body = `${part({ alg: 'ES256', kid: key.id, typ: 'JWT' })}.${
    part({ iss: key.issuer, ...claims, iat, exp: iat + LIFE })
  }`
  let der = fromBase64(key.pem.replace(/-----[^-]+-----|\s/g, ''))
  let signer = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  // WebCrypto's ECDSA signature is r and s side by side, which is JWS's.
  let sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signer,
    new TextEncoder().encode(body),
  )
  return `${body}.${toBase64url(new Uint8Array(sig))}`
}
