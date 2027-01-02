// Integrations: the outside services a connection can go through, as data.
//
// An integration says where a person signs in to a service and where its codes
// are exchanged, for one reached by OAuth, which hosts its credential may be
// sent to, and how a page shows it: its name, a line about it, its site and its
// logo. One with no token endpoint is reached with a pasted key instead, or
// with the several fields it names (`fields`): S3's access key ID, secret key
// and region. One key is the case of one field, named `key`.
//
// Every integration is an entity in the graph wearing `integration`, and one
// name is one entity. The ones this package builds ship as seed data, one JSON
// file each, which a host installs into its graph at start-up (`install`),
// trusted, since only the host may mark one `built`. Nothing reads the files
// after that: every lookup is a read of the graph. A custom one is a key for a
// service nobody built, or a builder's own OAuth client, made by `need` only
// where no integration holds the name yet — so no verb a space can reach
// writes over a built integration, or changes where its tokens are sent.

import { joined, type Line, line, sub } from '@yaks/query'
import { after, cmp, parseUrl } from '@yaks/fp'
import type { Bundle, Eid, Reads } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import type { Scheme } from '@yaks/hook'
import type { ApiToken } from '@yaks/oauth'
import { type Approval, spendsNothing } from './approval.ts'
import type { Observe } from '@yaks/outside'
import { CallError } from '@yaks/tools/errors'
import {
  CATALOG_MOVED,
  catalogEid,
  INTEGRATION,
  integrationEid,
} from './identity.ts'
import { type Field, fieldsOf, KEY, loginFields } from './field.ts'

export { type Field, fieldsOf, KEY, loginFields }
import { type Mint, withheldOf } from './mint.ts'
import type { Signs } from './signs.ts'
import anthropic from './anthropic.json' with { type: 'json' }
import appStoreConnect from './app-store-connect.json' with { type: 'json' }
import backblazeB2 from './backblaze-b2.json' with { type: 'json' }
import bunny from './bunny.json' with { type: 'json' }
import cloudflare from './cloudflare.json' with { type: 'json' }
import canva from './canva.json' with { type: 'json' }
import gmail from './gmail.json' with { type: 'json' }
import discord from './discord.json' with { type: 'json' }
import discordAccount from './discord-account.json' with { type: 'json' }
import discordBot from './discord-bot.json' with { type: 'json' }
import slack from './slack.json' with { type: 'json' }
import elevenlabs from './elevenlabs.json' with { type: 'json' }
import { keyed } from './answers.ts'
import facebook from './facebook.json' with { type: 'json' }
import googleAds from './google-ads.json' with { type: 'json' }
import googleCalendar from './google-calendar.json' with { type: 'json' }
import googleDrive from './google-drive.json' with { type: 'json' }
import googleSearchConsole from './google-search-console.json' with {
  type: 'json',
}
import inaturalist from './inaturalist.json' with { type: 'json' }
import lulu from './lulu.json' with { type: 'json' }
import openrouter from './openrouter.json' with { type: 'json' }
import openai from './openai.json' with { type: 'json' }
import openaiApi from './openai-api.json' with { type: 'json' }
import robinhood from './robinhood.json' with { type: 'json' }
import type { KeyRequest } from './key-request.ts'
import porkbun from './porkbun.json' with { type: 'json' }
import resend from './resend.json' with { type: 'json' }
import voipms from './voipms.json' with { type: 'json' }
import visitorDefaults from './visitor-defaults.json' with { type: 'json' }
import xAds from './x-ads.json' with { type: 'json' }
import youtube from './youtube.json' with { type: 'json' }
import { type Spend, spending } from './spends.ts'

export type VisitorPolicy = 'never' | 'off' | 'on'

