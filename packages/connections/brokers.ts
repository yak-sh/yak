// Brokers: services that hold an OAuth grant for us and hand back a fresh
// access token. A broker signs a person in through its own app with the
// service (Nango's CASA-verified Google app, for Gmail), keeps the refresh
// token, and answers the current access token when asked. Our egress still
// sends that token straight to the integration's hosts: a broker is a source
// of credentials, never a proxy.
//
// An integration names its broker as data (`integration.broker{name,
// integration}`), and a connection made through one says so
// (`connection.broker`), so swapping an integration's broker changes no
// caller and leaves every connection working through what made it. A broker
// is implemented once, here, and each integration it serves is a row. Its key
// is the secret `broker <name>`, kept the way an OAuth client is.

import { call, type Observe, original } from '@yaks/outside'
import { http, passing } from '@yaks/outside/http'
import { reveal, sealed, type Vault } from '@yaks/secrets'
import type { Bundle } from '@yaks/graph'
import type { Field } from './integrations.ts'

/** What a broker answers for a connection: its access token, when it
 * expires (epoch milliseconds), what it grants, and an id token or address
 * naming the account where the broker knows one. */
export type Grant = {
  access_token: string
  expires_at?: number
  scopes?: string[]
  id_token?: string
  account?: string
}

/** A broker's refusal, `answered` the status it answered us with: ours to
 * fix, never the caller's (so not named `status`, which says what we answer
 * with, @yaks/tracker `refused`). `refused` is the broker saying the grant is
 * gone or revoked, which means connect again; anything else is a failure on
 * the wire or of our own key. */
export class BrokerError extends Error {
  answered: number
  refused: boolean
  constructor(answered: number, message: string) {
    super(message)
    this.name = 'BrokerError'
    this.answered = answered
    this.refused = answered >= 400 && answered < 500 &&
      ![401, 403, 429].includes(answered)
  }
}

/** A service a broker can connect, as its catalog lists it: what the broker
 * calls it, what a person calls it, the address of its logo (an SVG), the
 * kinds of service it is, and the API hosts a credential for it goes to
 * (none where they depend on the account). `connects` is how: signing in
 * through the broker's own app with the service, giving the broker an OAuth
 * client of the person's own, or a key, as the `fields` it names (none is
 * one key). `keyGuide` links to where a person can get the credential.
 * `popular` is one the broker features. */
export type Listing = {
  name: string
  title: string
  logo: string
  categories: string[]
  hosts: string[]
  connects: 'signin' | 'client' | 'key'
  fields?: Field[]
  keyGuide?: string
  popular?: boolean
}

/** A sign-in that finished at a broker: the broker's own id for it, and the
 * address of the person who began it, as `begin` was told. */
export type Found = { id: string; began?: string }

/** One broker, for the integration it calls `integration`, and our
 * connection's eid as the tag it finds a sign-in by. */
export type Broker = {
  /** every service it can connect: one it signs in to and hands back an
   * access token for, or one reached with a plain key */
  catalog(): Promise<Listing[]>
  /** make ready to sign people in to the service it calls `integration`, as
   * `listing` says it connects; one already ready is left as it is */
  enable(integration: string, connects: Listing['connects']): Promise<void>
  /** the link a person follows to sign in for connection `eid`, begun by
   * the person whose verified address is `began` */
  begin(
    integration: string,
    eid: string,
    began?: string,
    scopes?: string[],
  ): Promise<string>
  /** the newest sign-in made for `eid`, once one finished */
  found(integration: string, eid: string): Promise<Found | undefined>
  /** every sign-in it holds for `eid`, newest first */
  grants(integration: string, eid: string): Promise<Found[]>
  /** the grant's current token, refreshed by the broker when it is due, or
   * at once with `fresh` */
  grant(integration: string, id: string, fresh?: boolean): Promise<Grant>
  /** end the broker's connection; one already gone is no failure */
  forget(integration: string, id: string): Promise<void>
}

type Fetch = typeof fetch

