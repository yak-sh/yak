// The relying party's half of WebAuthn (Web Authentication Level 3): the
// options a browser is handed to make or use a passkey, and the checks on what
// it answers. Pure but for Web Crypto, which hashes and verifies.
//
// A passkey is made with `attestation: 'none'`, so no authenticator's
// certificate is read: the browser hands over the new key as SPKI
// (`getPublicKey()`), and nothing here decodes CBOR. Each ceremony is bound to
// one challenge, which the caller keeps (sealed, for a minute or so) between
// handing out the options and reading the answer.

/** Who asks for passkeys: the domain they are made for (`id`), the name a
 * browser shows, and the origin each ceremony must come from. */
export type Relying = { id: string; name: string; origin: string }

/** A passkey as kept: its credential id, its public key (SPKI, base64url),
 * the COSE algorithm it signs with, and the signature counter it last gave. */
export type Passkey = {
  credential: string
  key: string
  alg: number
  signs: number
  transports?: string[]
}

/** What a browser answers `navigator.credentials.create` with, as JSON
 * (`PublicKeyCredential.toJSON()`). */
export type Created = {
  id: string
  type: string
  response: {
    clientDataJSON: string
    authenticatorData: string
    publicKey?: string
    publicKeyAlgorithm: number
    transports?: string[]
  }
}

/** What a browser answers `navigator.credentials.get` with, as JSON. */
export type Asserted = {
  id: string
  type: string
  response: {
    clientDataJSON: string
    authenticatorData: string
    signature: string
    userHandle?: string | null
  }
}

type Credential = { type: 'public-key'; id: string }

/** What makes a passkey, as JSON (PublicKeyCredentialCreationOptionsJSON). */
export type CreationOptions = {
  rp: { id: string; name: string }
  user: { id: string; name: string; displayName: string }
  challenge: string
  pubKeyCredParams: { type: 'public-key'; alg: number }[]
  authenticatorSelection: {
    residentKey: 'required'
    requireResidentKey: true
    userVerification: 'preferred'
  }
  excludeCredentials: Credential[]
  attestation: 'none'
  timeout: number
}

/** What signs in with a passkey, as JSON
 * (PublicKeyCredentialRequestOptionsJSON). */
export type RequestOptions = {
  challenge: string
  rpId: string
  userVerification: 'preferred'
  timeout: number
}

/** A ceremony's answer that proves nothing, and what was wrong with it. */
export class PasskeyError extends Error {
  override name = 'PasskeyError'
}

// The algorithms asked for, in order of preference, and how Web Crypto names
// each: ES256, Ed25519 and RS256 cover every authenticator in use.
let ALGS: Record<number, {
  key: AlgorithmIdentifier | EcKeyImportParams | RsaHashedImportParams
  sign: AlgorithmIdentifier | EcdsaParams
  der?: true
}> = {
  [-7]: {
    key: { name: 'ECDSA', namedCurve: 'P-256' },
    sign: { name: 'ECDSA', hash: 'SHA-256' },
    der: true,
  },
  [-8]: { key: { name: 'Ed25519' }, sign: { name: 'Ed25519' } },
  [-257]: {
    key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    sign: { name: 'RSASSA-PKCS1-v1_5' },
  },
}

// How long a browser waits on the person, in milliseconds.
let TIMEOUT = 300_000

let utf8: TextEncoder = new TextEncoder()

/** Bytes as base64url, unpadded. */
export let encode = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_')
    .replace(/=+$/, '')

/** base64url, padded or not, as bytes; a PasskeyError for anything else. */
export let decode = (text: string): Uint8Array<ArrayBuffer> => {
  if (typeof text != 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(text)) {
    throw new PasskeyError('not base64url')
  }
  return Uint8Array.from(
    atob(text.replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, '')),
    (c) => c.charCodeAt(0),
  )
}

/** A fresh challenge, base64url. */
export let challenge = (): string =>
  encode(crypto.getRandomValues(new Uint8Array(32)))

/**
 * The options that make a passkey for `user`: discoverable, so it signs in
 * with no address typed, and none on an authenticator already holding one of
 * `held`.
 *
 * ```ts
 * import { creation } from './webauthn.ts'
 * import { assertEquals } from '@std/assert'
 * let rp = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }
 * let made = creation(rp, { id: 'p1', name: 'ada@b.c' }, 'ch', ['k1'])
 * assertEquals(made.user, { id: 'cDE', name: 'ada@b.c', displayName: 'ada@b.c' })
 * assertEquals(made.excludeCredentials, [{ type: 'public-key', id: 'k1' }])
 * assertEquals(made.authenticatorSelection.residentKey, 'required')
 * ```
 */
export let creation = (
  rp: Relying,
  user: { id: string; name: string; displayName?: string },
  challenge: string,
  held: string[] = [],
): CreationOptions => ({
  rp: { id: rp.id, name: rp.name },
  user: {
    id: encode(utf8.encode(user.id)),
    name: user.name,
    displayName: user.displayName || user.name,
  },
  challenge,
  pubKeyCredParams: Object.keys(ALGS).map((alg) => ({
    type: 'public-key',
    alg: Number(alg),
  })),
  authenticatorSelection: {
    residentKey: 'required',
    requireResidentKey: true,
    userVerification: 'preferred',
  },
  excludeCredentials: held.map((id) => ({ type: 'public-key', id })),
  attestation: 'none',
  timeout: TIMEOUT,
})

