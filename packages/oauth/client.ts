// The authorization-code client for a provider described as data (RFC 6749
// §4.1, with PKCE from RFC 7636): the link a person follows, the exchange of
// the code that comes back, and the refresh that keeps the grant alive.
//
// It keeps nothing of its own. The attempt in flight goes back to the caller,
// who holds it across the redirect however its host can (a sealed cookie, a
// short-lived record), because the request that begins and the request that
// completes may not share a process. The tokens go to the AuthorizationStore
// it is given — @yaks/secrets `records()` keeps them in a vault — and a
// refresh happens inside that store's update, so two callers refreshing one
// grant at once never both spend the refresh token. Web APIs only, so the same
// client runs under Deno and in a Worker.

import { type Attempt, attempt, type AuthorizationStore, pkce } from './mod.ts'
import { type Key, signedSecret } from './signed.ts'
import type { Observe } from '@yaks/outside'
import { sentOnce } from '@yaks/outside/http'

/** An OAuth provider as data: where a person authorizes, where codes and
 * refresh tokens are exchanged, and the client registered with it. */
export type Provider = {
  authorize: string
  token: string
  /** An API that trades the OAuth bearer for a short-lived API credential. */
  apiToken?: ApiToken
  scopes?: string[]
  /** Delimiter used by this provider for requested and granted scopes. */
  scopeSeparator?: ' ' | ','
  /** A confidential client whose provider requires PKCE to be omitted. */
  pkce?: boolean
  /** Extra authorize parameters the provider wants, such as Google's
   * `access_type: 'offline'` for a refresh token. They never replace the
   * flow's own (state, challenge, redirect). */
  params?: Record<string, string>
  /** The client registered with it; one that answers a key has none. A
   * client that signs its own secret keeps its `key` instead (./signed.ts). */
  client?: { id: string; secret?: string; key?: Key }
  /** The audience a client's signed secret names, for a provider that takes
   * only a signed one (Apple's `https://appleid.apple.com`). */
  audience?: string
  /** How a confidential client authenticates at the token endpoint: HTTP
   * Basic, which every server must accept (RFC 6749 §2.3.1), or in the form
   * body. A client with no secret sends its id in the body either way. */
  auth?: 'basic' | 'post'
  /** A provider may require JSON for refresh while codes exchange as form. */
  refreshEncoding?: 'form' | 'json'
  /** What the exchange answers: tokens, or an API key, as OpenRouter's PKCE
   * does. A key is kept as an access token that never expires. Its flow has
   * no `state` parameter, so the attempt's state rides the `callback_url`,
   * and the return names its attempt as every other flow's does. */
  answers?: 'tokens' | 'key'
  /** The resource the grant is for (RFC 8707), as an MCP server asks: sent
   * with the link and with every exchange. */
  resource?: string
  /** The issuer every return must name (RFC 9207), for a server that says it
   * names one: a return from any other server is refused. */
  issuer?: string
  /** The field of the token endpoint's answer that names the account the
   * grant is for, as a dotted path, where the answer says it: Discord's
   * `guild.id`, the server a bot was added to. It is kept as `account`. */
  account?: string
  /** The field of the token endpoint's answer that names that account for
   * people, as a dotted path: Discord's `guild.name`. It is kept as
   * `account_title`. */
  account_title?: string
}

/** Where to mint the API credential, its JSON field, and lifetime in seconds. */
export type ApiToken = { url: string; field: string; expires_in: number }

/** One grant, as the store keeps it. `expires_at` is epoch milliseconds. */
export type Tokens = {
  access_token?: string
  token_type?: string
  /** OpenID identity returned by the provider, retained across refresh. */
  id_token?: string
  refresh_token?: string
  expires_at?: number
  api_token?: { value: string; expires_at: number }
  scope?: string
  /** What the provider's `account` field said, retained across refresh. */
  account?: string
  /** What the provider's `account_title` field said, retained across
   * refresh. */
  account_title?: string
}

/** The provider's refusal, carrying its error code: `invalid_grant` is a grant
 * revoked or a refresh token already spent, and means connect again. */
export class OAuthError extends Error {
  code: string
  /** an observer was told the provider failed (@yaks/outside), so a reporter
   * that meets this error has nothing to add */
  counted?: true
  constructor(code: string, message: string, counted = false) {
    super(message)
    this.name = 'OAuthError'
    this.code = code
    if (counted) this.counted = true
  }
}

export type Options = {
  store: AuthorizationStore<Tokens>
  /** The store key the grant lives under, such as a connection's eid. */
  key: string
  /** Where the provider sends the person back, as registered with it. */
  redirect: string
  fetch?: typeof fetch
  now?: () => number
  /** Hears how the provider answers (@yaks/outside). */
  observe?: Observe
}