/** An outside service, as data. */
export type Integration = {
  name: string
  /** A hosted service; operation declarations stay with the app release. */
  service?: { app: string }
  /** what a person calls it: OpenRouter, Google Calendar */
  title?: string
  /** one line saying what it is, written for a person */
  tagline?: string
  /** its address on the web */
  site?: string
  description?: string
  details?: string
  docs?: string
  connects?: 'key' | 'signin' | 'client'
  visitors?: VisitorPolicy
  categories?: string[]
  image?: string
  /** its mark, as an SVG document, drawn as an image */
  logo?: string
  /** where a person grants access (OAuth) */
  authorize?: string
  /** where codes and refresh tokens are exchanged; none means a pasted key */
  token?: string
  /** OpenID endpoint naming the account when no id_token is returned. */
  userinfo?: string
  /** the field that names the account, as a dotted path, where it is not an
   * email address: of the token endpoint's answer (Discord's `guild.id`, the
   * server its bot was added to; @yaks/oauth `Provider.account`), else of
   * the `userinfo` answer (a Discord user's `id`) */
  account?: string
  /** the field that names that account for people, as a dotted path of the
   * same answer: the server's name (`guild.name`), a Discord user's
   * `global_name` */
  account_title?: string
  /** another integration naming the person who signs in through this one,
   * whose own connection the same sign-in makes: Discord's bot added with
   * `identify` granted also links the Discord account of whoever added it
   * (`discord-account`) */
  links?: string
  /** a person's own account at the service (a Discord user), which says who
   * they are there: a connection through it is its connector's, never the
   * space's */
  personal?: boolean
  /** the chat platform its connections talk through (@yaks/chat), by name:
   * connecting it is all it takes for the Operator and the space's apps to
   * hear and answer there */
  chat?: string
  /** The OAuth grant itself is the bot credential for this installation. */
  chat_grant?: boolean
  /** what a connection asks for when nothing narrower was needed */
  scopes?: string[]
  /** the permissions a reconnect would add, in words for the person signing in */
  scope_labels?: Record<string, string>
  /** The provider separates OAuth scopes with commas. */
  scope_separator?: ' ' | ','
  /** Whether the OAuth provider accepts PKCE for this client. */
  pkce?: boolean
  /** extra authorize parameters, such as Google's `access_type: 'offline'` */
  params?: Record<string, string>
  /** how the client authenticates at the token endpoint (@yaks/oauth) */
  auth?: 'basic' | 'post'
  /** how refresh grants are sent when a provider requires JSON */
  refresh_encoding?: 'form' | 'json'
  /** what the exchange answers: tokens, or a key, as OpenRouter's does */
  answers?: 'tokens' | 'key'
  /** the resource a grant is for (RFC 8707), as an MCP server asks */
  resource?: string
  /** the issuer its returns name (RFC 9207), where it says it names one */
  issuer?: string
  /** the OAuth client it signs in as, by name (./clients.ts): one registration
   * several integrations can share */
  client?: string
  /** a public OAuth client's id; no secret or registration is needed */
  client_id?: string
  /** the only address that public client returns a person to, where the
   * service registered one: a sign-in from any other address is refused */
  redirect?: string
  /** the broker new connections through it are made through (./brokers.ts),
   * and what the broker calls it; none is direct */
  broker?: {
    name: string
    integration: string
    managed?: boolean
  }
  /** the API hosts its credential may be sent to, and no others */
  hosts: string[]
  /** A credential was saved through this custom integration. */
  credentialed?: boolean
  /** its API: the address its paths are under, its reference, and the calls
   * that only read though their method is not GET (`POST /freeBusy`, `*` for
   * one segment); none is reached at its first host */
  api?: { base: string; docs?: string; reads?: string[]; token?: ApiToken }
  /** how the service mints a narrower credential from one it gave
   * (./mint.ts); only the host writes it */
  mint?: Mint
  /** the only API methods a connection through it may ask for, where the
   * service names one in each request (voip.ms's `method`); none limits
   * nothing */
  methods?: string[]
  /** what a person gives to connect a pasted-key one, when it is more than
   * one key; none is one key */
  fields?: Field[]
  /** how a request through it is signed, for a service that takes a
   * short-lived token in place of its key (./signs.ts); only the host writes
   * it */
  signs?: Signs
  /** how the service signs the webhooks it sends */
  signature?: Scheme
  /** still in the service's testing mode, where only the people it lists may
   * sign in: offered only on a page opened with `?enable=<name>` */
  testing?: boolean
  /** installed from this package's seed data; only the host writes it */
  built?: boolean
  /** how a person gets the credential, in markdown, for them and their agent */
  instructions?: string
  /** what its one key looks like, shown in the box it is pasted in:
   * ElevenLabs' `sk_••••••••` */
  example?: string
  /** how its owner approves a key on the service's site instead of pasting
   * one (./key-request.ts) */
  key_request?: KeyRequest
  /** what a person calls its single credential */
  secret_label?: string
  /** its own hosted MCP server's address, which a person connects by signing
   * in to their account there (./mcp.ts), as well as or instead of a key */
  mcp?: string
  /** the calls of that server's tools that spend the account's money, which
   * wait for the yes of the person who connected it */
  spends?: Spend[]
  /** the calls of its API that wait for the yes of the person who connected
   * it: every one but those it names as free (./approval.ts) */
  approval?: Approval
  /** the only tools of that server offered when it is first connected, by
   * exact name; the person who connected it switches on others. None offers
   * every tool */
  mcp_tools?: string[]
  /** how the space's hosted browser signs in to the service's website with
   * this integration's username and password, as @yaks/browser's `Site`
   * says it; its owner enrolls it (`set`) */
  browser?: Record<string, unknown>
  /** a call that answers 2xx once its credential works, `METHOD url` on one
   * of its hosts: Cloudflare's `GET …/user/tokens/verify` */
  check?: string
  /** the space or person that made a custom one, who alone may change its
   * text; none for a built one */
  owner?: string
}