let NANGO = 'https://api.nango.dev'

// How Nango says a service is reached, as what a connection through it is:
// a sign-in its own app makes (a Nango-managed OAuth app), one with the
// person's own OAuth client, or a key. Nango hands back an access token for
// the first two, and a key is ours to keep. Any other way is left out.
let CONNECTS: Record<string, Listing['connects']> = {
  OAUTH2: 'signin',
  OAUTH2_CC: 'client',
  API_KEY: 'key',
  BASIC: 'key',
}

// Nango's own categories that say nothing of what a service is.
let UNSAID = new Set(['popular', 'other', 'mcp'])

// A credential's name as a field's: Nango's apiKey is api_key.
let snake = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, '')

// A field typed in the open, where its name and its label both say so.
let OPEN = /^(username|user|email|region|account|subdomain)$/

type Provider = {
  name: string
  display_name: string
  logo_url?: string
  categories?: string[]
  auth_mode?: string
  proxy?: { base_url?: string }
  docs?: string
  docs_connect?: string
  credentials?: Record<string, { title?: string }>
}

// Direct key pages where we know them. The broker also publishes guides
// about getting the credential, separately from its field labels.
let KEY_PAGES = new Map([
  ['resend', 'https://resend.com/api-keys'],
])

/** A Nango provider (GET /providers) as the listing it is, or none where
 * Nango hands back nothing a connection here can use: a sign-in needs an app
 * of Nango's own with the service, which only the providers `managed` names
 * have. Its hosts are its API's, none where the account names them
 * (`${connectionConfig.subdomain}`). */
export let listingOf = (
  p: Provider,
  managed: ReadonlySet<string>,
): Listing | undefined => {
  let connects = CONNECTS[p.auth_mode ?? '']
  if (!connects || !p.name || !p.display_name) return undefined
  if (connects == 'signin' && !managed.has(p.name)) return undefined
  let base = p.proxy?.base_url ?? ''
  let host = !base.includes('${') && URL.canParse(base)
    ? new URL(base).hostname
    : ''
  let given = connects == 'key' ? Object.entries(p.credentials ?? {}) : []
  let fields = given.map(([name, f]): Field => {
    let label = f.title || name
    let shown = OPEN.test(name) && !/key|secret|token|password/i.test(label)
    return { name: snake(name), label, ...shown ? { shown } : {} }
  })
  let keyGuide = connects == 'key'
    ? KEY_PAGES.get(p.name) || p.docs_connect || p.docs
    : undefined
  return {
    name: p.name,
    title: p.display_name,
    logo: p.logo_url ?? '',
    categories: (p.categories ?? []).filter((c) => !UNSAID.has(c)),
    hosts: host ? [host] : [],
    connects,
    ...fields.length > 1 ? { fields } : {},
    ...keyGuide ? { keyGuide } : {},
    ...p.categories?.includes('popular') ? { popular: true } : {},
  }
}

// Where a logo a broker names is also kept: Nango's CDN can answer a missing
// one with its web app's page, and cache that error for hours, so the same
// file in Nango's repository stands behind it.
let NANGO_LOGOS = 'https://app.nango.dev/images/template-logos/'
let MIRRORS: [from: string, to: string][] = [[
  NANGO_LOGOS,
  'https://raw.githubusercontent.com/NangoHQ/nango/master/packages/webapp/public/images/template-logos/',
]]

// These example services are pictured on public pages even on deployments
// with no broker catalog. Their artwork is available without broker access.
let EXAMPLE_LOGOS = new Set([
  'airtable',
  'calendly',
  'google-sheet',
  'hubspot',
  'mailchimp',
  'notion',
  'quickbooks',
])

export let exampleLogo = (name: string): string | undefined =>
  EXAMPLE_LOGOS.has(name) ? NANGO_LOGOS + name + '.svg' : undefined

