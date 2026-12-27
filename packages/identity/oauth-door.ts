// The OAuth 2.1 door agents come through: the provider's endpoints, the grants
// a person gave through them, and the client an authorize request names. The
// host lends its directory, its sign-in pages and the apps that keep an MCP
// door of their own.
import {
  AuthorizationError,
  type AuthRequest,
  type Book,
  CimdFetchError,
  type ClientInfo,
  getOAuthApi,
  listing,
  type ListOptions,
  type OAuthHelpers,
  OAuthProvider,
  type Props,
  providerOptions,
  through,
} from '@yaks/cloudflare/oauth-provider'
import type { Service } from '@yaks/connections/connections-page'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { apex, type Host, url as hostUrl } from '@yaks/platform/host'
import { hostOf, OAUTH } from '@yaks/platform/routes'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { background, caught, failing } from '@yaks/workerd/defects'
import { apart, elapsed, recall, writing } from '@yaks/workerd/hops'
import { RETRY, source, within } from '@yaks/workerd/rate'
import { type Asking, unauthorized } from './asking.ts'
import {
  type Agent,
  agentsOf,
  disconnect,
  disconnectAll,
  type Kept,
  replace,
  servicesOf,
} from './connected.ts'
import { endpoints, forUs } from './connector-grants.ts'
import { ledger, revoke as revokeGrants } from './grants.ts'
import { links, revoke } from './link.ts'

/** What the door reads of the environment it runs in. */
export type OAuthEnv = Host & {
  CIMD?: string
  OAUTH_KV?: unknown
  REGISTER_RATE?: Parameters<typeof within>[0]
}

/** What the door asks of its host. */
export type OAuthHost<E> = Pick<Asking<E>, 'asking' | 'withAuth'> & {
  directory: (env: E) => Directory
  meta: (env: E) => Meta
  /** ends a person's browser sessions (./browser-sessions.ts) */
  endAll: (env: E, person: string) => Promise<unknown>
  /** the app whose own MCP door is at an address */
  appAt: (
    env: E,
    dir: Directory,
    named: string,
  ) => Promise<{ space: Space; app: App } | null>
  /** every page the provider does not answer: signing in and consent */
  pages: (req: Request, env: E) => Promise<Response>
}

let NOT_US = 'yaks.app grants access to yaks.app and to no other resource'

/** What a sign-in is for, where it is for one app rather than yaks.app: the
 * name its card and its code's letter say the customer is signing in to, and
 * the app, where one is named. */
export type Shop = { name: string; app?: string }

/** A person's grants and the clients holding them, as pages list them. */
export type Grants = {
  listUserGrants: (
    person: string,
    options?: ListOptions,
  ) => ReturnType<OAuthHelpers['listUserGrants']>
  revokeGrant: OAuthHelpers['revokeGrant']
  lookupClient: (id: string) => Promise<ClientInfo | null | undefined>
}

/** The door over one host. */
export type OAuthDoor<E> = {
  api: (env: E) => OAuthHelpers
  shopAsked: (
    env: E,
    resource: string | string[] | undefined,
  ) => Promise<Shop | undefined>
  unheld: (
    env: E,
    person: string,
    options?: { browsers?: boolean },
  ) => Promise<void>
  grants: (env: E, dir?: Directory, readOnly?: boolean) => Grants
  oauthGrants: (
    env: E,
    person: string,
    dir?: Directory,
  ) => ReturnType<Grants['listUserGrants']>
  agents: (env: E, person: string, dir?: Directory) => Promise<Agent[]>
  disconnectAgent: (
    env: E,
    person: string,
    agent: string,
    dir?: Directory,
  ) => ReturnType<typeof disconnect>
  services: (
    env: E,
    person: string,
    dir?: Directory,
    readOnly?: boolean,
  ) => Promise<Service[]>
  asked: (req: Request, env: E, q: string) => Promise<AuthRequest | Response>
  clientName: (env: E, ask: AuthRequest) => Promise<string>
  fetch: (req: Request, env: E) => Promise<Response>
}