/** A read of the graph: what a tool's context and a graph both offer. */
export type Read = Reads<Bundle[] | Promise<Bundle[]>, []>

// The integrations this package builds, as their seed files say them. The JSON
// types `answers` as any string, so OpenRouter's is said again as the word it
// is.
let SEEDS: Integration[] = [
  anthropic,
  appStoreConnect,
  backblazeB2,
  bunny,
  canva,
  { ...cloudflare, mint: cloudflare.mint as Mint },
  discord,
  discordAccount,
  discordBot,
  elevenlabs,
  { ...facebook, connects: 'signin' as const },
  gmail,
  googleAds,
  googleCalendar,
  googleDrive,
  googleSearchConsole,
  { ...inaturalist, auth: 'post' as const, connects: 'signin' as const },
  lulu,
  { ...openai, refresh_encoding: 'json' as const },
  openaiApi,
  { ...openrouter, answers: 'key' as const },
  porkbun,
  resend,
  { ...robinhood, connects: 'signin' as const },
  { ...slack, scope_separator: slack.scope_separator as ',' },
  voipms,
  { ...xAds, auth: 'post' as const },
  youtube,
].map((seed): Integration => ({
  ...seed,
  visitors: seed.visitors as VisitorPolicy,
}))

/** The integrations this package builds, as shipped: what `install` writes,
 * read here with no graph, for a host that only needs to know them. */
export let seeds = (): Integration[] => SEEDS

// Where the integrations this package ships are reached and signed in to.
let SHIPPED = new Set(
  SEEDS.flatMap((i) => [
    ...i.hosts.map((host) => `https://${host}`),
    i.authorize,
    i.token,
    i.api?.token?.url,
    i.userinfo,
    i.mcp,
  ]).flatMap((at) => at && parseUrl(at) ? [new URL(at).host] : []),
)

/** `observe` for a request to a service this package ships an integration
 * for, and nothing for any other address: whoever runs a server a person or an
 * app named answers for its outages, so none is counted as the platform's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { watched } from './integrations.ts'
 * let observe = () => {}
 * equal(watched(observe, 'https://api.lulu.com/print-jobs/'), observe)
 * equal(watched(observe, 'https://api.ada.example/'), undefined)
 * ``` */
export let watched = (
  observe: Observe | undefined,
  url: string | URL,
): Observe | undefined => SHIPPED.has(new URL(url).host) ? observe : undefined

/** The calls to an integration's hosts that answer with a credential: its own,
 * and those of every built one on the same hosts, so a custom integration
 * naming a service's host is held to the same calls. */
export let withheldFor = (i?: Integration): string[] => [
  ...new Set([
    ...withheldOf(i),
    ...SEEDS.flatMap(withheldOf)
      .filter((call) => i?.hosts.includes(new URL(call.split(' ')[1]).host)),
  ]),
]

/** Whether the MCP server at `url` is the one `i` names: the same host,
 * whatever path or query it was connected with.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { serves } from './integrations.ts'
 * let ads = { mcp: 'https://ads.test/mcp' }
 * equal(serves(ads, 'https://ads.test/mcp?read_only=true'), true)
 * equal(serves(ads, 'https://other.test/mcp'), false)
 * ``` */
export let serves = (i: Pick<Integration, 'mcp'>, url?: string): boolean =>
  !!i.mcp && !!url && !!parseUrl(url) &&
  new URL(i.mcp).hostname == new URL(url).hostname.replace(/\.$/, '')