// Where Nango says which providers it has an OAuth app of its own with: its
// guide's list, the one place it publishes them (its API says so only to its
// dashboard).
let DOCS = 'https://raw.githubusercontent.com/NangoHQ/nango/master/docs'
let MANAGED = `${DOCS}/guides/auth/overview.mdx`
let ANCHOR = 'apis-with-a-nango-managed-oauth-app'

/** The providers Nango's guide lists as having an OAuth app of Nango's own:
 * the last part of each integration's link in its list of them, written in
 * Markdown or as a component's `href`. */
/// managedIn('<a id="apis-with-a-nango-managed-oauth-app"></a>\n- [Gmail](/api-integrations/google-mail)\n- [Box](/integrations/all/box)\n</Accordion>\n- [Other](/x/other)') -> new Set(['google-mail', 'box'])
/// managedIn('<a id="apis-with-a-nango-managed-oauth-app"></a>\n<Accordion title="List (2)">\n- [Box](/api-integrations/box.mdx)\n<a href="/api-integrations/hubspot/">HubSpot</a>\n</Accordion>') -> new Set(['box', 'hubspot'])
export let managedIn = (guide: string): Set<string> => {
  let list = guide.split(ANCHOR)[1]
    ?.split('</Accordion>')[0] ?? ''
  return new Set(
    [...list.matchAll(/(?:\]\(|href=["'])([^)"'\s]*integrations\/[^)"'\s]+)/g)]
      .map((m) =>
        m[1].replace(/[#?].*$/, '').replace(/\/$/, '').replace(/\.mdx?$/, '')
          .split('/').at(-1)!
      ),
  )
}

/** Every address a listing's logo may be fetched from, its own first. */
/// logoSources('https://logos.example/hub.svg') -> ['https://logos.example/hub.svg']
export let logoSources = (at: string): string[] => [
  at,
  ...MIRRORS.filter(([from]) => at.startsWith(from))
    .map(([from, to]) => to + at.slice(from.length)),
]

let strs = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map(String)
    : typeof v == 'string'
    ? v.split(/[\s,]+/).filter(Boolean)
    : []

/** The snippet Nango's guide draws its list of managed apps from, by its
 * path in Nango's docs, where the guide imports the list rather than writing
 * it out; none where the list is written in the guide itself. */
/// listedIn('<a id="apis-with-a-nango-managed-oauth-app"></a>\n\nimport ManagedOAuthApps from "/snippets/generated/managed-oauth-apps.mdx"\n\n<ManagedOAuthApps />') -> '/snippets/generated/managed-oauth-apps.mdx'
/// listedIn('<a id="apis-with-a-nango-managed-oauth-app"></a>\n- [Gmail](/api-integrations/google-mail)') -> undefined
export let listedIn = (guide: string): string | undefined =>
  guide.split(ANCHOR)[1]
    ?.match(/^\s*import\s+\w+\s+from\s+["']([^"']+\.mdx)["']/m)?.[1]

// Nango's managed providers, from its guide, and from the snippet it imports
// its list from where it does; a guide that can't be read fails the catalog,
// so the list kept before stands.
let guide = async (fetcher: Fetch, observe?: Observe) => {
  let read = async (at: string) => {
    let res = await http(
      {
        service: 'nango docs',
        name: 'guide',
        replay: { kind: 'read' },
        attempts: 2,
      },
      (signal) => fetcher(at, { signal }),
      { observe, timeout: 30_000 },
    )
    if (!res.ok) throw new Error(`Nango's guide answered ${res.status}`)
    return res.text()
  }
  let text = await read(MANAGED)
  let snippet = listedIn(text)
  if (snippet) {
    let at = snippet.startsWith('/')
      ? DOCS + snippet
      : new URL(snippet, MANAGED).href
    text = `<a id="${ANCHOR}"></a>\n${await read(at)}`
  }
  let managed = managedIn(text)
  if (!managed.size) throw new Error("Nango's guide lists no managed app")
  return managed
}

let timedOut = (e: unknown) => e instanceof Error && e.name == 'TimeoutError'

/** Nango (nango.dev), reached with an environment's secret key. `observe`
 * hears how it answers (@yaks/outside). */
export let nango = (
  key: string,
  fetcher: Fetch = fetch,
  observe?: Observe,
): Broker => {
  // A request goes once. `read` marks one that changes nothing, asked a second
  // time where Nango failed or kept it waiting, within the same 30 seconds.
  // Asking for a grant is not one: Nango may spend a refresh token on it.
  let ask = (
    name: string,
    path: string,
    init: RequestInit = {},
    read = false,
  ): Promise<Record<string, unknown>> =>
    call(
      {
        service: 'nango',
        name,
        ...read ? { replay: { kind: 'read' }, attempts: 2 } : {},
        attemptTimeout: read ? 15_000 : 30_000,
        totalTimeout: 30_000,
        transient: ({ error }) =>
          !(error instanceof BrokerError) || passing(error.answered),
        retryDelay: ({ error }) =>
          error instanceof BrokerError && error.answered == 429 ? undefined : 0,
      },
      (signal) => sent(path, init, signal),
      { observe },
    ).catch((e) => {
      throw original(e)
    })
  let sent = async (path: string, init: RequestInit, signal: AbortSignal) => {
    let res = await fetcher(`${NANGO}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      redirect: 'manual',
      signal,
    }).catch((e) => {
      throw signal.aborted ? signal.reason : e
    })
    let body = await res.json().catch((e) => {
      // Headers can arrive while the body is still stuck. A partial reply
      // did not say that no sign-in finished.
      if (res.ok) {
        if (signal.aborted) throw signal.reason
        if (timedOut(e)) throw e
      }
      return {}
    }) as Record<string, unknown>
    if (!res.ok) {
      let error = body.error as Record<string, unknown> | string | undefined
      let said = typeof error == 'string'
        ? error
        : error?.message ?? error?.code
      let failure = new BrokerError(
        res.status,
        `Nango refused ${init.method ?? 'GET'} ${
          path.split('?')[0]
        }: ${res.status}${said ? ` ${said}` : ''}`,
      )
      // Retain only known correlation ID formats for upstream incident
      // lookups. Do not put the request, query, or headers in the tracker.
      if (res.status >= 500) {
        let ray = res.headers.get('cf-ray')
        let request = res.headers.get('x-request-id')
        if (ray && /^[0-9a-f]{16}(?:-[a-z]{3})?$/i.test(ray)) {
          Object.assign(failure, { upstreamRay: ray })
        }
        if (
          request &&
          /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(request)
        ) {
          Object.assign(failure, { upstreamRequest: request })
        }
      }
      throw failure
    }
    return body
  }
  let of = (integration: string) =>
    `provider_config_key=${encodeURIComponent(integration)}`
  let broker: Broker = {
    catalog: async () => {
      let [{ data }, managed] = await Promise.all([
        ask('providers', '/providers', {}, true) as Promise<
          { data?: Provider[] }
        >,
        guide(fetcher, observe),
      ])
      return (data ?? []).flatMap((p) => listingOf(p, managed) ?? [])
    },
    enable: async (integration, connects) => {
      let at = `/integrations/${encodeURIComponent(integration)}`
      try {
        await ask('integration', at, {}, true)
        return
      } catch (e) {
        if (!(e instanceof BrokerError && e.answered == 404)) throw e
      }
      // A sign-in goes through Nango's own app with the service; a client
      // of the person's own, or a key, is given when they connect.
      await ask('add integration', '/integrations', {
        method: 'POST',
        body: JSON.stringify({
          unique_key: integration,
          provider: integration,
          ...connects == 'signin'
            ? { credentials: { type: 'NANGO_MANAGED' } }
            : {},
        }),
      })
    },
    // Nango's link opens in any browser, so whoever follows it may not be
    // who began it. The session's tags name both the connection and the
    // beginner's address (Nango's `end_user_email`), and each connection made
    // through it carries them back.
    begin: async (integration, eid, began, scopes) => {
      let made = await ask('start sign-in', '/connect/sessions', {
        method: 'POST',
        body: JSON.stringify({
          tags: { end_user_id: eid, ...began ? { end_user_email: began } : {} },
          allowed_integrations: [integration],
          ...scopes?.length
            ? {
              integrations_config_defaults: {
                [integration]: {
                  connection_config: {
                    oauth_scopes_override: scopes.join(','),
                  },
                },
              },
            }
            : {},
        }),
      })
      let link = ((made.data ?? made) as Record<string, unknown>).connect_link
      if (typeof link != 'string') {
        throw new Error('Nango answered no connect link')
      }
      return link
    },
    grants: async (integration, eid) => {
      let q = new URLSearchParams({
        'tags[end_user_id]': eid,
        integrationId: integration,
      })
      let answer = await ask('sign-ins', `/connections?${q}`, {}, true)
      let { connections } = answer as {
        connections?: Record<string, unknown>[]
      }
      let tags = (c: Record<string, unknown>) =>
        (c.tags ?? {}) as Record<string, unknown>
      return (connections ?? [])
        .filter((c) =>
          c.provider_config_key == integration && tags(c).end_user_id == eid
        )
        .sort((a, b) => String(b.created).localeCompare(String(a.created)))
        .map((c) => {
          let began = tags(c).end_user_email
          return {
            id: String(c.connection_id),
            ...typeof began == 'string' ? { began: began.toLowerCase() } : {},
          }
        })
    },
    found: async (integration, eid) =>
      (await broker.grants(integration, eid))[0],
    grant: async (integration, id, fresh) => {
      let c = await ask(
        'grant',
        `/connections/${encodeURIComponent(id)}?${of(integration)}${
          fresh ? '&force_refresh=true' : ''
        }`,
      )
      let creds = (c.credentials ?? {}) as Record<string, unknown>
      let raw = (creds.raw ?? {}) as Record<string, unknown>
      if (typeof creds.access_token != 'string') {
        throw new Error(`Nango holds no access token for ${integration}`)
      }
      let at = Date.parse(String(creds.expires_at ?? ''))
      let config = {
        ...c.metadata as Record<string, unknown> ?? {},
        ...c.connection_config as Record<string, unknown> ?? {},
      }
      let account = [config.emailAddress, config.email]
        .find((a) => typeof a == 'string' && a.includes('@')) as
          | string
          | undefined
      return {
        access_token: creds.access_token,
        ...isNaN(at) ? {} : { expires_at: at },
        ...raw.scope ? { scopes: strs(raw.scope) } : {},
        ...typeof raw.id_token == 'string' ? { id_token: raw.id_token } : {},
        ...account ? { account: account.toLowerCase() } : {},
      }
    },
    forget: async (integration, id) => {
      try {
        await ask(
          'forget',
          `/connections/${encodeURIComponent(id)}?${of(integration)}`,
          { method: 'DELETE' },
        )
      } catch (e) {
        if (!(e instanceof BrokerError && e.answered == 404)) throw e
      }
    },
  }
  return broker
}

/** The brokers this package implements, by the name an integration gives. */
export let BROKERS: Record<
  string,
  (key: string, f?: Fetch, observe?: Observe) => Broker
> = {
  nango,
}

// The name a broker's key is kept under among the graph's secrets.
export let brokerSecret = (name: string) => `broker ${name}`

/** The bundle that keeps a broker's key: the vault holds it, and the graph
 * its handle. */
export let brokerKey = (name: string, key: string): Bundle =>
  sealed(brokerSecret(name), key)

/** The broker named `name`, ready to ask, once its key is kept; none while it
 * is not, or for a name this package does not implement. */
export let brokerOf = async (
  vault: Vault,
  name: string,
  fetcher?: Fetch,
  observe?: Observe,
): Promise<Broker | undefined> => {
  let make = BROKERS[name]
  if (!make) return undefined
  let key = await reveal(vault, brokerSecret(name), { env: () => undefined })
  return key ? make(key, fetcher, observe) : undefined
}
