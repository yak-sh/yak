import { equal, ok, test } from '@yaks/testing'
import { fromBase64url, toBase64 } from '@yaks/fp'
import { seeds } from './integrations.ts'
import { signedHeaders } from './signs.ts'

let pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
) as CryptoKeyPair
let body = toBase64(
  new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
)
let signs = seeds().find((i) => i.name == 'app-store-connect')!.signs!
let values = {
  key_id: ' K1 ',
  issuer_id: 'issuer',
  team_id: 'TEAM',
  // As a one-line box keeps a pasted .p8.
  private_key: `-----BEGIN PRIVATE KEY----- ${body} -----END PRIVATE KEY-----`,
}

test('a signed request carries a short-lived token of its key, never the key', async () => {
  let made = (await signedHeaders(signs, values, 1_000_000))!
  equal(Object.keys(made), ['authorization'])
  ok(!made.authorization.includes(body))
  let [head, claims, sig] = made.authorization.replace('Bearer ', '').split('.')
  let read = (part: string) =>
    JSON.parse(new TextDecoder().decode(fromBase64url(part)))
  equal(read(head), { alg: 'ES256', kid: 'K1', typ: 'JWT' })
  equal(read(claims), {
    iss: 'issuer',
    aud: 'appstoreconnect-v1',
    iat: 1000,
    exp: 1300,
  })
  ok(
    await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.publicKey,
      fromBase64url(sig),
      new TextEncoder().encode(`${head}.${claims}`),
    ),
  )
})

test('nothing is signed while a field is missing', async () => {
  equal(await signedHeaders(signs, { ...values, issuer_id: '' }), undefined)
  equal(await signedHeaders(signs), undefined)
})