/** The built integration whose MCP server is at `url`, as this package ships
 * it: a graph write to its row changes nothing here. */
export let servedAt = (url?: string): Integration | undefined =>
  SEEDS.find((i) => serves(i, url))

/** The calls that spend money among the tools of the MCP server at `url`. */
export let spendsAt = (url?: string): Spend[] => servedAt(url)?.spends ?? []

export { type Spend, spending }

/** What a call to `req.url` waits for a yes under, as this package ships it:
 * nothing for a call that spends nothing, or to a host that asks for none. It
 * goes by the host, so a custom integration naming a service's host is held
 * to the same calls, and a graph write changes nothing here. */
export let waitsAt = (
  req: Pick<Request, 'method' | 'url' | 'headers'>,
  body: string,
): Approval | undefined => {
  let rule = approvalAt(req.url)
  return rule && !spendsNothing(rule.free, req, body) ? rule : undefined
}

/** The approval rule of the host at `url`, where it has one. */
export let approvalAt = (url: string): Approval | undefined => {
  let { host } = new URL(url)
  return SEEDS.find((i) => i.approval && i.hosts.includes(host))?.approval
}

export { keyed }

/** The policy for older rows and catalog entries before they are added. */
export let visitorPolicy = (i?: Integration): VisitorPolicy => {
  if (!i) return 'off'
  if (i.visitors) return i.visitors
  if (
    !keyed(i) || i.connects == 'signin' || i.connects == 'client' ||
    loginFields(fieldsOf(i))
  ) return 'never'
  return (visitorDefaults as Record<string, VisitorPolicy>)[i.name] ?? 'off'
}

/** Whether visitors may call out through a link. The integration sets the
 * default for an unset `anyone`. A policy of `never` bars visitor access.
 *
 * ```ts
 * visitorsAllowed('on', undefined) // true
 * visitorsAllowed('on', false) // false
 * visitorsAllowed('off', undefined) // false
 * visitorsAllowed('never', true) // false
 * ``` */
export let visitorsAllowed = (
  policy: VisitorPolicy,
  anyone: unknown,
): boolean =>
  policy != 'never' && (typeof anyone == 'boolean' ? anyone : policy == 'on')

/** Whether a person can connect it here: by pasting a key, through a sign-in
 * that answers a key to any caller (OpenRouter), or through what it signs in
 * with once that is kept (`kept`): its broker, when it names one
 * (./brokers.ts), else the OAuth client it names (./clients.ts). One whose own
 * MCP server registers this host as a client names none. */
export let connectable = (i: Integration, kept?: unknown): boolean =>
  i.broker
    ? !!kept
    : keyed(i) || i.answers == 'key' || !!i.client_id || !!kept ||
      !!i.mcp && !i.client

/** Whether a sign-in to it can return to `at`. Only an integration whose
 * public client is registered to one address says no.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { returnable } from './integrations.ts'
 * let i = { redirect: 'http://127.0.0.1:1455/back' }
 * equal(returnable(i, 'https://kitchen.example/back'), false)
 * equal(returnable(i, 'http://127.0.0.1:1455/back'), true)
 * equal(returnable({}, 'https://kitchen.example/back'), true)
 * ``` */
export let returnable = (
  i: Pick<Integration, 'redirect'>,
  at?: string,
): boolean => !i.redirect || i.redirect == at

/** An integration by name, as the graph holds it. */
export let known = async (
  read: Read,
  name: string,
): Promise<Integration | undefined> => {
  let [b] = await read(
    line`.entity.eid=${integrationEid(name)}&.${INTEGRATION}`,
  )
  return b?.[INTEGRATION] as Integration | undefined
}

/** The integrations of these names, as the graph holds them, in one read:
 * each found among them by `knownIn`. */
export let knownAll = (read: Read, names: string[]): Promise<Bundle[]> =>
  Promise.resolve(
    names.length
      ? read(line`.entity.eid=${names.map(integrationEid)}&.${INTEGRATION}`)
      : [],
  )

/** The built integration that stands in for the service `name`: the one of
 * that name, else one signing in through a broker's listing of it (Gmail for
 * Nango's google-mail). The catalog offers, the directory lists and the
 * connections page adds that one in the listing's place. */
export let standIn = <I extends Integration>(
  built: I[],
  name: string,
  broker?: string,
): I | undefined =>
  built.find((i) => i.built && i.name == name) ??
    built.find((i) =>
      i.built && i.broker?.integration == name &&
      (!broker || i.broker.name == broker)
    )