/** The number a person wears, for one with no address. */
export let numberOf = async (
  store: Pick<Meta, 'query'>,
  person: string,
): Promise<string | null> => {
  let [row] = await store.query(line`.entity.eid=${person}`) as {
    phone?: { number: string }
  }[]
  return row?.phone?.number ?? null
}

let redirect = (to: string) =>
  new Response(null, { status: 302, headers: { location: to } })

/** A person's consent to an authorize request: the grant written, and where
 * the client's code is sent. The grant this replaces stays until the client
 * exchanges the new grant's code (`tokenExchangeCallback` below, connected.ts
 * `replace`), so a sign-in abandoned at the client leaves the old one working
 * (T-121901). The grant keeps the name its client gave itself (connected.ts
 * `Kept`), so listing the person's agents reads no registration. */
export let consent = (
  oauth: Pick<OAuthHelpers, 'completeAuthorization'>,
  ask: AuthRequest,
  person: string,
  client?: string,
): Promise<{ redirectTo: string }> =>
  oauth.completeAuthorization({
    request: ask,
    userId: person,
    metadata: (client ? { client } : {}) satisfies Kept,
    scope: ask.scope,
    props: { person } satisfies Props,
    revokeExistingGrants: false,
  })

// The Worker runtime hands a fetch handler an ExecutionContext; a kernel part
// is given only its request and its env (env.ts). The provider wants one to
// pass along and to hang `props` on, so it gets a plain object — nothing here
// defers work past the response.
let context = () => ({
  props: {},
  waitUntil: () => {},
  passThroughOnException: () => {},
})

// A token request's form, and the client id and secret it presented: in the
// form, or as Basic credentials, which carry the id with them. Null when
// either will not read.
let presented = async (req: Request) => {
  let basic = /^Basic\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')
  try {
    let form = new URLSearchParams(await req.clone().text())
    let named: [string, string | null] = basic
      ? atob(basic[1]).split(':').map(decodeURIComponent) as [string, string]
      : [form.get('client_id') ?? '', form.get('client_secret')]
    return { form, named }
  } catch {
    return null
  }
}

