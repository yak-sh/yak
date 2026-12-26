import { fromBase64, toBase64url } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import { asking, type Heard, reached, READ } from '@yaks/model/asking'

export const TOKEN_HOST = 'oauth2.googleapis.com'
const AUDIENCE = `https://${TOKEN_HOST}/token`
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const SIGNING = 'RSASSA-PKCS1-v1_5'
const ASSERTION = 'urn:ietf:params:oauth:grant-type:jwt-bearer'

type Account = {
  project_id: string
  client_email: string
  private_key: string
  private_key_id?: string
}

type Token = { project: string; bearer: string; expires: number }

let unavailable = () =>
  new ModelError(
    'no_credential',
    'Vertex AI needs a scoped service account key',
  )

let accountOf = (secret: string): Account => {
  try {
    let account = JSON.parse(secret)
    if (
      account.type == 'service_account' &&
      typeof account.project_id == 'string' &&
      /^[a-z0-9-]+$/.test(account.project_id) &&
      typeof account.client_email == 'string' && account.client_email &&
      typeof account.private_key == 'string' && account.private_key
    ) return account
  } catch {
    // Parser errors can include pieces of the secret.
  }
  throw unavailable()
}

let segment = (value: object) =>
  toBase64url(new TextEncoder().encode(JSON.stringify(value)))

let assertion = async (account: Account, now: number) => {
  try {
    let key = await crypto.subtle.importKey(
      'pkcs8',
      fromBase64(account.private_key
        .replace(
          /-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,
          '',
        )),
      { name: SIGNING, hash: 'SHA-256' },
      false,
      ['sign'],
    )
    let issued = Math.floor(now / 1000)
    let header = segment({
      alg: 'RS256',
      typ: 'JWT',
      kid: account.private_key_id,
    })
    let claims = segment({
      iss: account.client_email,
      scope: SCOPE,
      aud: AUDIENCE,
      iat: issued,
      exp: issued + 3600,
    })
    let unsigned = `${header}.${claims}`
    let signed = await crypto.subtle.sign(
      SIGNING,
      key,
      new TextEncoder().encode(unsigned),
    )
    return `${unsigned}.${toBase64url(new Uint8Array(signed))}`
  } catch {
    throw unavailable()
  }
}

let exchange = async (
  fetch: typeof globalThis.fetch,
  raw: string,
  now: number,
  heard?: Heard,
): Promise<Token> => {
  let account = accountOf(raw)
  let jwt = await assertion(account, now)
  // An assertion may be exchanged again: each exchange only makes a token.
  let answer = await asking({
    service: 'google oauth',
    name: 'token',
    ...READ,
    attemptTimeout: 30_000,
  }, async (signal) => {
    let res = await reached(fetch, AUDIENCE, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: ASSERTION, assertion: jwt }),
      // Workers supports manual redirect responses, which are refused below.
      redirect: 'manual',
      signal,
    }, 'Google OAuth token exchange failed')
    if (!res.ok) {
      await res.body?.cancel()
      if (res.status == 429 || res.status >= 500) {
        throw new ModelError(
          'http_' + res.status,
          'Google OAuth token exchange failed',
          { after: 0 },
        )
      }
      throw unavailable()
    }
    return await res.json().catch(() => undefined) as
      | { access_token?: unknown; expires_in?: unknown }
      | undefined
  }, heard)
  if (
    typeof answer?.access_token != 'string' || !answer.access_token ||
    typeof answer.expires_in != 'number' ||
    !Number.isSafeInteger(answer.expires_in) || answer.expires_in <= 0
  ) throw new ModelError('transport', 'Google OAuth returned an invalid token')
  return {
    project: account.project_id,
    bearer: answer.access_token,
    expires: now + answer.expires_in * 1000,
  }
}

/** Exchange a service account assertion and reuse its short-lived token until
 * a minute before it ends. Reading the option on each call picks up vault
 * rotations. It holds the token, never the promise of one: callers may be
 * different requests of a Worker, which can't wait on each other's work, so
 * two that ask before the first token lands exchange once each. */
export let authorizing = (
  fetch: typeof globalThis.fetch,
  key: () => string | undefined,
  now: () => number,
  heard?: Heard,
): () => Promise<Token> => {
  let held: { digest: string; token: Token } | undefined
  return async () => {
    let raw = key()
    if (!raw) {
      held = undefined
      return Promise.reject(unavailable())
    }
    let hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(raw),
    )
    let digest = toBase64url(new Uint8Array(hash))
    let at = now()
    if (held?.digest == digest && held.token.expires - 60_000 > at) {
      return held.token
    }
    let token = await exchange(fetch, raw, at, heard)
    held = { digest, token }
    return token
  }
}