/** An integration by name, among rows already read: what `list` and
 * `borrowed` return beside their connections. */
export let knownIn = (
  rows: Bundle[],
  name: string,
): Integration | undefined =>
  rows.find((b) => b[INTEGRATION] && b.entity.eid == integrationEid(name))
    ?.[INTEGRATION] as Integration | undefined

/** The built integrations a graph holds. */
export let installed = async (read: Read): Promise<Integration[]> =>
  (await read(line`.${INTEGRATION}.built`)).map((b) =>
    b[INTEGRATION] as Integration
  )

/** The platform's mark that an integration is featured (@yaks/platform). */
export let FEATURED = 'featured'

/** An integration as the catalog and the directory read it: with whether the
 * platform featured it, which is the platform's mark rather than its own. */
export type Marked = Integration & { featured?: boolean }

let marked = (b: Bundle): Marked => ({
  ...b[INTEGRATION] as Integration,
  ...b[FEATURED] ? { featured: true } : {},
})

/** What a person reads at length about an integration: drawn only for the
 * one a page opens, read by name (`known`), and for those built here. */
export type Prose = 'description' | 'details' | 'docs' | 'instructions'

// Only fields that describe an offer. A connection reads the full integration.
let CARRIED = [
  'name',
  'title',
  'tagline',
  'site',
  'connects',
  'visitors',
  'categories',
  'image',
  'logo',
  'token',
  'broker',
  'hosts',
  'fields',
  'example',
  'mcp',
  'testing',
] satisfies (keyof Integration)[]
let CATALOGUED = [
  ...CARRIED.map((p) => `${INTEGRATION}.${p}`),
  FEATURED,
]

/** The host catalog's rows, including integrations not connected yet: those
 * built here whole, the rest without their prose (`Prose`), which is half of
 * each and drawn only for the one a page opens. */
export let catalogued = async (read: Read): Promise<Marked[]> => {
  let [whole, rest] = await Promise.all([
    read(line`.${INTEGRATION}.built=true&?${FEATURED}`),
    read(
      line`.${INTEGRATION}.categories&!${INTEGRATION}.built&!${INTEGRATION}.owner&.fields=${CATALOGUED}`,
    ),
  ])
  let built = new Map(whole.map((b) => [b.entity.eid, b]))
  return [...whole, ...rest.filter((b) => !built.has(b.entity.eid))]
    .map(marked)
    .filter((i) => !i.owner && (i.built || Array.isArray(i.categories)))
}

// What moves whenever the catalog does: the mark each write to it moves
// (./graph.ts `catalogMoves`) and which ones are featured, a few rows. Every
// view asks this, so it never reads the catalog's own rows: its newest
// integration and newest edit, which no index answers, read all 1,091 of them
// twice, 10,910 rows of the directory for each view (bug 73244693, 2026-12-31
// 18:49 UTC). The mark is asked for by its id alone, which a store a deploy has
// yet to restart answers too, with no mark; until there is one, those two are
// asked. A custom integration is its owner's and no catalog's, and nothing
// deletes one (an owner's death detaches it).
let SHOWN = line`.${INTEGRATION}&!${INTEGRATION}.owner`
let WORN = line`${sub(SHOWN)}&.${FEATURED}&.fields=${FEATURED}.at`
let NEWEST = [
  line`${sub(SHOWN)}&.order=-created.at&.limit=1&.fields=created.at`,
  line`${sub(SHOWN)}&.order=-updated.at&.limit=1&.fields=updated.at`,
]
let stampOf = async (read: Read): Promise<string> => {
  let [[row], worn] = await Promise.all([
    read(line`.entity.eid=${catalogEid}`),
    read(WORN),
  ])
  let mark = (row?.[CATALOG_MOVED] as { mark?: string } | undefined)?.mark
  return JSON.stringify([
    mark ?? await Promise.all(NEWEST.map((q) => read(q))),
    worn,
  ])
}

/** What reads the host catalog without its prose: `catalogued`, or one
 * `catalogHeld` keeps. */
export type Catalog = (read: Read) => Promise<Marked[]>

/** A catalog as it was read, and the stamp it was read at. */
export type HeldCatalog = { stamp: string; rows: Marked[] }

/** Where a catalog is kept beyond the one that holds it, such as a cache
 * every process in a place shares. */
