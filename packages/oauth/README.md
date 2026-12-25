# @yaks/oauth

The OAuth authorization-code client for a provider described as data, and the
building blocks it shares with protocol-specific adapters: private record
storage, PKCE, and expiring attempts.

## Terms

- A **provider** is the data describing one authorization server (`Provider`):
  where a person authorizes, where codes and refresh tokens are exchanged, the
  scopes to ask for, and the client registered with it.
- A **client** signs in with one provider and keeps one grant (`Client`).
- An **attempt** is one trip through the provider's sign-in page: its `state`,
  its deadline and its PKCE verifier (`Attempt`).
- A **grant** is what the provider gave: the access token, the refresh token and
  when the access token expires (`Tokens`).
- A **store** holds grants by key, and runs one update of a key at a time
  (`AuthorizationStore`).

## Sign in and keep a token

The store and `fetch` here are stand-ins in memory, so the example runs without
a provider.

```ts
import {
  type AuthorizationStore,
  client,
  type OAuthError,
  type Provider,
  type Tokens,
} from '@yaks/oauth'
import { equal, throws } from '@yaks/testing'

let records = new Map<string, Tokens>()
let store: AuthorizationStore<Tokens> = {
  read: async (key) => records.get(key),
  update: async (key, fn) => {
    let record = records.get(key) ?? {}
    records.set(key, record)
    return await fn(record)
  },
}
let provider: Provider = {
  authorize: 'https://id.test/authorize',
  token: 'https://id.test/token',
  scopes: ['calendar'],
  client: { id: 'me', secret: 'shh' },
}
let issued = 0
let calendar = client(provider, {
  store,
  key: 'grant-1',
  redirect: 'https://app.test/callback',
  fetch: async () =>
    Response.json({
      access_token: `token-${++issued}`,
      refresh_token: 'refresh',
      expires_in: 3600,
    }),
})

// Send the person to `url`, and hold the attempt until they come back.
let { url, attempt } = await calendar.begin()
equal(new URL(url).searchParams.get('state'), attempt.state)

let back = `https://app.test/callback?code=abc&state=${attempt.state}`
await calendar.complete(attempt, back)
equal(await calendar.token(), 'token-1')

// The API refused a token: one new one, however many callers ask.
equal(await calendar.refresh('token-1'), 'token-2')
equal(await calendar.refresh('token-1'), 'token-2')

let refused = await throws(() =>
  calendar.complete(attempt, 'https://app.test/callback?code=abc&state=other')
)
equal((refused as OAuthError).code, 'state')
```

## Exports

Import paths:

- `client(provider, options)` from `@yaks/oauth`: the authorization-code client
  (RFC 6749 §4.1 with PKCE): `begin`, `complete`, `token` and `refresh`.
- `Provider`, `Tokens`, `Options`, `Client` and `OAuthError` from `@yaks/oauth`:
  its data and its refusal.
- `AuthorizationStore<Record>` from `@yaks/oauth`: the private-record interface,
  with reads and serialized updates.
- `attempt(now?)` from `@yaks/oauth`: a unique correlation value and ten-minute
  deadline.
- `identity(tokens, expect)` and `claims(jwt)` from `@yaks/oauth`: who an OpenID
  Connect provider says signed in, read from the id_token its token endpoint
  answered (see Signing in below).
- `signedSecret(client, key, audience, now?)` and `Key` from `@yaks/oauth`: a
  client secret the client signs itself, a five-minute ES256 JWT, for a provider
  that takes no other (Apple's). A provider names the JWT's `audience`, and its
  client keeps `key` (key id, issuer, PKCS #8 private key) instead of `secret`;
  the client mints one for each exchange.
- `pkce()` from `@yaks/oauth`: a random verifier and its S256 challenge for
  Proof Key for Code Exchange (PKCE). S256 means the challenge is the URL-safe
  Base64 encoding of the verifier's SHA-256 hash.

The store's implementation is [@yaks/secrets](../secrets)'
`records(graph,
vault, prefix, check?)`: each record is a secret, so the graph
holds its name and a handle and the vault holds its contents.

## The client

Each request to the provider goes once, since it may spend a code or a refresh
token. An answer of 5xx or 429 throws `OAuthError` with the code
`http_<status>`, whatever its body says, so it never reads as a refused grant.
An `observe` option ([@yaks/outside](../outside/README.md)) hears how the
provider answers.

`client(provider, {store, key, redirect})` answers the calls below. `key` is
where this grant is kept in the store; `redirect` is the address registered with
the provider. A provider with more to say is more data:

```ts
import type { Provider } from '@yaks/oauth'
import { equal } from '@yaks/testing'