/** The OAuth door over a host. */
export let oauthDoor = <E extends OAuthEnv>(
  host: OAuthHost<E>,
): OAuthDoor<E> => {
  // The provider's helpers over this env: parsing an authorize request,
  // naming a client, writing a grant, unwrapping a token. `opts` is the same
  // configuration `fetch` runs, so the two never disagree.
  let api = (env: E) => getOAuthApi<E>(opts(env), provided(env))

  // The person's grants as the directory lists them (grant-rows.ts): read
  // through `dir`, so a page's own directory client asks them in its trip.
  let book = (dir: Directory): Book => ({
    read: (person) => dir.grants(person),
    write: (entities) => dir.apply({ entities }, KERNEL),
  })

  // The env the provider is handed: its KV writes each grant's row as it
  // writes the grant (grant-rows.ts `through`).
  let provided = (env: E): E =>
    env.OAUTH_KV
      ? Object.create(env, {
        OAUTH_KV: {
          value: through(env.OAUTH_KV as object, {
            write: (entities) => book(host.directory(env)).write(entities),
          }),
        },
      })
      : env

  // The app whose own MCP door (app-mcp.ts) an authorization names as its one
  // resource: the other thing yaks.app grants access to, a token that opens
  // that door alone (oauth-provider.ts `unwrapped`).
  let doorOf = async (env: E, resource: string | string[] | undefined) => {
    let named = [resource ?? []].flat()
    if (named.length != 1) return null
    return await host.appAt(env, host.directory(env), named[0])
  }

  // The shop an authorization asks to use, where it names one app's own door
  // rather than yaks.app.
  let shopAsked = async (
    env: E,
    resource: string | string[] | undefined,
  ): Promise<Shop | undefined> => {
    if (forUs(resource, env)) return undefined
    let shop = await doorOf(env, resource)
    return shop
      ? { name: shop.app.title || shop.app.slug, app: shop.app.eid }
      : undefined
  }

  // Every credential the platform gave a person, taken back: their connectors'
  // and the box's OAuth grants, the CLI's grants and their standing sign-in
  // links. An erased account's token otherwise outlives it (T-144541): a grant
  // never expires, and the next call as it wrote the dead row back.
  let unheld = async (
    env: E,
    person: string,
    { browsers = true } = {},
  ) => {
    if (browsers) {
      await host.endAll(env, person)
    }
    await disconnectAll(grants(env), person)
    let dir = host.directory(env)
    let granted = ledger(env.OAUTH_KV, dir)
    if (granted) await revokeGrants(granted, person, '')
    let standing = links(env.OAUTH_KV, dir)
    if (standing) await revoke(standing, person, '')
  }

  // The provider as connected.ts reads it, each wait on it an `oauth_wait`
  // (@yaks/workerd/timing). A person's grants are their directory rows (grant-rows.ts
  // `listing`), read through `dir`; theirs and each client are read once a
  // request (hops.ts `recall`), so a page can ask them ahead of knowing whether
  // it shows them (@yaks/operator/manage-reads `foresee`), until a grant is revoked. A client
  // whose metadata document cannot be fetched just now is unknown, not gone:
  // its grants still stand.
  let grants = (env: E, dir = host.directory(env), readOnly = false) => {
    let oauth = api(env)
    let waiting = <T>(work: () => Promise<T>) => elapsed('oauth_wait', work)
    let listed = listing(env.OAUTH_KV, book(dir), (work) => {
      if (readOnly) return
      background(
        apart(work).then(
          () => {},
          (e) => caught(e, { request: 'grants_listed' }),
        ),
      )
    })
    return {
      listUserGrants: (person: string, _?: ListOptions) =>
        recall(
          'oauth',
          `grants ${person}`,
          () => waiting(() => listed(person)),
        ),
      revokeGrant: (id: string, person: string) =>
        writing('oauth', () => waiting(() => oauth.revokeGrant(id, person))),
      lookupClient: (id: string) =>
        recall('oauth', `client ${id}`, () =>
          waiting(async () => {
            try {
              return await oauth.lookupClient(id)
            } catch (error) {
              if (error instanceof CimdFetchError) return undefined
              throw error
            }
          })),
    }
  }

  let oauthGrants = (env: E, person: string, dir?: Directory) =>
    grants(env, dir).listUserGrants(person)

  /** The agents a person has connected (connected.ts), read through `dir`
   * when a page holds one, so they come in its trip. */
  let agents = (env: E, person: string, dir?: Directory) =>
    agentsOf(grants(env, dir), person)

  /** Disconnects the agent `agent` of `person` (connected.ts `disconnect`),
   * revoking every grant it stands for. */
  let disconnectAgent = (
    env: E,
    person: string,
    agent: string,
    dir?: Directory,
  ) => disconnect(grants(env, dir), person, agent)

  /** The outside services holding a grant from this person (connected.ts). */
  let services = (
    env: E,
    person: string,
    dir?: Directory,
    readOnly = false,
  ) => servicesOf(grants(env, dir, readOnly), person)

  // The authorize request as the provider reads it, re-parsed from the query
  // the browser carried back: `q` is untrusted, and parsing is what validates
  // it against the client — registered, or fetched from the metadata document
  // its id points at — its redirect URI, and PKCE. A client we cannot even
  // name is refused here; one we can is told in its own language. A metadata
  // document we cannot fetch is the client's own outage, not ours, so it is
  // said plainly rather than thrown into the exception page.
  let asked = async (req: Request, env: E, q: string) => {
    let url = new URL(`/oauth/authorize?${q}`, req.url)
    try {
      let ask = await api(env).parseAuthRequest(new Request(url.href))
      if (forUs(ask.resource, env) || await doorOf(env, ask.resource)) {
        return ask
      }
      throw new AuthorizationError('invalid_target', {
        description: NOT_US,
        redirectUri: ask.redirectUri,
        state: ask.state || undefined,
        issuer: new URL(hostUrl(env, '/')).origin,
      })
    } catch (e) {
      if (e instanceof CimdFetchError) {
        return new Response(
          `Could not read the client metadata document at ${e.metadataUrl}`,
          { status: 400 },
        )
      }
      if (!(e instanceof AuthorizationError)) throw e
      if (!e.redirectUri) return new Response(e.description, { status: 400 })
      let back = new URL(e.redirectUri)
      back.searchParams.set('error', e.code)
      back.searchParams.set('error_description', e.description)
      if (e.state) back.searchParams.set('state', e.state)
      if (e.issuer) back.searchParams.set('iss', e.issuer)
      return redirect(back.href)
    }
  }

  // The name a person sees on the consent card: what the client called itself
  // when it registered, or its bare id, and beside it the host the authorization
  // is sent to. The name is the client's own choice, so anybody can register as
  // "Claude"; the host of its redirect is the one thing on the card it cannot
  // borrow from somebody else (T-37877).
  let clientName = async (env: E, ask: AuthRequest) =>
    `${
      (await api(env).lookupClient(ask.clientId))?.clientName ?? ask.clientId
    } (${new URL(ask.redirectUri).host})`

  // Identity supplies the HTTP doors and the effect a reauthorization owes.
  // A query can unwrap a bearer without loading any of them.
  let opts = (env: E) =>
    providerOptions(endpoints, env, {
      defaultHandler: { fetch: host.pages },
      apiHandler: {
        fetch: async (req: Request, env: E) => {
          let who = await host.withAuth(env, req)
          return who ? Response.json(who) : unauthorized(req, env)
        },
      },
      // A re-authorization replaces the person's older grant for that client only
      // now, when the client holds the new grant (connected.ts `replace`).
      tokenExchangeCallback: async (o) => {
        if (o.grantType == 'authorization_code') {
          await replace(grants(env), o.userId, o.grantId)
        }
      },
    })

  // A secret a public client was never issued, dropped before the provider sees
  // it (T-34416). ChatGPT registers itself `token_endpoint_auth_method: none`
  // and then puts a `client_secret` in the token request anyway — an empty one
  // counts, the provider only asks whether the field is there — and the mismatch
  // is refused `invalid_client`, which the person reads as "your yaks.app
  // connection has expired, reconnect it".
  //
  // Accepting it gives up nothing. A public client has no registered secret to
  // check the presented one against; what protects its code is PKCE, which is
  // unchanged, and the check that just fired only compares two labels. So the
  // field is removed and the request goes on as the `none` it always was — and
  // only for a client that registered `none`. A client that registered a secret
  // method still has to present the right one, which is the check that matters.
  //
  // Basic is the same mistake said in a header, and it takes the client_id with
  // it, so the id moves into the form where the provider reads it next.
  let plain = async (req: Request, env: E): Promise<Request> => {
    if (req.method != 'POST' || new URL(req.url).pathname != OAUTH.token) {
      return req
    }
    // Anything unreadable here is the provider's to refuse, not ours to guess
    // at: a body that will not parse and Basic credentials that are not base64
    // go on untouched and meet the error they have coming.
    let read = await presented(req)
    if (!read) return req
    let { form, named: [id, secret] } = read
    // Nothing to drop unless a secret was offered at all.
    if (!id || secret == null) return req
    let client = await getOAuthApi<E>(opts(env), env).lookupClient(id)
      .catch((e) => {
        caught(e, { request: 'POST /oauth/token' })
        return null
      })
    if (client?.tokenEndpointAuthMethod != 'none') return req
    form.delete('client_secret')
    form.set('client_id', id)
    let headers = new Headers(req.headers)
    headers.delete('authorization')
    headers.delete('content-length')
    return new Request(req.url, {
      method: 'POST',
      headers,
      body: form.toString(),
    })
  }

  // A token request naming a resource that is neither this platform (`forUs`)
  // nor an app's own door (`doorOf`): the provider would mint a token for it on
  // a grant that named none. One naming a door is held to the grant by the
  // provider, which refuses a resource its grant did not name, so a grant for
  // one app's door never widens into the account.
  let elsewhere = async (req: Request, env: E) => {
    if (req.method != 'POST' || new URL(req.url).pathname != OAUTH.token) {
      return false
    }
    let form = await req.clone().text().then(
      (body) => new URLSearchParams(body),
      () => null,
    )
    let named = form?.getAll('resource')
    return !forUs(named, env) && !await doorOf(env, named)
  }

  // A provider per request, since its configuration is read from the env: the
  // library builds its own implementation per call anyway (`getOAuthApi`), so
  // this costs an object, not a connection.
  let fetch = async (req: Request, env: E): Promise<Response> => {
    // An explicit apex also names the OAuth issuer behind a local proxy.
    if (env.APEX && hostOf(req, env) == apex(env)) {
      let at = new URL(req.url)
      req = new Request(hostUrl(env, at.pathname + at.search), req)
    }
    // Registering a client is the one provider door that writes on a stranger's
    // say-so (a KV row per client), so it is the one held to a rate (@yaks/workerd/rate).
    // The refusal is the RFC 6749 error shape a client already parses.
    if (
      req.method == 'POST' && new URL(req.url).pathname == OAUTH.register &&
      !await within(env.REGISTER_RATE, source(req), failing('rate limit'))
    ) {
      return Response.json({
        error: 'too_many_requests',
        error_description: 'Too many registrations from one place. ' +
          'Try again in a minute.',
      }, { status: 429, headers: { 'retry-after': String(RETRY) } })
    }
    let path = new URL(req.url).pathname
    // Account discovery belongs to the same provider that minted the token.
    // Read the address live: tokens keep their existing format and held grants
    // are neither reissued nor changed. A cookie alone is not a userinfo token.
    if (path == '/oauth/userinfo') {
      let headers = {
        'cache-control': 'private, no-store',
        'access-control-allow-origin': '*',
      }
      if (req.method == 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            ...headers,
            'access-control-allow-methods': 'GET, OPTIONS',
            'access-control-allow-headers': 'Authorization',
          },
        })
      }
      if (req.method != 'GET') {
        return new Response(null, {
          status: 405,
          headers: { ...headers, allow: 'GET, OPTIONS' },
        })
      }
      // A token granted for one app's door names its account too: the consent
      // page that granted it already showed the client whose account it was.
      let { who } = await host.asking(env, req, undefined, undefined, true)
      if (who?.via != 'oauth') {
        let res = unauthorized(req, env)
        return new Response(res.body, {
          status: res.status,
          headers: { ...Object.fromEntries(res.headers), ...headers },
        })
      }
      // A person who signed up with a number has no address: their number is
      // OpenID's `phone_number` claim instead.
      let email = await host.directory(env)
        .emailAt(who.person)
      let number = email ? null : await numberOf(host.meta(env), who.person)
      if (!email && !number) {
        return Response.json({ error: 'no_account' }, { status: 404, headers })
      }
      return Response.json(
        email
          ? { sub: who.person, email }
          : { sub: who.person, phone_number: number },
        { headers },
      )
    }
    let sent = await plain(req, env)
    if (await elsewhere(sent, env)) {
      return Response.json({
        error: 'invalid_target',
        error_description: NOT_US,
      }, { status: 400, headers: { 'cache-control': 'no-store' } })
    }
    let res = await new OAuthProvider<E>(opts(env))
      .fetch(sent, provided(env), context() as never)
    // The provider owns all its metadata; add only the account-discovery door
    // it does not offer a configuration field for.
    if (
      path == '/.well-known/oauth-authorization-server' && res.ok &&
      req.method == 'GET'
    ) {
      let metadata = await res.json() as Record<string, unknown>
      let headers = new Headers(res.headers)
      headers.delete('content-length')
      return Response.json({
        ...metadata,
        userinfo_endpoint: hostUrl(env, '/oauth/userinfo'),
      }, { headers })
    }
    return res
  }

  return {
    api,
    shopAsked,
    unheld,
    grants,
    oauthGrants,
    agents,
    disconnectAgent,
    services,
    asked,
    clientName,
    fetch,
  }
}