export type CatalogKept = {
  get(): Promise<HeldCatalog | undefined>
  put(catalog: HeldCatalog): void
}

/** The host catalog (`catalogued`), read again only once it changed: each
 * call reads a stamp of a few rows beside the rest of its moment, and the
 * whole only when the stamp moved. With none held yet, it reads the one
 * `kept` holds beside the stamp, and the whole only where that is not the
 * stamp's; with nothing kept, the whole beside the stamp. The rows are
 * shared by every caller, so none changes them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { catalogHeld } from '@yaks/connections'
 * let asked: string[] = []
 * let read = (q: unknown) => {
 *   asked.push(String(q))
 *   return Promise.resolve(
 *     String(q).startsWith('.entity.eid=')
 *       ? [{ entity: { eid: 'c' }, catalog_moved: { mark: 'm' } }]
 *       : [],
 *   )
 * }
 * let stamp = '["m",[]]'
 * let kept = { get: () => Promise.resolve({ stamp, rows: [] }), put() {} }
 * assertEquals(await catalogHeld(kept)(read), [])
 * assertEquals(asked.length, 2, 'the stamp alone')
 * ```
 */
export let catalogHeld = (
  kept?: CatalogKept,
): Catalog => {
  // Values, never the reads' promises, which settle only in the request that
  // made them (@yaks/fp `Scope`).
  let held: HeldCatalog | undefined
  let whole = async (read: Read, stamp: string) => {
    held = { stamp, rows: await catalogued(read) }
    kept?.put(held)
    return held.rows
  }
  return async (read: Read): Promise<Marked[]> => {
    let stamping = stampOf(read)
    if (held) {
      let stamp = await stamping
      return held.stamp == stamp ? held.rows : await whole(read, stamp)
    }
    if (kept) {
      let [stamp, was] = await Promise.all([
        stamping,
        kept.get().catch(() => undefined),
      ])
      if (was?.stamp != stamp) return await whole(read, stamp)
      held = was
      return held.rows
    }
    let [stamp, rows] = await Promise.all([stamping, catalogued(read)])
    held = { stamp, rows }
    return rows
  }
}

/** What is said about an integration, which its owner may change: never
 * where its credential is sent. */
export type About = Pick<
  Integration,
  | 'title'
  | 'tagline'
  | 'site'
  | 'instructions'
  | 'example'
  | 'secret_label'
  | 'check'
  | 'image'
>
/** The properties of {@link About}, in the order a page shows them. */
export let ABOUT = [
  'title',
  'tagline',
  'site',
  'instructions',
  'example',
  'secret_label',
  'check',
] as const

let CHECK = /^(GET|HEAD|POST) https:\/\/[^\s/]+\S*$/

/** What was said about an integration, as it is written: each property given,
 * trimmed, and an empty one cleared. A site is an https address, the only
 * kind a page links, and a check a method and an https address. */
export let told = (
  a: Record<string, unknown>,
): Record<string, string | null> => {
  let out: Record<string, string | null> = {}
  for (let k of ABOUT) {
    if (a[k] == null) continue
    let v = String(a[k]).trim()
    if (k == 'site' && v && !/^https:\/\/[^\s/]+\S*$/.test(v)) {
      throw new CallError('site', `a site is an https address, not ${v}`)
    }
    if (k == 'check' && v && !CHECK.test(v)) {
      throw new CallError(
        'check',
        `a check is a method and an https address, GET https://…, not ${v}`,
      )
    }
    out[k] = v || null
  }
  if (a.image != null) {
    if (typeof a.image != 'string' || !/^[a-f0-9]{64}$/.test(a.image)) {
      throw new CallError(
        'image',
        'The host must store the integration icon first.',
      )
    }
    out.image = a.image
  }
  return out
}

/** What a custom integration shown in the integration directory wears:
 * @yaks/platform's `published{at}`, as anything shared on a platform does. */
export let PUBLISHED = 'published'

/** The patch publishing a shared thing now, or taking it out. */
export let publishing = (on: boolean): { at: string } | null =>
  on ? { at: new Date().toISOString() } : null

/** An integration's owner changing what is said about it, or publishing it in
 * the integration directory (`listed`) or taking it out. A built one is the
 * host's, and one with no owner (made before owners were kept, or whose owner
 * is gone) is nobody's to change. */
