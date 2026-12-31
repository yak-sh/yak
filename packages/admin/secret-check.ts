/**
 * Whether a Worker's secrets are set, which Stripe mode each is in, and
 * whether two of them hold the same value, here or on a peer deployment,
 * answered without a value or a digest of one leaving the Worker.
 *
 * - The mode comes from the value's prefix (`sk_live_`, `rk_test_`, `whsec_`
 *   and so on), and only the prefix's meaning is answered.
 * - Two names here are compared by signing a fresh random nonce under one
 *   value as an HMAC key and verifying it under the other.
 * - The same name on a peer (staging beside production) is compared the same
 *   way: this Worker sends the peer a fresh nonce and, for each name, the HMAC
 *   of the nonce under its value; the peer verifies each under its own value
 *   and answers only which names match. A mac under a nonce used once is
 *   worth nothing afterwards, and the peer's door answers only yes or no.
 *
 * The owner's door ({@link checkAnswer}) is audited as `admin_action`
 * `secret_check` before it answers; the peer's door ({@link peerAnswer}) is
 * public, rate-limited, and compares only the names its host lists.
 *
 * @module
 */
import { fromBase64url, toBase64url } from '@yaks/fp'
import { type Limiter, source, within } from '@yaks/workerd/rate'
import { caught, failing } from '@yaks/workerd/defects'
import { recorded, type Write } from './action.ts'

/** Where the owner asks, on the platform's apex. */
export let SECRET_CHECK = '/api/secret-check'
/** Where a peer deployment asks whether its values match this one's. */
export let SECRET_PEER = '/api/secret-check/peer'

type Env = Record<string, unknown>

/** What a value's prefix says it is. */
export type Kind = { kind: string; mode?: 'live' | 'test' }

export type Secret = { name: string; present: boolean } & Partial<Kind>

export type Peer =
  | { at: string; same: string[]; distinct: string[]; absent: string[] }
  | { at: string; unreachable: string }

export type Report = {
  secrets: Secret[]
  same: [string, string][]
  peer?: Peer
}

let PREFIXES: [string, string, Kind['mode']][] = [
  ['sk_live_', 'Stripe secret key', 'live'],
  ['sk_test_', 'Stripe secret key', 'test'],
  ['rk_live_', 'Stripe restricted key', 'live'],
  ['rk_test_', 'Stripe restricted key', 'test'],
  ['pk_live_', 'Stripe publishable key', 'live'],
  ['pk_test_', 'Stripe publishable key', 'test'],
  // Stripe and Svix (Resend's webhooks) both use this prefix.
  ['whsec_', 'webhook secret', undefined],
]

/** What a value is, by its prefix alone. A webhook secret's prefix carries
 * no mode, nor whose it is. */
export let kindOf = (value: string): Kind => {
  let hit = PREFIXES.find(([prefix]) => value.startsWith(prefix))
  if (!hit) return { kind: 'other' }
  return { kind: hit[1], ...hit[2] ? { mode: hit[2] } : {} }
}