let google: Provider = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  scopes: ['https://www.googleapis.com/auth/calendar.events'],
  params: { access_type: 'offline', prompt: 'consent' },
  client: { id: 'client-id', secret: 'client-secret' },
}
equal(google.params?.access_type, 'offline')
```

- `begin(scopes?)` returns the authorize link and the attempt: its `state`, its
  deadline and its PKCE verifier. The client keeps nothing, because the request
  that begins and the request that completes may not share a process; the caller
  holds the attempt across the redirect (a sealed cookie, a short-lived record).
  Extra `params` never replace the flow's own parameters.
- `complete(attempt, url)` checks the return's `state`, the deadline, any
  `error`, and that exactly one `code` came back, before any request. It then
  exchanges the code with the verifier and replaces the stored grant whole.
- `token()` answers from the store while the token has more than a minute left,
  and refreshes it otherwise. It is `undefined` when there is no grant.
- `refresh(stale)` refreshes after the provider refused `stale`, unless another
  caller already replaced it. A refresh that returns no new refresh token keeps
  the old one (RFC 6749 §6).
- Refreshing happens inside the store's `update`, so two callers refreshing one
  grant at once never both spend the refresh token.
- A confidential client authenticates at the token endpoint with HTTP Basic, or
  in the form body with `auth: 'post'`. A client with no secret sends its id in
  the body. Exchanges use form encoding; `refreshEncoding: 'json'` sends only
  refresh grants as JSON for a provider that requires it.
- A provider with `answers: 'key'` runs OpenRouter's PKCE exchange instead: the
  link carries `callback_url` and the challenge, the exchange posts JSON and
  answers `{key}`, and the key is kept as an access token that never expires. It
  needs no registered client, and since the provider carries no `state`, the
  attempt's state rides the `callback_url`, so its return names its attempt as
  every other flow's does.
- `redeem(code)` exchanges the code of an installation the provider started, and
  returns the grant without storing it. Only a client with `pkce: false` and a
  secret or key can.
- A provider with `apiToken: {url, field, expires_in}` trades the grant's bearer
  token for a short-lived API credential, which `token()` then answers.
- `account` and `account_title` name the fields of the token answer that say
  which account the grant is for; `scopeSeparator: ','` suits a provider that
  lists scopes with commas.
- A refusal throws `OAuthError`, whose `code` is the provider's `error`
  (`invalid_grant` means the grant is gone and the person must connect again),
  `http_<status>` when the provider gave no code, or the client's own: `state`,
  `code`, `expired`.

## Signing in

Signing a person in with another provider ("Continue with Google") is the same
flow asking for `openid email profile`, with the grant kept nowhere. The
`identity(tokens, {issuers, audience})` that follows `complete` reads the
id_token and refuses one whose `iss` is not among `issuers`, whose `aud` does
not name the client id `audience`, or that has expired. It answers the subject,
the email lowercased, whether the provider says it verified the email, and the
name. The token came straight from the token endpoint over TLS, so its signature
is not checked (OpenID Connect Core §3.1.3.7, item 6). Do not use `identity` on
an id_token that arrived any other way.

```ts
import { identity } from '@yaks/oauth'
import { equal } from '@yaks/testing'

let claims = {
  iss: 'https://id.test',
  aud: 'me',
  sub: '7',
  exp: 2e9,
  email: 'Ada@Example.com',
  email_verified: true,
  name: 'Ada',
}
let tokens = { id_token: `h.${btoa(JSON.stringify(claims))}.s` }
equal(
  identity(tokens, { issuers: ['https://id.test'], audience: 'me', now: 0 }),
  {
    issuer: 'https://id.test',
    subject: '7',
    email: 'ada@example.com',
    verified: true,
    name: 'Ada',
  },
)
```

## PKCE and signed client secrets

```ts
import { claims, pkce, signedSecret } from '@yaks/oauth'
import { toBase64 } from '@yaks/fp'
import { equal } from '@yaks/testing'

let { verifier, challenge } = await pkce()
equal(verifier == challenge, false)

let pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
) as CryptoKeyPair
let pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
let jwt = await signedSecret(
  'app.services',
  { id: 'K1', issuer: 'TEAM', pem: toBase64(new Uint8Array(pkcs8)) },
  'https://id.test',
  1000,
)
equal(claims(jwt), {
  iss: 'TEAM',
  sub: 'app.services',
  aud: 'https://id.test',
  iat: 1,
  exp: 301,
})
```

## The store

`AuthorizationStore<R>.read(key)` returns a record or `undefined`.
`update(key, fn)` passes a mutable record to an asynchronous callback and
returns its result. An implementation serializes updates across every writer and
saves mutations even if the callback throws. Callers must validate a response
before mutating the record if failure should leave it unchanged.

## Storage and security

The store contains sensitive values. Nothing in this package opens a browser,
accepts an HTTP callback, or keeps anything of its own: the host routes the
redirect to `complete` and gives the client its store.

An MCP server is this flow over data found at the server:
`@yaks/mcp-client/oauth` discovers its endpoints and registers a client, and
this client signs in with `resource` (RFC 8707) and checks `issuer` (RFC 9207)
where the server names one.

## Compatibility

The module uses `fetch`, Web Crypto and `btoa` (modern Deno, Node, browsers, and
Workers).