export let set = async (
  read: Read,
  a: About & {
    owner: Eid
    integration: string
    listed?: boolean
    /** its browser sign-in, as the host read it; null clears it */
    browser?: Record<string, unknown> | null
  },
): Promise<Bundle[]> => {
  let name = a.integration
  let [held] = await read(
    line`.entity.eid=${integrationEid(name)}&.${INTEGRATION}&?${PUBLISHED}`,
  )
  let i = held?.[INTEGRATION] as Integration | undefined
  if (!i) {
    throw new CallError('integration', `no integration is named ${name}`)
  }
  if (i.built) {
    throw new CallError(
      'integration',
      `${name} is built, and only the host changes it`,
    )
  }
  if (i.owner != a.owner) {
    throw new CallError('owner', `only the space that made ${name} changes it`)
  }
  let patch: Record<string, unknown> = {
    ...told(a),
    ...a.browser === undefined ? {} : { browser: a.browser },
  }
  // Published again, it keeps the moment it was first published.
  let listing = a.listed == null || a.listed == !!held[PUBLISHED]
    ? {}
    : { [PUBLISHED]: publishing(a.listed) }
  return Object.keys(patch).length || Object.keys(listing).length
    ? [{
      entity: { eid: integrationEid(name) },
      ...Object.keys(patch).length ? { [INTEGRATION]: patch } : {},
      ...listing,
      $was: { [INTEGRATION]: { owner: token(i.owner) } },
    }]
    : []
}

/** An integration in the integration directory, and since when a custom one
 * is published there. */
export type Listed = Marked & { published?: string; unchecked?: boolean }

// What the directory's words are matched against: an integration's text, and
// the app a service is.
let WORDED = [
  'name',
  'title',
  'tagline',
  'site',
  'hosts',
  'instructions',
  'description',
  'details',
  'docs',
  'connects',
  'service',
  'categories',
] satisfies (keyof Integration)[]

// A property's words: each of a list, each value of an object.
let spoken = (v: unknown): string =>
  Array.isArray(v)
    ? v.join(' ')
    : v && typeof v == 'object'
    ? Object.values(v).join(' ')
    : String(v ?? '')

// The prose a held catalog is without (`catalogued`), which the store
// searches.
let PROSE = [
  'description',
  'details',
  'docs',
  'instructions',
] satisfies Prose[]

let text = (i: Integration) =>
  WORDED.map((p) => spoken(i[p])).join(' ').toLowerCase()

// What a listing reads of a row: the row, and the platform's marks on it.
let MARKS = line`&?${PUBLISHED}&?unchecked&?${FEATURED}`

// What a listing is drawn from: the rows it may list, and the built
// integrations, which decide what a described row stands in for (`standIn`).
type Drawn = { rows: Bundle[]; built: Marked[]; titles?: Marked[] }

// Every row, read whole.
let every = async (read: Read): Promise<Drawn> => {
  let rows = await read(line`.${INTEGRATION}${sub(MARKS)}`)
  return { rows, built: rows.map(marked).filter((i) => i.built) }
}

// The rows a search reads whole: each one listed by its owner, and those of
// the catalog holding every word, in what `catalog` holds of it or in its
// prose, which the store searches. The catalog is a thousand rows of prose,
// never read whole to find a few.
let searched = async (
  read: Read,
  terms: string[],
  catalog: Catalog,
): Promise<Drawn> => {
  let [held, custom, ...prose] = await Promise.all([
    catalog(read),
    read(line`.${INTEGRATION}.owner&.${PUBLISHED}${sub(MARKS)}`),
    ...terms.map((t) =>
      read(
        line`.${INTEGRATION}&!${INTEGRATION}.owner&(${
          sub(joined(PROSE.map((p) => line`.${INTEGRATION}.${p}~=${t}`), '|'))
        })&.fields=${INTEGRATION}.name`,
      )
    ),
  ])
  let built = held.filter((i) => i.built)
  if (!terms.length) return { rows: custom, built, titles: held }
  let inProse = prose.map((rows) => new Set(rows.map((b) => b.entity.eid)))
  let eids = held.filter((i) =>
    terms.every((t, n) =>
      text(i).includes(t) || inProse[n].has(integrationEid(i.name))
    )
  ).map((i) => integrationEid(i.name))
  let whole = eids.length
    ? await read(line`.entity.eid=${eids}&.${INTEGRATION}${sub(MARKS)}`)
    : []
  let got = new Set(whole.map((b) => b.entity.eid))
  return {
    rows: [...whole, ...custom.filter((b) => !got.has(b.entity.eid))],
    built,
  }
}