export type Client = {
  /** The link to send a person to, and the attempt to hold until they
   * return. */
  begin: (
    scopes?: string[],
  ) => Promise<{ url: string; attempt: Attempt & { verifier: string } }>
  /** Exchange the code the return URL carries and keep the grant. */
  complete: (pending: Attempt, callback: string | URL) => Promise<void>
  /** Redeem a provider-started installation for later, explicit attachment. */
  redeem: (code: string) => Promise<Tokens>
  /** A usable access token, refreshed first when it is about to expire;
   * undefined when there is no grant. */
  token: () => Promise<string | undefined>
  /** A new access token after the provider refused `stale`, unless another
   * caller has already replaced it. */
  refresh: (stale: string) => Promise<string | undefined>
}

// A token this close to expiry is refreshed before use, so a call made with
// it does not fail on the wire.
let SKEW = 60_000

// Form encoding, which is also how RFC 6749 §2.3.1 wants a client's id and
// secret encoded before they are joined for Basic.
let form = (fields: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(fields).filter((f): f is [string, string] => f[1] != null),
  )
let enc = (s: string) => form({ s }).toString().slice(2)

// The return address with the attempt's state on it, for a flow whose
// provider carries none back itself.
let stated = (redirect: string, state: string) => {
  let to = new URL(redirect)
  to.searchParams.set('state', state)
  return to.href
}

let str = (v: unknown) => typeof v == 'string' && v ? v : undefined

// Every field, so a new grant replaces the old one whole rather than keeping
// a stale refresh token or scope beside it.
let NONE: Tokens = {
  access_token: undefined,
  token_type: undefined,
  id_token: undefined,
  refresh_token: undefined,
  expires_at: undefined,
  api_token: undefined,
  scope: undefined,
}

// A dotted path's value in an answer, as a string, where it is one.
let named = (body: Record<string, unknown>, path?: string) => {
  let v: unknown = body
  for (let k of path?.split('.') ?? []) {
    v = v && typeof v == 'object'
      ? (v as Record<string, unknown>)[k]
      : undefined
  }
  return path && (typeof v == 'string' || typeof v == 'number')
    ? String(v)
    : undefined
}