let enc = new TextEncoder()
let keyOf = (value: string) =>
  crypto.subtle.importKey(
    'raw',
    enc.encode(value),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
let message = (nonce: string, name: string) =>
  enc.encode(`yaks secret check\n${nonce}\n${name}`)
let nonceOf = () => toBase64url(crypto.getRandomValues(new Uint8Array(32)))

let macOf = async (value: string, nonce: string, name: string) =>
  toBase64url(
    new Uint8Array(
      await crypto.subtle.sign(
        'HMAC',
        await keyOf(value),
        message(nonce, name),
      ),
    ),
  )

// WebCrypto's verify compares in constant time.
let matches = async (
  value: string,
  nonce: string,
  name: string,
  mac: string,
) => {
  try {
    return await crypto.subtle.verify(
      'HMAC',
      await keyOf(value),
      fromBase64url(mac),
      message(nonce, name),
    )
  } catch {
    return false
  }
}

let valueOf = (env: Env, name: string) => {
  let v = env[name]
  return typeof v == 'string' && v ? v : undefined
}

/** How a Worker reaches its peer. */
export type PeerAt = { at: string; fetch: typeof fetch }

let compared = async (
  env: Env,
  names: string[],
  peer: PeerAt,
): Promise<Peer> => {
  let nonce = nonceOf()
  let macs = Object.fromEntries(
    await Promise.all(
      names.map(async (n) => [n, await macOf(valueOf(env, n)!, nonce, n)]),
    ),
  )
  try {
    let r = await peer.fetch(`https://${peer.at}${SECRET_PEER}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nonce, macs }),
    })
    if (!r.ok) {
      await r.body?.cancel()
      return { at: peer.at, unreachable: `${SECRET_PEER} said ${r.status}` }
    }
    let said = await r.json() as { present?: string[]; same?: string[] }
    let same = said.same ?? [], present = said.present ?? []
    return {
      at: peer.at,
      same: names.filter((n) => same.includes(n)),
      distinct: names.filter((n) => present.includes(n) && !same.includes(n)),
      absent: names.filter((n) => !present.includes(n)),
    }
  } catch (e) {
    caught(e, { request: 'secret check peer', peer: peer.at })
    return { at: peer.at, unreachable: (e as Error).message }
  }
}

/** Each name's presence and kind, the pairs of names holding one value, and
 * the same names against a peer's where one is given. */
export let checked = async (
  env: Env,
  names: string[],
  peer?: PeerAt,
): Promise<Report> => {
  let secrets = names.map((name): Secret => {
    let v = valueOf(env, name)
    return v ? { name, present: true, ...kindOf(v) } : { name, present: false }
  })
  let present = names.filter((n) => valueOf(env, n))
  let nonce = nonceOf()
  let same: [string, string][] = []
  for (let [i, a] of present.entries()) {
    let mac = await macOf(valueOf(env, a)!, nonce, 'pair')
    for (let b of present.slice(i + 1)) {
      if (await matches(valueOf(env, b)!, nonce, 'pair', mac)) same.push([a, b])
    }
  }
  return {
    secrets,
    same,
    ...peer ? { peer: await compared(env, present, peer) } : {},
  }
}

let refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** The peer's side: which of `names` it holds, and which the asker's macs
 * match. */
export let peerAnswer = async (
  req: Request,
  env: Env,
  names: readonly string[],
  limiter?: Limiter,
): Promise<Response> => {
  if (req.method != 'POST') {
    return refused(405, 'method_not_allowed', 'post a nonce and macs')
  }
  if (!await within(limiter, source(req), failing('secret check rate'))) {
    return refused(429, 'rate_limited', 'too many secret checks; wait a minute')
  }
  let asked = await req.json().catch(() => null) as
    | { nonce?: unknown; macs?: Record<string, unknown> }
    | null
  if (
    typeof asked?.nonce != 'string' || asked.nonce.length < 32 ||
    !asked.macs || typeof asked.macs != 'object'
  ) {
    return refused(
      400,
      'bad_check',
      'send a nonce of 32 bytes or more and macs',
    )
  }
  let present = names.filter((n) => valueOf(env, n))
  let same: string[] = []
  for (let n of present) {
    let mac = asked.macs[n]
    if (
      typeof mac == 'string' &&
      await matches(valueOf(env, n)!, asked.nonce, n, mac)
    ) same.push(n)
  }
  return Response.json({ present, same })
}

/** What the owner's door is lent. */
export type CheckHost = {
  who: (
    req: Request,
  ) => Promise<{ person: string | null; role: string | null; via?: string }>
  write: Write
  /** the names checked when the request names none */
  names: readonly string[]
  /** the peer apexes a request may compare against */
  peers: readonly string[]
  fetch?: typeof fetch
}

/** The owner's door: `?names=A,B` (the host's list by default) and
 * `?peer=<apex>`, answered as a {@link Report} once the read is recorded. */
export let checkAnswer = async (
  req: Request,
  env: Env,
  host: CheckHost,
): Promise<Response> => {
  if (req.method != 'GET') {
    return refused(405, 'method_not_allowed', 'get the secret check')
  }
  let who = await host.who(req)
  if (who.role != 'owner' || !who.person) {
    return refused(403, 'not_owner', 'the secret check is the platform owner’s')
  }
  let q = new URL(req.url).searchParams
  let names = (q.get('names') ?? '').split(',').filter(Boolean)
  if (!names.length) names = [...host.names]
  let odd = names.find((n) => !/^[A-Z][A-Z0-9_]*$/.test(n))
  if (odd) return refused(400, 'bad_name', `not a secret's name: ${odd}`)
  let at = q.get('peer')
  if (at && !host.peers.includes(at)) {
    return refused(
      400,
      'bad_peer',
      `compare with one of ${host.peers.join(', ')}`,
    )
  }
  let audited = await recorded(
    host.write,
    { person: who.person, via: who.via },
    { operation: 'secret_check', target: names.join(',') },
  )
  if (!audited) {
    return refused(503, 'unaudited', 'the check could not be recorded')
  }
  return Response.json(
    await checked(
      env,
      names,
      // Called unbound: the runtime's fetch refuses any other `this`.
      at ? { at, fetch: (...a) => (host.fetch ?? fetch)(...a) } : undefined,
    ),
  )
}

/** A report as lines for a person. */
export let secretLines = (r: Report): string[] => {
  let peer = r.peer
  return [
    ...r.secrets.map((s) =>
      `${s.name}: ${
        !s.present
          ? 'not set'
          : s.kind == 'other'
          ? 'set'
          : [s.kind, s.mode].filter(Boolean).join(', ')
      }`
    ),
    ...r.same.length
      ? r.same.map(([a, b]) => `${a} and ${b} hold the same value`)
      : ['No two of these hold the same value'],
    ...!peer
      ? []
      : 'unreachable' in peer
      ? [`Not compared with ${peer.at}: ${peer.unreachable}`]
      : [
        `The same value on ${peer.at}: ${peer.same.join(', ') || 'none'}`,
        `A different value on ${peer.at}: ${
          peer.distinct.join(', ') || 'none'
        }`,
        ...peer.absent.length
          ? [`Not set on ${peer.at}: ${peer.absent.join(', ')}`]
          : [],
      ],
  ]
}
