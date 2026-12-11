// An authenticator in software, for tests: it makes a passkey from creation
// options and signs in with it from request options, answering as a browser
// would (`toJSON()`), with Web Crypto keys.
import type { Asserted, Created } from './webauthn.ts'
import { encode } from './webauthn.ts'

/** The options either ceremony is answered from: its challenge, and the
 * relying party's domain. */
export type Options = { challenge: string; rp?: { id: string }; rpId?: string }

let utf8 = new TextEncoder()

let sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

let joined = (...parts: Uint8Array[]) => {
  let out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0)
  return out
}

// An ECDSA signature as an authenticator gives it, ASN.1 DER, from r || s.
let der = (raw: Uint8Array) => {
  let int = (n: Uint8Array) => {
    let i = 0
    while (i < n.length - 1 && n[i] == 0) i++
    let v = n.subarray(i)
    if (v[0] & 0x80) v = joined(new Uint8Array([0]), v)
    return joined(new Uint8Array([0x02, v.length]), v)
  }
  let body = joined(int(raw.subarray(0, 32)), int(raw.subarray(32)))
  return joined(new Uint8Array([0x30, body.length]), body)
}

let ALGS = {
  [-7]: {
    gen: { name: 'ECDSA', namedCurve: 'P-256' },
    sign: { name: 'ECDSA', hash: 'SHA-256' },
  },
  [-8]: { gen: { name: 'Ed25519' }, sign: { name: 'Ed25519' } },
} as const

/** What an authenticator is told to answer differently, to test refusals. */
export type Twist = {
  origin?: string
  type?: string
  challenge?: string
  rpId?: string
  signs?: number
  present?: false
}

/** A software authenticator: the credential id of the passkey it holds, the
 * user it was made for, and its answers to each ceremony's options. */
export type Authenticator = {
  id: string
  user: string
  create(o: Options, t?: Twist): Promise<Created>
  get(o: Options, t?: Twist): Promise<Asserted>
}

/**
 * A software authenticator holding one passkey for `user`, made with `alg`:
 * `create` answers creation options, and `get` answers request options.
 *
 * ```ts
 * import { authenticator } from './testing.ts'
 * import { creation, enrolled } from './webauthn.ts'
 * import { assertEquals } from '@std/assert'
 * let rp = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }
 * let device = await authenticator('https://yaks.app', 'p1')
 * let kept = await enrolled(
 *   await device.create(creation(rp, { id: 'p1', name: 'a@b.c' }, 'ch')),
 *   rp,
 *   'ch',
 * )
 * assertEquals(kept.credential, device.id)
 * ```
 */
export let authenticator = async (
  origin: string,
  user: string,
  alg: -7 | -8 = -7,
): Promise<Authenticator> => {
  let a = ALGS[alg]
  let keys = await crypto.subtle.generateKey(a.gen, true, [
    'sign',
    'verify',
  ]) as CryptoKeyPair
  let raw = crypto.getRandomValues(new Uint8Array(16))
  let id = encode(raw)
  let signs = 0
  let client = (o: Options, type: string, t: Twist) =>
    utf8.encode(JSON.stringify({
      type: t.type ?? type,
      challenge: t.challenge ?? o.challenge,
      origin: t.origin ?? origin,
    }))
  let head = async (o: Options, flags: number, t: Twist, count: number) => {
    let n = new Uint8Array(4)
    new DataView(n.buffer).setUint32(0, count)
    return joined(
      await sha256(utf8.encode(t.rpId ?? o.rpId ?? o.rp!.id)),
      new Uint8Array([t.present === false ? flags & ~1 : flags]),
      n,
    )
  }
  return {
    id,
    user,
    async create(o: Options, t: Twist = {}): Promise<Created> {
      let length = new Uint8Array([raw.length >> 8, raw.length & 0xff])
      let data = joined(
        await head(o, 0x45, t, 0),
        new Uint8Array(16),
        length,
        raw,
      )
      return {
        id,
        type: 'public-key',
        response: {
          clientDataJSON: encode(client(o, 'webauthn.create', t)),
          authenticatorData: encode(data),
          publicKey: encode(
            new Uint8Array(
              await crypto.subtle.exportKey('spki', keys.publicKey),
            ),
          ),
          publicKeyAlgorithm: alg,
          transports: ['internal'],
        },
      }
    },
    async get(o: Options, t: Twist = {}): Promise<Asserted> {
      signs = t.signs ?? signs
      let data = await head(o, 0x05, t, signs)
      let said = client(o, 'webauthn.get', t)
      let sig = new Uint8Array(
        await crypto.subtle.sign(
          a.sign,
          keys.privateKey,
          joined(data, await sha256(said)),
        ),
      )
      return {
        id,
        type: 'public-key',
        response: {
          clientDataJSON: encode(said),
          authenticatorData: encode(data),
          signature: encode(alg == -7 ? der(sig) : sig),
          userHandle: encode(utf8.encode(user)),
        },
      }
    },
  }
}