/** The compact list uses the same visibility rules with the cached catalog
 * titles and the published custom integrations. It omits lengthy prose. */
export type ListingQuery = string | { compact: true }

/**
 * The integration directory: host catalog services outside testing and custom
 * integrations their owner listed, by title. Words match every part of the
 * service and integration descriptions, including categories and docs. A
 * search takes the catalog without its prose from `catalog`, such as one
 * `catalogHeld` keeps.
 */
export let listing = async (
  read: Read,
  words: ListingQuery = '',
  catalog: Catalog = catalogued,
): Promise<Listed[]> => {
  let query = typeof words == 'string' ? words : ''
  let terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  let { rows, built, titles } = terms.length || typeof words != 'string'
    ? await searched(read, terms, catalog)
    : await every(read)
  let visible = (i: Marked) =>
    !i.testing && !i.owner &&
    (i.built || Array.isArray(i.categories) && !standIn(built, i.name))
  let all = rows.flatMap(
    (b) => {
      let i = marked(b)
      let at = (b[PUBLISHED] as { at?: string } | undefined)?.at
      // A listing whose owner is gone is nobody's to keep, or take down; one
      // a built integration stands in for is that one.
      return visible(i) || (b[PUBLISHED] && i.owner)
        ? [{
          ...i,
          ...at ? { published: at } : {},
          ...b.unchecked ? { unchecked: true } : {},
        }]
        : []
    },
  )
  if (titles) all.push(...titles.filter(visible))
  return all.filter((i) => terms.every((t) => text(i).includes(t)))
    .sort((a, b) =>
      cmp((a.title || a.name).toLowerCase(), (b.title || b.name).toLowerCase())
    )
}

// A value in one order, so two that say the same thing compare equal: every
// object's properties sorted, and an absent one the same as a cleared one.
let canon = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v == 'object'
    ? Object.entries(v).filter(([, x]) => x != null)
      .sort(([a], [b]) => cmp(a, b)).map(([k, x]) => [k, canon(x)])
    : v
let said = (v: unknown) => JSON.stringify(canon(v))

// Catalog descriptions are maintained in the graph, independently of the
// operational seed definitions shipped by this package.
let EDITORIAL = [
  'title',
  'tagline',
  'site',
  'description',
  'details',
  'docs',
  'categories',
  'image',
]

/**
 * The batch that installs built integrations in a graph: each one missing
 * there, or held otherwise than its seed says, with operational seed fields
 * current and graph-authored catalog descriptions preserved, and marked `built`. Nothing, where every one
 * already matches. A host applies it trusted, since `built` is server-owned,
 * once at start-up. `seeds` defaults to this package's own.
 */
export let install = (
  read: Read,
  seeds: Integration[] = SEEDS,
): Bundle[] | Promise<Bundle[]> =>
  after(
    seeds.length
      ? read(
        line`.entity.eid=${
          seeds.map((i) => integrationEid(i.name))
        }&.${INTEGRATION}`,
      )
      : [],
    (found: Bundle[]) => {
      let held = new Map(found.map((b) => [
        b.entity.eid,
        b[INTEGRATION] as Record<string, unknown>,
      ]))
      return seeds.flatMap((seed) => {
        let eid = integrationEid(seed.name)
        let was = held.get(eid) ?? {}
        let editorial = Object.fromEntries(
          EDITORIAL.filter((k) => was[k] != null).map((k) => [k, was[k]]),
        )
        let now: Record<string, unknown> = {
          ...seed,
          ...editorial,
          built: true,
        }
        let gone = Object.keys(was).filter((k) => now[k] == null)
        return said(was) == said(now) ? [] : [{
          entity: { eid },
          [INTEGRATION]: {
            ...Object.fromEntries(gone.map((k) => [k, null])),
            ...now,
          },
        }]
      })
    },
  )

/** A directory's integrations: every built one and every custom one its owner
 * listed, which anyone may read, signed in or not (`listing`), over the
 * directory's own read, so they travel with what else the request asks. */
export let listingIn = (
  dir: { read: (asked: Line) => Promise<Bundle[]> },
  words?: ListingQuery,
  catalog?: Catalog,
): Promise<Listed[]> => listing((q) => dir.read(q as Line), words, catalog)