export let client = (provider: Provider, o: Options): Client => {
  let now = o.now ?? Date.now
  // A code or a refresh token is spent by the request that carries it, so
  // every request to the provider goes once.
  let once = (name: string) => sentOnce(name, o.fetch, o.observe)
  let counted = (res: Response) => !!o.observe && res.status >= 500
  let key = provider.answers == 'key'
  let fresh = (t: Tokens) =>
    !!t.access_token && (t.expires_at == null || t.expires_at - SKEW > now())

  let exchange = async (
    fields: Record<string, string>,
    was: Tokens = {},
    encoding: 'form' | 'json' = 'form',
  ): Promise<Tokens> => {
    let id = provider.client?.id
    let { secret, key: signing } = provider.client ?? {}
    if (secret == null && id != null && signing && provider.audience) {
      secret = await signedSecret(id, signing, provider.audience, now())
    }
    let pair = id != null && secret != null &&
        (provider.auth ?? 'basic') == 'basic'
      ? `${enc(id)}:${enc(secret)}`
      : undefined
    let basic = pair != null
    // A redirect is answered, never followed, so the code and the secret
    // reach the token endpoint alone: `manual` hands back the 3xx, which is
    // not ok and so refused below. (Workers has no `error` mode.)
    let res = await once('token exchange')(provider.token, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': key || encoding == 'json'
          ? 'application/json'
          : 'application/x-www-form-urlencoded',
        accept: 'application/json',
        ...(pair ? { authorization: `Basic ${btoa(pair)}` } : {}),
      },
      body: key ? JSON.stringify(fields) : encoding == 'json'
        ? JSON.stringify({
          ...fields,
          resource: provider.resource,
          client_id: basic ? undefined : id,
          client_secret: basic ? undefined : secret,
        })
        : form({
          ...fields,
          resource: provider.resource,
          client_id: basic ? undefined : id,
          client_secret: basic ? undefined : secret,
        }),
    })
    let said: unknown = await res.json().catch(() => ({}))
    let body = (said && typeof said == 'object' ? said : {}) as Record<
      string,
      unknown
    >
    let access = str(key ? body.key : body.access_token)
    // Some providers answer a refusal with 200 and an `error` field.
    if (!res.ok || !access) {
      // A provider that is down or asks for a slower pace refused no grant,
      // whatever its body calls the error.
      let passing = res.status >= 500 || res.status == 429
      let code = !passing && str(body?.error) || `http_${res.status}`
      throw new OAuthError(
        code,
        `the token endpoint refused: ${code}`,
        counted(res),
      )
    }
    let life = Number(body.expires_in)
    return {
      access_token: access,
      token_type: str(body.token_type),
      id_token: str(body.id_token) ?? was.id_token,
      // A refresh may or may not issue a new refresh token (RFC 6749 §6).
      refresh_token: str(body.refresh_token) ?? was.refresh_token,
      expires_at: Number.isFinite(life) && life > 0
        ? now() + life * 1000
        : undefined,
      scope: str(body.scope)?.split(provider.scopeSeparator ?? /\s+/)
        .map((scope) => scope.trim()).filter(Boolean).join(' ') ?? was.scope,
      account: named(body, provider.account) ?? was.account,
      account_title: named(body, provider.account_title) ?? was.account_title,
    }
  }

  let grant = async (record: Tokens, stale?: string) => {
    // Another caller may have refreshed while this one waited its turn.
    if (record.access_token != stale && fresh(record)) {
      return record.access_token
    }
    if (!record.refresh_token) {
      if (!record.access_token) return undefined
      throw new OAuthError('expired', 'the grant expired; connect again')
    }
    let got = await exchange(
      { grant_type: 'refresh_token', refresh_token: record.refresh_token },
      record,
      provider.refreshEncoding,
    )
    Object.assign(record, NONE, got)
    return record.access_token
  }

  let apiToken = provider.apiToken
  let cachedApiToken = (record?: Tokens) => {
    let kept = record?.api_token
    return kept && kept.expires_at - SKEW > now() ? kept.value : undefined
  }
  let apiGrant = (api: ApiToken, stale?: string) =>
    o.store.update(o.key, async (record) => {
      let cached = cachedApiToken(record)
      if (cached && cached != stale) return cached
      let bearer = await grant(record)
      if (!bearer) return undefined
      let mint = (bearer: string) =>
        once('API token')(api.url, {
          headers: {
            authorization: `Bearer ${bearer}`,
            accept: 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        })
      let issuedAt = now()
      let res = await mint(bearer)
      if (res.status == 401 && record.refresh_token) {
        await res.body?.cancel()
        bearer = (await grant(record, bearer))!
        issuedAt = now()
        res = await mint(bearer)
      }
      if (!res.ok) {
        await res.body?.cancel()
        let code = res.status == 401 ? 'invalid_grant' : `http_${res.status}`
        throw new OAuthError(
          code,
          `the API token endpoint refused: ${res.status}`,
          counted(res),
        )
      }
      let body = await res.json() as Record<string, unknown> | null
      let value = str(body?.[api.field])
      if (!value) throw new Error('the API token endpoint returned no token')
      record.api_token = { value, expires_at: issuedAt + api.expires_in * 1000 }
      return value
    })

  let exchangeCode = (code: string, verifier?: string, redirect?: string) =>
    exchange(
      key
        ? { code, code_verifier: verifier!, code_challenge_method: 'S256' }
        : {
          grant_type: 'authorization_code',
          code,
          ...redirect ? { redirect_uri: redirect } : {},
          ...verifier && provider.pkce !== false
            ? { code_verifier: verifier }
            : {},
        },
    )

  return {
    redeem: async (code) => {
      if (
        key || provider.pkce !== false ||
        !(provider.client?.secret || provider.client?.key)
      ) {
        throw new OAuthError(
          'callback',
          'this client needs a local authorization attempt',
        )
      }
      return await exchangeCode(code)
    },
    begin: async (scopes = provider.scopes ?? []) => {
      let { verifier, challenge } = await pkce()
      let pending = { ...attempt(now()), verifier }
      let url = new URL(provider.authorize)
      // A page sends the person here, so a script would run as that page.
      if (!/^https?:$/.test(url.protocol)) {
        throw new OAuthError('authorize', 'the sign-in page is no web address')
      }
      let fields = {
        ...provider.params,
        ...key ? { callback_url: stated(o.redirect, pending.state) } : {
          response_type: 'code',
          client_id: provider.client?.id,
          redirect_uri: o.redirect,
          state: pending.state,
          resource: provider.resource,
          ...(scopes.length
            ? { scope: scopes.join(provider.scopeSeparator ?? ' ') }
            : {}),
        },
        ...provider.pkce === false ? {} : {
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
      }
      for (let [k, v] of form(fields)) url.searchParams.set(k, v)
      return { url: url.href, attempt: pending }
    },

    complete: async (pending, callback) => {
      let q: URLSearchParams
      try {
        q = new URL(callback).searchParams
      } catch {
        throw new OAuthError('callback', 'the return URL is invalid')
      }
      if (!pending.verifier || pending.until <= now()) {
        throw new OAuthError(
          'expired',
          'the authorization expired; begin again',
        )
      }
      if (q.get('state') != pending.state) {
        throw new OAuthError('state', 'the return does not match this attempt')
      }
      if (provider.issuer && q.get('iss') != provider.issuer) {
        throw new OAuthError('issuer', 'the return names another issuer')
      }
      let error = q.get('error')
      if (error) throw new OAuthError(error, `authorization refused: ${error}`)
      let codes = q.getAll('code')
      if (codes.length != 1 || !codes[0]) {
        throw new OAuthError('code', 'the return carried no single code')
      }
      let got = await exchangeCode(codes[0], pending.verifier, o.redirect)
      await o.store.update(o.key, (record) => {
        Object.assign(record, NONE, got)
        return Promise.resolve()
      })
    },

    token: async () => {
      let t = await o.store.read(o.key)
      if (!t?.access_token) return undefined
      if (apiToken) return cachedApiToken(t) ?? apiGrant(apiToken)
      return fresh(t) ? t.access_token : o.store.update(o.key, (r) => grant(r))
    },

    refresh: (stale) =>
      apiToken
        ? apiGrant(apiToken, stale)
        : o.store.update(o.key, (r) => grant(r, stale)),
  }
}