/** The options that sign in with any passkey made for `rp`: the browser offers
 * whichever it holds, so nobody types an address first. */
export let request = (rp: Relying, challenge: string): RequestOptions => ({
  challenge,
  rpId: rp.id,
  userVerification: 'preferred',
  timeout: TIMEOUT,
})

let refuse = (why: string): never => {
  throw new PasskeyError(why)
}

let sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

let same = (a: Uint8Array, b: Uint8Array) =>
  a.length == b.length && a.every((x, i) => x == b[i])

// The client data every answer carries: the ceremony it was, for the
// challenge handed out, on our origin, and not framed by another.
let client = (
  text: string,
  type: string,
  rp: Relying,
  challenge: string,
) => {
  let bytes = decode(text)
  let said: Record<string, unknown>
  try {
    said = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return refuse('the client data is not JSON')
  }
  if (said.type != type) refuse(`the client data is not a ${type}`)
  if (said.challenge != challenge) refuse('the challenge does not match')
  if (said.origin != rp.origin) refuse(`the origin ${said.origin} is not ours`)
  if (said.crossOrigin === true) refuse('the ceremony was framed')
  return bytes
}

// The authenticator data's fixed head: the relying party it was for, that
// the person was present, and its signature counter.
let authenticator = async (text: string, rp: Relying) => {
  let data = decode(text)
  if (data.length < 37) refuse('the authenticator data is short')
  if (!same(data.subarray(0, 32), await sha256(utf8.encode(rp.id)))) {
    refuse('the passkey is for another site')
  }
  let flags = data[32]
  if (!(flags & 0x01)) refuse('nobody was present')
  let signs = new DataView(data.buffer, data.byteOffset + 33, 4).getUint32(0)
  return { data, flags, signs }
}

let imported = (key: string, alg: number) => {
  let a = ALGS[alg] ?? refuse(`algorithm ${alg} is not one we asked for`)
  return crypto.subtle.importKey('spki', decode(key), a.key, false, ['verify'])
    .catch(() => refuse('the public key does not read'))
}

/**
 * Check a new passkey's answer against the `challenge` handed out for it,
 * and the passkey to keep, or a PasskeyError saying what was wrong.
 */
export let enrolled = async (
  said: Created,
  rp: Relying,
  challenge: string,
): Promise<Passkey> => {
  if (said?.type != 'public-key' || !said.response) refuse('not a passkey')
  let r = said.response
  client(r.clientDataJSON, 'webauthn.create', rp, challenge)
  let { data, flags, signs } = await authenticator(r.authenticatorData, rp)
  if (!(flags & 0x40)) refuse('no credential was made')
  // The attested credential data: an AAGUID, then the id's length and the id.
  let length = (data[53] << 8) | data[54]
  let id = data.subarray(55, 55 + length)
  if (id.length != length || encode(id) != said.id) {
    refuse('the credential id does not match')
  }
  if (!r.publicKey) refuse('the browser did not share the public key')
  await imported(r.publicKey!, r.publicKeyAlgorithm)
  return {
    credential: said.id,
    key: r.publicKey!,
    alg: r.publicKeyAlgorithm,
    signs,
    ...r.transports?.length ? { transports: r.transports } : {},
  }
}

// An ECDSA signature as the authenticator gives it, ASN.1 DER, as the raw
// r || s Web Crypto verifies.
let raw = (der: Uint8Array) => {
  let at = 2
  let part = () => {
    if (der[at] != 0x02) refuse('the signature does not read')
    let length = der[at + 1]
    let n = der.subarray(at + 2, at + 2 + length)
    at += 2 + length
    while (n.length > 32 && n[0] == 0) n = n.subarray(1)
    if (n.length > 32) refuse('the signature does not read')
    let out = new Uint8Array(32)
    out.set(n, 32 - n.length)
    return out
  }
  if (der[0] != 0x30) refuse('the signature does not read')
  let out = new Uint8Array(64)
  out.set(part())
  out.set(part(), 32)
  return out
}

/**
 * Check a sign-in's answer against `kept`, the passkey it names, and the
 * signature counter to keep for it, or a PasskeyError. A counter that did not
 * move past the one kept, where either counts, is a cloned authenticator.
 */
export let asserted = async (
  said: Asserted,
  kept: Passkey,
  rp: Relying,
  challenge: string,
): Promise<number> => {
  if (said?.type != 'public-key' || !said.response) refuse('not a passkey')
  if (said.id != kept.credential) refuse('the passkey is not the one kept')
  let r = said.response
  let bytes = client(r.clientDataJSON, 'webauthn.get', rp, challenge)
  let { data, signs } = await authenticator(r.authenticatorData, rp)
  let signed = new Uint8Array(data.length + 32)
  signed.set(data)
  signed.set(await sha256(bytes), data.length)
  let sig = decode(r.signature)
  let alg = ALGS[kept.alg]
  let good = await crypto.subtle.verify(
    alg.sign,
    await imported(kept.key, kept.alg),
    alg.der ? raw(sig) : sig,
    signed,
  )
  if (!good) refuse('the signature is wrong')
  if ((signs || kept.signs) && signs <= kept.signs) {
    refuse('the signature counter went backwards')
  }
  return signs
}

/** The user handle an answer carries, as the id `creation` was given. */
export let handle = (said: Asserted): string | null =>
  said?.response?.userHandle
    ? new TextDecoder().decode(decode(said.response.userHandle))
    : null
