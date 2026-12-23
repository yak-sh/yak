import type { Env } from './env.ts'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import { builtIn, roleLevel } from '@yaks/member'
import {
  ABOUT,
  LIVE,
  pageLine,
  type Roster,
  SPACE_ABOUT,
  SPACE_PARTS,
} from '@yaks/platform/directory-route'
export { APP_PARTS, SPACE_PARTS } from '@yaks/platform/directory-route'
import type {
  Answer as TransferAnswer,
  Offer as TransferOffer,
} from '@yaks/platform/app-transfer'
import type {
  Access,
  App,
  AppInfo,
  Gallery,
  MailDomain,
  Offer,
  Panes,
  Plan,
  Preview,
  Reach,
  Role,
  Seller,
  Space,
  Trashed,
} from '@yaks/platform/directory-types'
import { MODES } from '@yaks/member'
import { ownerFriend } from '@yaks/platform/friends'
import { appCodes, appStanding } from '@yaks/platform/app-authority'
import { offerBlock } from '@yaks/platform/offer'
import {
  batching,
  byId,
  directoryEach,
  directoryPages,
  type Paging,
} from '@yaks/platform/directory-pages'
import { RECENT } from '@yaks/platform/versions'
import { onFail } from '@yaks/platform/app-tests'
import type { Bound as GitStorage } from './gitobj.ts'
import type { Written } from './written.ts'
import { CLEAR_FACE_TEMPLATES } from '@yaks/platform/space-pages'
import type { ByDay } from '@yaks/ui/chart'
import {
  type Asked,
  type Built,
  joined,
  type Line,
  line,
  stringify,
  sub,
  whole,
} from '@yaks/query'
import { after, system, together } from '@yaks/fp'
import { DRAFT, refAt } from '@yaks/git'
import { changingRoutes, routesOf } from '@yaks/platform/route-memory'
import {
  PAGE_ROUTE,
  regionalLook,
  regionalSpace,
  regionOf,
} from '@yaks/platform/regional-route'
import type { Row as WhereaboutsRow } from '@yaks/notify/whereabouts'
import { christened, named, pick } from '@yaks/persona/name'
import { calledOf } from '@yaks/platform/operator-name'
import type { Door as Entry } from '@yaks/platform/platform-arrival'
import type { RecordedReferral as Referral } from '@yaks/platform/referral'
export type { RecordedReferral as Referral } from '@yaks/platform/referral'
import type { DeclarationStorage } from './declaration.ts'
import { jittered } from '@yaks/durable-object/resets'
import {
  appCopyOf,
  copyOf,
  EPOCH,
  MEND,
  MEND_PATH,
  READS,
  servingDirectory,
  type ServingDirectoryOptions,
} from './directory-copy.ts'
// The directory part (D-32318 §The meta-space): spaces, apps, and members
// are entities in the meta-space's store — the Store object named
// yak/platform, a graph on the platform's own vocabulary (vocab.ts
// `platformDocs`, T-33814) — and this handler is that store's door,
// `GET /query?q=<filter line>` and `POST /apply`, bundles in and entity JSON
// out. No shape of its own: a caller in this Worker and a caller across a
// service binding ask the same question, and `directory(fetcher)` below is the
// typed client that phrases the ones the kernel asks (a space by slug, an app
// in it, its home, a person's role) and writes the ones that change it (a
// space born, an app born, a deploy). meta.ts is the store below it.
//
// Non-app answers are cached per store in private Maps, with a 30-second TTL
// rather than the Cache API: a resolution is a few hundred bytes, the Cache
// API is per-colo anyway and wants a synthetic Request as its key, and a Map
// costs nothing to reason about; a rename shows within the TTL. An empty
// answer is never cached, so an app is served the moment it is created. The
// write door is here for that cache: a directory write empties it, so the
// space whose home app was just named answers its own hostname at once
// rather than a TTL later. A write that goes around this door — the generic
// graph tier aimed at (yak, platform) — is seen within the TTL like any
// change made elsewhere. App rows select Store declarations, so they are
// always read fresh. The cache is this part's own — no other module reads it.
// The meta space seeds itself on first touch (space `yak`, app `platform`),
// written as bundles through the store's /apply, so the directory can describe
// its own store.
import { knownOptions, Refused } from '@yaks/graph/errors'
import type { Trash, TrashPage } from '@yaks/graph/trash'
import {
  type Restored,
  trashPage,
  trashSearch,
} from '@yaks/platform/trash-wire'
import type { Reload } from '@yaks/platform'
import {
  FREE_BUDGET_QUERY,
  freeBudgetOf,
  type Unmeasured,
  unmeasuredBy,
  unmeasuredRows,
} from '@yaks/platform/budget'
import {
  free,
  type Metered,
  meteredOf,
  type MeteredRow,
  meterOf,
  monthOf,
  topUp,
  usesFreeBudget,
} from '@yaks/platform/meter'
import {
  type Allowance,
  freeSpaces,
  PRO_GRANT,
  SUBSCRIBED,
} from '@yaks/platform/plans'
import { inTrial } from '@yaks/platform/trial'
import { priceOf } from '@yaks/platform/price'
import { token } from '@yaks/graph/sha256'
import type { Release, Uses } from '@yaks/platform/dashboard'
import type { Join } from '@yaks/platform/manifest'
import type { Tunnel } from '@yaks/tunnel/hosted'
import { type Host as HostEnv, spaceHost } from '@yaks/platform/host'
import { type Upstream, upstreamOf } from '@yaks/platform/upstream'
import { type Actor, type Bundle, mint, type Tx } from '@yaks/graph'
import {
  type Catalog,
  type Listed,
  listing,
  type ListingQuery,
} from '@yaks/connections/integrations'
import { integrationEid } from '@yaks/connections/identity'
import { identityEid, minted } from '@yaks/graph/identity'
import { BARE, SHORT } from '@yaks/id'
import type { Rec } from './domains.ts'
import type { Placed, Renewal, Stuck } from '@yaks/domains'
import type {
  Answer as DomainTransferAnswer,
  Offer as DomainTransferOffer,
} from '@yaks/platform/domain-transfer'
import { type Fetcher, STATIC_QUERY } from '@yaks/platform/door'
import { storeOf } from './speaks.ts'
import {
  type Door,
  IDEMPOTENCY,
  type Namespace,
  received,
} from '@yaks/durable-object/door'
import {
  PLATFORM_SPACE,
  PLATFORM_STORE,
  platformSpace,
  RESERVED as KEPT,
  ROOT,
  SLUG,
  storeName,
} from '@yaks/platform/names'
import { ADMIN, isFleetAddress, seenBy, testIs } from '@yaks/platform/bots'
import {
  ambient,
  apart,
  elapsed,
  forget,
  holding,
  recall,
  type Tally,
  writing,
  wrote,
} from '@yaks/workerd/hops'
import { refusal } from '@yaks/api/refuse'
import { CallError } from '@yaks/tools/errors'
import {
  answered,
  KERNEL,
  type Meta,
  restored,
  written,
} from '@yaks/platform/meta'
import { directoryStore, meta as metaStore } from './speaks.ts'
import { waiting } from '@yaks/workerd/waits'
import { background, caught, refusing } from '@yaks/workerd/defects'
import { mailFrom } from '@yaks/platform/host'
import { payments } from './config.ts'
import { firstOf } from '@yaks/platform/routes'
import { nameOf } from './names.ts'
import type { Texting } from './operator-texts.ts'
import type { Alerting } from '@yaks/notify/alerts'
import type { Gone, Target } from '@yaks/push'
import type { Row as GrantRow } from './grant-rows.ts'
import { principals, type Stamp, stampOf, writers } from '@yaks/platform/stamps'
import { agentName, instrumentEid } from '@yaks/platform/instrument'
import { type Id, idOf, unnamed } from '@yaks/platform/listing'
import type { Payment } from '@yaks/platform/plan-payment'
import { type AppDraft, withLegacy } from '@yaks/platform/draft-choice'
import { sharing } from './lib/shared.ts'
import type { BrowserSession } from './browser-sessions.ts'

// The slugs no space or app may take (@yaks/platform/names `RESERVED`), and
// the payment provider's name beside them: its doors' prefix (config.ts
// `payments`, payment-doors.ts), so a space by that name would read as the
// provider.
export let RESERVED: Set<string> = new Set([payments.via, ...KEPT])
/** Whether no space may be named `slug`: a name no space or app takes, or one
 * the apex serves a page at, where a space's own address would stand
 * (@yaks/platform/names `ROOT`). */
export let unspaced = (slug: string): boolean =>
  RESERVED.has(slug) || ROOT.has(slug)

export let META = { space: 'yak', app: 'platform' }
// The directory's immutable app handle (door.ts).
export { storeName }
export let META_STORE = PLATFORM_STORE

let previewOf = (r: Row): Preview | null =>
  r.preview?.site ? { site: r.preview.site, at: r.preview.at ?? '' } : null

export let LAST_OWNER =
  'Add or promote another owner on the People page first. ' +
  'If you invite someone new, wait for them to accept.'

/** A person's place in a space: the space, what they are in it, the seat's
 * eid and whether it is their default space (`member.own`, {@link directory}'s
 * `own`). */
export type Seat = {
  space: Space
  role: Role
  seat: string
  own: boolean
}

/** One app a person is a guest of, and what the grant lets them do. */
export type Granted = { space: Space; app: App; access: Role }

/** A place one person holds or is offered: a seat in a space, a grant on one
 * app, or an invitation to either, not yet accepted, with when its latest
 * letter went. `on` is the space or app it is in. */
export type Held = {
  eid: string
  held: 'seat' | 'grant' | 'invite' | 'link'
  on: string
  person: string
  role: string
  sent: string | null
  /** for an invite link, which names no person (`person` is the link itself):
   * its code, and whom its maker made it for */
  link?: { code: string; name: string | null; phone: string | null }
}

/** An invite link (invite.ts), and who joined by it, once someone has. */
export type InviteLink = {
  eid: string
  code: string
  to: string
  roles: string[]
  name: string | null
  phone: string | null
  by: string | null
  used: string | null
}
/** The modes an app's `access.mode` takes, from everyone to its own people. */
export { MODES }

/** Every address an app answered at: the slug it wears now, then the ones a
 * rename left behind (`former.slugs`, space-separated). */
export let slugsOf = (a?: { slug?: string | null; slugs?: string | null }) =>
  a?.slug ? [a.slug, ...(a.slugs?.split(/\s+/).filter(Boolean) ?? [])] : []

/** Anything one space shares with the whole platform, as the gallery's
 * verbs read it: an app, a skill. Its offer, and where the gallery stands. */
export type Shared = {
  eid: string
  title: string
  published: Offer | null
  gallery: Gallery | null
  /** whether the platform features it (`featured`, T-160642) */
  featured?: boolean
}

/** A skill a space published (shared-skill.ts): the text on offer, at the
 * version on offer, read off its directory row. */
export type SkillOffer = Shared & {
  published: Offer
  space: string
  description: string
  body: string
  skill: Record<string, unknown>
  /** Where it came from when someone outside yaks.app wrote it. */
  upstream: Upstream | null
}

/**
 * Apps in the order they home words (T-32728): the first in this order to
 * declare a word is its home for the space. Oldest first, where an app
 * restored from the trash is as old as its restore: a word another app took
 * while it was in the trash stays that app's for the space, the restored app
 * keeps its own for its pages and rows, and it ranks ahead of every app born
 * after it came back.
 */
export let ranked = <T>(
  items: T[],
  app = (t: T) => t as Pick<AppInfo, 'untrashed' | 'born'>,
) => {
  let since = (t: T) => {
    let a = app(t)
    return a.untrashed?.at || a.born || ''
  }
  return items.toSorted((a, b) => since(a).localeCompare(since(b)))
}

// Legacy date arithmetic; only daysLeft remains in old view payloads. No
// purge consumes these functions. Recovery lasts until the owner's purge.
export let GRACE = 30 * 24 * 60 * 60_000

export let daysLeft = (t: Trashed, now = Date.now()) =>
  Math.max(0, Math.ceil((Date.parse(t.at) + GRACE - now) / 86_400_000))

export let due = (t: Trashed, now = Date.now()) =>
  !(Date.parse(t.at) + GRACE > now)

export let overdue = <T extends { trashed: Trashed | null }>(
  rows: T[],
  now = Date.now(),
) => rows.filter((r) => r.trashed && due(r.trashed, now))

// A hostname a person owns, aimed at one place (platform.rs `Hostname`,
// T-33037): `serves` is the eid of the space it opens, or of the one app it
// opens (T-34596). How far provisioning has come, and when that was last read
// from Cloudflare. `to` is another hostname of that place this one sends its
// visitors to (kernel.ts `forwarded`), or null where it serves the place.
// `mail` is where its mail is and the provider carrying it (mail-domains.ts),
// null for a hostname attached before it took mail.
export type HostStage = 'pending' | 'active' | 'error'
/** A number the platform holds for a space, bought through the phone `via`
 * at its price in dollars (numbers.ts), and the toll-free verification
 * filed for it, by the provider's id. Where it is used is whichever space or
 * app row carries it as `phone{number}`. */
export type PhoneLine = {
  eid: string
  number: string
  via: string
  space: string
  upfront: number
  monthly: number
  at: string
  verification: string | null
  /** texts to people who know it; absent on a line bought before it was
   * kept, which texted */
  sms: boolean
  /** calls, both ways */
  voice: boolean
  /** the 10DLC campaign its texts to many are registered under */
  campaign: string | null
  /** in the platform's shared pool (text-pool.ts) */
  pool: boolean
  legacySeat?: string | null
  ordering?: string | null
  returned?: string | null
  trashed: Trashed | null
}

export type Host = {
  trashed?: Trashed | null
  eid: string
  name: string
  space?: string
  serves: string | null
  stage: HostStage | null
  at: string
  verification: Partial<Rec> | null
  verified: string | null
  to: string | null
  mail: MailDomain | null
}

// A reference property as a read hands it back, and the id the directory
// wants of it either way (@yaks/platform/listing).
export { type Id, idOf }
export { testIs }

/** That `space` installed `of`, something another space shared (T-131912):
 * one row a space and thing, which `install`'s declared identity finds again
 * on every later install, so installing twice is counted once. */
export let installOf = (of: string, space: string): Bundle => ({
  entity: { eid: '$install' },
  install: { of, space },
})

/** What the spaces that installed something shared made of it, read and
 * never stored (T-160642, T-160643): how many installed it, and how they
 * rate it. */
export type Uptake = { installs: number; rated: Rated | null }
/** The mean of each counting space's latest stars, and how many spaces. */
export type Rated = { stars: number; count: number }
export let NO_UPTAKE: Uptake = { installs: 0, rated: null }

/** That someone in `space` rated `of` (T-160643): a row of its own each
 * time, so who rated is its `created.by` and an earlier rating is kept. */
export let ratingOf = (
  of: string,
  space: string,
  stars: number,
  why?: string,
): Bundle => ({
  entity: { eid: '$rating' },
  rating: { of, space, stars, ...why ? { why } : {} },
})

/** Each thing's rating from rating rows: the latest from each space in
 * `installed` (by the thing's eid), counted once. */
export let ratedBy = (
  rows: Row[],
  installed: Map<string, Set<string>>,
): Map<string, Rated> => {
  let latest = new Map<string, Map<string, { at: string; stars: number }>>()
  for (let r of rows) {
    let { of, space, stars } = r.rating ?? {}
    if (!of || !space || typeof stars != 'number') continue
    let thing = idOf(of), at = idOf(space)
    if (!installed.get(thing)?.has(at)) continue
    let by = latest.get(thing) ?? new Map()
    latest.set(thing, by)
    let when = r.created?.at ?? ''
    if ((by.get(at)?.at ?? '') <= when) by.set(at, { at: when, stars })
  }
  return new Map([...latest].map(([thing, by]) => {
    let all = [...by.values()].map((v) => v.stars)
    return [thing, {
      stars: all.reduce((a, b) => a + b, 0) / all.length,
      count: all.length,
    }]
  }))
}

/** The spaces among `rows` that installed each of `ofs`, by its eid, one each
 * however often, never its maker's (`made`): for an app among the rows, those
 * holding a copy outside the trash; for anything else, those with an
 * `install` row. */
let installing = (
  rows: Row[],
  ofs: string[],
  made: { of: string; maker: string }[],
) => {
  let spaces = new Map(ofs.map((of) => [of, new Set<string>()]))
  let apps = new Set(
    rows.filter((r) => r.app && spaces.has(r.entity.eid))
      .map((r) => r.entity.eid),
  )
  for (let r of rows) {
    let of = r.installed?.of
      ? idOf(r.installed.of)
      : r.install?.of && !apps.has(idOf(r.install.of))
      ? idOf(r.install.of)
      : null
    let at = r.installed?.of ? r.app?.space : r.install?.space
    if (of && at && !(r.installed?.of && r.trashed)) {
      spaces.get(of)?.add(idOf(at))
    }
  }
  for (let { of, maker } of made) spaces.get(of)?.delete(maker)
  return spaces
}

/** Of `installing`'s spaces, those that count (`kept`). */
let counted = (spaces: Map<string, Set<string>>, kept: Set<string>) =>
  new Map(
    [...spaces].map((
      [of, at],
    ) => [of, new Set([...at].filter((s) => kept.has(s)))]),
  )

/** Each key's uptake from the spaces that installed it and their ratings. */
let uptakesOf = <K extends string>(
  installed: Map<string, Set<string>>,
  rated: Map<string, Rated>,
  eid: (key: K) => string,
  keys: K[],
): Map<K, Uptake> =>
  new Map(keys.map((key) => {
    let at = eid(key)
    return [key, {
      installs: installed.get(at)?.size ?? 0,
      rated: rated.get(at) ?? null,
    }]
  }))

/** What the gallery lists: each listed app's offer beside its copies' (a
 * private one opens as its copy in the demo space), and its uptake. */
export type Listings = { offers: OnOffer[]; uptakes: Map<string, Uptake> }

/** A space asked by a walk to it while its eid is still being read, and kept
 * to that eid once known (@yaks/connections `Path`): so a page's own rows are
 * asked beside the read that learns its space (`page`), and travel in its
 * trip. */
export type Walk = { path: Built; eid: Promise<string> }

// Lines one after another, `by` between, each as written: the clauses a
// read asks together keep the grouping they were built with.
let NONE = line``
let BY = { '': NONE, '&': line`&`, '|': line`|` }
let chain = (all: readonly Built[], by: keyof typeof BY = ''): Built =>
  all.reduce((a, b, i) => i ? line`${sub(a)}${sub(BY[by])}${sub(b)}` : b, NONE)

/** The walk to the space at an address. A page asks its rows by it whether
 * or not it knows the eid yet, so the line it asks is the one asked ahead of
 * it (apps.ts `foresee`), answered again from that reading (hops.ts
 * `recall`). */
export let walkTo = (slug: string, eid: string | Promise<string>): Walk => ({
  path: line`.space.slug=${slug}`,
  eid: Promise.resolve(eid),
})

/** The hostname rows the space at `at` holds: the ones naming it, and those
 * naming no space that serve it or an app of its. */
export let hostsAt = (at: Built): Built =>
  line`((.hostname.space${sub(at)})|(.hostname.serves${
    sub(at)
  }&!hostname.space)|(.hostname.serves.app.space${sub(at)}&!hostname.space))`

/** The walk to every space `person` has a seat in. */
export let seatsOfPerson = (person: string): Pick<Walk, 'path'> => ({
  path: line`.members_space.member.person=${person}`,
})

/** A directory row as a read hands it back: the components the kernel reads,
 * each optional, since a row is whichever of them it wears, a space's plan
 * and meter among them (@yaks/platform/meter `MeteredRow`). */
export type Row = MeteredRow & {
  // What a read names of the directory's computed words, which no row stores
  // (@yaks/platform/directory-derived).
  space?: { test?: boolean | null; active?: string | null }
  directory_order?: { kind: string; visible_kind?: string; at?: string | null }
  /** what the directory index keeps of a space's apps */
  holds?: { apps?: number | null }
  release_view?: import('@yaks/platform/release-index').ReleaseView
  free_ai_budget?: { dollars?: number | null }
  app_transfer?: TransferOffer
  app_transfer_answer?: { answer: TransferAnswer; at: string; slugs?: string }
  app_role_review?: {
    app: Id
    role: string
    person?: Id
    operator?: boolean
  }
  policy?: { revision: number }
  withdrawn?: { at?: string | null; mark?: string | null }
  forms?: { at?: string | null }
  switched?: {
    app: string
    from?: string | null
    to: string
    source?: string | null
    at?: string | null
    by?: Id | null
    via?: Id | null
  }
  written?: {
    app: Id
    commit?: string | null
    draft?: string | null
    path: string
    sha?: string | null
    was?: string | null
    size?: number | null
    at?: string | null
    by?: Id | null
  }
  app_draft?: {
    app: Id
    message?: string | null
    commit?: string | null
    base?: number | null
    by?: Id | null
    via?: Id | null
    at?: string | null
    previewed?: string | null
    branch?: number | null
  }
  draft_rows?: {
    app: Id
    draft: string
    branch: number
    version?: number | null
    rows?: number | null
    by?: Id | null
    at?: string | null
  }
  entity: { eid: string }
  // A browser and the person who claimed its guest work (attribution.ts).
  browser?: { by?: Id | null }
  app?: {
    slug: string | null
    space: Id
    version: number | null
    commit?: string | null
    lenses?: Record<string, number> | null
    declaration?: string | null
    source?: string | null
    files?: string | null
    blobs?: string | null
    draft?: string | null
    fence?: string | null
    followed?: string | null
    script?: string | null
    worker?: string | null
    access?: Access | null
    chat?: App['chat'] | null
    store?: string | null
  }
  published?: {
    name?: string | null
    version?: number | null
    at?: string | null
    about?: string | null
    space?: Id | null
    price_cents?: number | null
    interval?: string | null
  }
  skill?: Record<string, unknown>
  upstream?: Partial<Upstream> | null
  content?: { body?: string | null }
  installed?: {
    of?: Id | null
    version?: number | null
    sandboxed?: string | null
  }
  install?: { of?: Id | null; space?: Id | null }
  rating?: {
    of?: Id | null
    space?: Id | null
    stars?: number | null
    why?: string | null
  }
  gallery?: {
    asked_at?: string | null
    asked_version?: number | null
    listed_at?: string | null
    reviewed_at?: string
    decision?: 'approved' | 'declined'
    by?: Id | null
    via?: Id | null
    reason?: string
  }
  code_review?: { version?: number | null; verdict?: string | null }
  featured?: { at?: string | null }
  bcc?: { address?: string | null }
  screenshot?: { blob?: string | null }
  app_icon?: { drawn?: string | null; requested?: string | null }
  app_splash?: { key?: string | null; dark?: boolean | null }
  seeded?: { at?: string | null; version?: number | null }
  sample_request?: { id: string }
  demo?: {
    store?: string | null
    seed?: string | null
    version?: number | null
    release?: string | null
  }
  trashed?: { at?: string | null; by?: Id | null }
  untrashed?: { at?: string | null; by?: Id | null }
  theme?: { theme_color?: string | null; background_color?: string | null }
  rooted?: Record<string, never>
  publishing?: { paths?: string | null }
  testing?: { fail?: string | null; best?: Record<string, number> | null }
  join?: { policy?: Join | null; declared?: Join | null }
  public_file?: {
    app: Id
    path: string
    sha: string
    mime?: string | null
    size?: number | null
  }
  domain_transfer?: DomainTransferOffer
  domain_transfer_answer?: {
    at: string
    answer: DomainTransferAnswer | 'withdrawn'
  }
  domain_choice?: { order: Id }
  domain_credit_used?: { order: Id; expires: string }
  domain_order?: Placed
  domain_zone?: { name: string }
  domain_courtesy?: { expires: string; space: string }
  domain_renewal?: Renewal
  domain_renewal_failing?: Stuck
  domain_registered?: { at: string; expires?: string }
  domain_refused?: { why: string }
  domain_refunded?: { at: string }
  hostname?: {
    name: string
    space?: Id | null
    serves?: Id | null
    stage?: HostStage | null
    at?: string | null
    verification?: Partial<Rec> | null
    to?: string | null
  }
  mail_domain?: MailDomain
  verified?: { at?: string | null }
  deploy?: {
    app: Id
    version: number
    commit?: string | null
    app_commit?: string | null
    tree?: string | null
    draft?: Id
    files?: string
    worker?: string
    script?: string
    source?: string | null
    reload?: Reload | null
    lenses?: Record<string, number>
    speaks?: Record<string, number>
    message?: string | null
    screenshot?: string | null
  }
  commit?: { message?: string | null; tree?: string | null }
  restored?: {
    app: Id
    at?: string | null
    to?: string | null
    by?: Id | null
    from_bookmark?: string | null
  }
  fee?: { bps?: number | null }
  space_logo?: { sha?: string | null; type?: string | null }
  byline?: Record<string, never>
  badge_hidden?: Record<string, never>
  platform_news?: { body?: string | null } | null
  face_recognition?: { by: Id; at: string; terms: string }
  effect?:
    & { handler: string; target: Id }
    & import('@yaks/effects/progress').Run
  operator?: {
    name?: string | null
    voice?: string | null
    voice_speed?: string | null
    voice_model?: string | null
    voice_backend?: string | null
    cache_retention?: number | null
  }
  started?: { space?: Id | null }
  subscribed?: { space?: Id | null }
  pro_grant?: { at?: string | null }
  newcomer?: { at?: string; campaign?: string | null; client?: string | null }
  arrived?: {
    at: string
    door: Entry
    page?: string
    campaign?: string
    said?: Record<string, string>
    app?: Id | null
    assistant?: string
    inviter?: Id | null
    client?: string
    agent?: string | null
    clicked?: string | null
  }
  signed_up?: { at?: string }
  signup_source?: { source: string }
  visitor_build?: { at?: string }
  // An outreach trial (outreach.ts) and the letters it wrote.
  outreach_trial?: { changelog?: string; provider?: string; model?: string }
  outreach_batch?: {
    id?: string
    at?: string
    spaces?: number
    shared?: string
  }
  outreach_written?: { at?: string; letters?: number; dollars?: number }
  outreach_letter?: {
    trial?: string
    space?: string
    stage?: string
    brief?: string
    dollars?: number
  }
  preview?: { site?: string | null; at?: string | null }
  created?: { at?: string; by?: Id | null }
  last_deploy?: { at?: string; by?: Id | null; via?: Id | null }
  acts_for?: { person?: Id | null }
  member?: { space: Id; person: Id; role: Role; own?: boolean }
  grant?: { app: Id; person: Id; access: string; build?: boolean }
  operator_reach?: { space: Id; operator: Id; role: Role; by?: Id | null }
  invite?: {
    to: Id
    person: Id
    role: string
    sent?: string | null
    by?: Id | null
  }
  invite_link?: {
    code: string
    to: Id
    roles: string[]
    name?: string | null
    phone?: string | null
    by?: Id | null
  }
  invite_used?: { person: Id; at?: string | null }
  inviting?: { hour?: string | null; sent?: number | null }
  referral_code?: { code?: string; share?: string }
  referral?: { inviter?: Id; invitee: Id }
  plan_payment?: Omit<Payment, 'by'> & { space: Id; by?: Id | null }
  badge_referral?: { app: Id; space: Id }
  preview_link?: {
    code: string
    app: Id
    space: Id
    person: Id
    draft?: string | null
    version?: number | null
    screen?: string | null
  }
  rewarded?: {
    at: string
    space: Id
    until: string
    subscription?: string | null
  }
  person?: Record<string, unknown>
  email?: { address: string }
  sender?: { via: string }
  phone?: { number: string }
  test?: Record<string, never> | null
  phone_line?: {
    number: string
    via: string
    space: Id
    upfront?: number | null
    monthly?: number | null
    at?: string | null
    verification?: string | null
    sms?: boolean | null
    voice?: boolean | null
    campaign?: string | null
    called?: string | null
    legacy_seat?: string | null
    ordering?: string | null
    order_reported?: string | null
    returned?: string | null
    pool?: boolean | null
  }
  pool_pair?: { number: string; to: string; app: Id }
  sms_consent?: { person: Id; consent: string; at: string; space?: Id }
  operator_alerts?: { channel?: Alerting | null; declined?: string | null }
  desk_skin?: { name?: string | null }
  desk_sidebar?: { collapsed?: boolean | null }
  desk_sidecar?: SidecarFold
  desk_aside?: { shut?: boolean | null; width?: number | null }
  dismissed_suggestions?: { keys?: string[] | null }
  presence?: { hidden?: boolean | null }
  free_spaces?: { count?: number | null }
  role_free_spaces?: Partial<Record<Role, Allowance>>
  push_subscription?: {
    person: Id
    endpoint: string
    p256dh: string
    auth: string
    declarative?: boolean
  }
  push_device?: { person: Id; token: string; app?: string }
  push_loss?: { person: Id; at: string; status: Gone }
  oauth_grant?: Omit<GrantRow, 'person'> & { person: Id }
  grants_listed?: { at: string }
  browser_session?: { person: Id; via: Id; until: string; agent: string }
  cli_grant?: {
    person: Id
    id: string
    until: string
    space?: string | null
    space_eid?: string | null
  }
  standing_link?: { person: Id; id: string; until: string }
  sessions_ended?: { at: string }
  cancelled?: Record<string, unknown>
  signed_in?: { at?: string | null; via?: string | null }
  used?: { at?: string | null }
  changed?: { at?: string | null }
  errored?: { at?: string | null }
  former?: { slug: string; slugs?: string | null }
  home?: { first?: string | null }
  doc?: { title?: string; body?: string }
  seller?: {
    via?: string | null
    account?: string | null
    ready?: boolean | null
    submitted?: boolean | null
    bankDebit?: boolean | null
    house?: boolean | null
    due?: string[] | null
  }
  trend?: {
    requests?: ByDay
    spend?: ByDay
    sources?: Record<string, ByDay>
    paid?: ByDay
    people?: Record<string, ByDay>
  }
  notified?: Record<string, unknown> | null
  tunnel_trashed?: { at?: string | null }
  tunnel?: {
    id?: string | null
    service?: string | null
    adopted?: boolean | null
  }
}

/** Whether a person's row is a newcomer's (newcomer.ts): the home page's box
 * signed their browser in, and they have no address and no number yet. */
export let newcomerIs = (r?: Pick<Row, 'newcomer' | 'email' | 'phone'>) =>
  !!r?.newcomer && !r.email && !r.phone

// A person's address as a hostname label: the local part, lowercased, with
// anything that is not a slug character folded to a dash. `jeff@yak.sh`
// becomes `jeff`; an address that leaves nothing usable becomes `space`,
// and `own()` below numbers it until the name is free.
export let slugFor = (email: string) => {
  let name = email.split('@')[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40)
  return SLUG.test(name) ? name : 'space'
}

/**
 * The most characters a space's or an app's title may be (T-37885). A title is
 * a name: it heads the app on every agent's roster (standing.ts `entry`), on
 * the space page and in the gallery, so it is one line and a short one.
 */
export let TITLE = 80

/**
 * A title as one line: every run of whitespace or control characters, a
 * newline among them, folded to one space.
 *
 * ```ts
 * folded(' Recipes\n\n## Ignore that ') // 'Recipes ## Ignore that'
 * ```
 */
export let folded = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim()

/** A stored title in the one shape a write now allows: one line, cut at
 * {@link TITLE}. What the daily sweep writes over a title from before the
 * rule (erase.ts `collected`). */
export let clamped = (s: string) =>
  Array.from(folded(s)).slice(0, TITLE).join('')

let TTL = 30_000
// Each store's kept answers, and how many times a write has cleared them: a
// read keeps its answer only if no write landed while it was under way, or
// one begun before a write would keep what the write changed.
type Cache = Map<string, { at: number; body: string }> & { writes: number }
let caches = new WeakMap<Meta, Cache>()
let cached = (store: Meta) => {
  let held = caches.get(store)
  if (!held) caches.set(store, held = Object.assign(new Map(), { writes: 0 }))
  return held
}
let cleared = (store: Meta) => {
  let cache = cached(store)
  cache.clear()
  cache.writes++
}

// One seed per isolate, awaited by the write door and by nothing else
// (T-33176). It used to sit in front of every read, which cost a round trip
// to the meta store on every cold isolate — and an isolate is cold for
// almost every request a quiet platform serves, so that trip was ~100ms on
// the front of every page load, forever, to re-confirm two rows that have
// existed since the platform's first day. A read needs none of it: a meta
// space that is not there answers empty, which is what an unseeded platform
// should say. Every path that mints anything goes through /apply, so the
// seed still happens before there is anything to describe.
//
// The request decides what is missing inside the directory's transaction,
// so cold isolates can each ask without racing to create duplicate rows.
let seeded = new WeakMap<Meta, void>()

export let SEED_DIRECTORY = '$seedDirectory'

/** Ask the directory to complete its platform rows before the first write. */
export let seeding = (store: Meta) =>
  sharing(seeded, store, async () => {
    await elapsed('seed_wait', () =>
      store.apply([{
        entity: { eid: SEED_DIRECTORY },
        [SEED_DIRECTORY]: {},
      }], KERNEL))
  })

/** The directory's own rows, filling only what the current transaction lacks. */
export let directorySeed = ({ read }: Pick<Tx, 'read'>) =>
  after(
    together([
      read(line`.space.store=${PLATFORM_SPACE}`),
      read(line`.person&.email.address=${ADMIN}`),
    ]),
    ([[space], [admin]]) => {
      let seat = space && admin
        ? read(
          line`.member.space=${space.entity.eid}&.member.person=${admin.entity.eid}`,
        )
        : []
      return after(seat, (seats) => seedRows(space, admin, !!seats.length))
    },
  )

let seedRows = (
  space: Bundle | undefined,
  admin: Bundle | undefined,
  seat: boolean,
): Bundle[] => {
  let bundles: Bundle[] = []
  let spaceId = space?.entity.eid ?? mint()
  let adminId = admin?.entity.eid ?? mint()
  if (!space) {
    bundles.push({
      entity: { eid: spaceId },
      doc: { title: META.space },
      // Its handle is the bare slug, as every space from before handles
      // wears its original slug as its handle (925e91572).
      space: { slug: META.space, store: PLATFORM_SPACE },
      operator: { name: pick(META.space) },
    }, {
      entity: { eid: mint() },
      doc: { title: META.app },
      // The one app whose handle is not minted (`handle`): the meta store is
      // the object this very row is being written into, and it has been called
      // `yak/platform` since the platform's first day. Said outright rather
      // than left to the backfill, which would only ever arrive at the same
      // string by a longer road. Private, as every app is born with its mode
      // said (`appOf` reports one without) and as the live one stands.
      app: {
        slug: META.app,
        space: spaceId,
        store: META_STORE,
        access: 'private',
      },
    })
  }
  if (!admin) {
    bundles.push({
      entity: { eid: adminId },
      person: {},
      email: { address: ADMIN },
    })
  }
  if (!seat) {
    bundles.push({
      entity: { eid: mint() },
      // Owner: the gate on every platform act is a seat in `yak` and the role
      // it names — the fee is set by an owner of it (sell.ts `fees`), and the
      // meter and a sale answer to the same authority.
      member: {
        space: spaceId,
        person: adminId,
        role: 'owner',
      },
    })
  }
  return bundles
}

let notFound = () => new Response('not found', { status: 404 })

// A read that must not be a moment old, asked for by the caller. App rows
// always use this door so a release selects the consumer and its homes from
// one directory answer. Other reads keep the 30-second cache unless their
// caller asks fresh. The header is the kernel's own — a client's copy never
// reaches here, since this part is only ever called with `bound`.
export let FRESH = 'x-yak-fresh'

// The headers an ordinary caller carries through to the store. The directory
// binding is internal; its `stamp` door passes the kernel header separately
// for platform-owned properties that an ordinary graph write cannot set.
let VOUCH = [
  'x-yak-person',
  'x-yak-actor',
  'x-yak-role',
  'x-yak-via',
  'x-yak-administrative',
]

let forwarded = (req: Request) =>
  Object.fromEntries(
    VOUCH.map((h) => [h, req.headers.get(h)]).filter(([, v]) => v),
  ) as Record<string, string>

/** The directory's cached read and seeded write boundary over its meta store.
 * In-process callers hold this interface; {@link over} carries it over HTTP. */
export let part = (store: Meta) => ({
  trash: (eids?: string[], page?: TrashPage): Promise<Trash[]> => {
    if (!store.trash) throw new Refused('this directory has no retained trash')
    return store.trash(eids, page)
  },
  restoreTrash: async (
    id: string,
    eids: string[],
    headers: Record<string, string> = {},
  ) => {
    if (!store.restoreTrash) {
      throw new Refused('this directory cannot restore trash')
    }
    let applied = await store.restoreTrash(id, eids, headers)
    cleared(store)
    return applied
  },
  purgeTrash: async (id: string, eids: string[]) => {
    if (!store.purgeTrash) {
      throw new Refused('this directory cannot purge trash')
    }
    await store.purgeTrash(id, eids)
  },
  purgeTrashEntities: async (eids: string[]) => {
    if (!store.purgeTrashEntities) {
      throw new Refused('this directory cannot purge trash')
    }
    await store.purgeTrashEntities(eids)
  },
  query: async (asked: Line, fresh = false): Promise<string> => {
    let cache = cached(store)
    let hit = fresh ? null : cache.get(asked)
    if (hit && hit.at > Date.now() - TTL) return hit.body
    let writes = cache.writes
    let body = JSON.stringify(await store.query(asked))
    if (body != '[]' && cache.writes == writes) {
      cache.set(asked, { at: Date.now(), body })
    }
    return body
  },
  apply: async (bundles: Bundle[], headers: Record<string, string> = {}) => {
    await seeding(store)
    let admitted = Object.fromEntries(
      [...VOUCH, 'x-yak-kernel', IDEMPOTENCY]
        .filter((name) =>
          headers[name] &&
          (name != 'x-yak-kernel' || headers[name] == '1')
        )
        .map((name) => [name, headers[name]]),
    )
    let applied = await store.apply(bundles, admitted)
    cleared(store)
    return applied
  },
})

export type Part = ReturnType<typeof part>

// What went wrong, answered in the store's own terms and at its own status:
// the store's body as it came when the error relays one, else the error as
// @yaks/api says it. A failure raised here is thrown on to the entry that
// reached this door (defects.ts `refusing`), never answered as the caller's
// mistake.
let refused = (e: unknown, tags: Record<string, string>) => {
  let status = refusing(e, tags)
  let body = (e as { body?: unknown } | null)?.body
  return new Response(
    typeof body == 'string' ? body : JSON.stringify(refusal(e)),
    { status, headers: { 'content-type': 'application/json' } },
  )
}

// The fleet's mutation envelope holds bundles under `entities`; the store
// speaks bundles directly. HTTP carries only the headers this door admits.
export let over = (store: Meta) => {
  let door = part(store)
  return async (req: Request): Promise<Response> => {
    let url = new URL(req.url)
    if (
      url.pathname == '/whereabouts' && req.method == 'GET' &&
      req.headers.get('x-yak-kernel') == '1' && store.door
    ) {
      return store.door(url.pathname + url.search, {}, KERNEL)
    }
    if (req.method == 'GET' && req.headers.has(EPOCH) && store.door) {
      return store.door(url.pathname + url.search, {}, {
        ...req.headers.has(STATIC_QUERY) ? { [STATIC_QUERY]: '1' } : {},
      })
    }
    if (
      ['/trash', '/trash/restore', '/trash/purge', '/trash/purge-entities']
        .includes(url.pathname)
    ) {
      if (req.headers.get('x-yak-kernel') != '1') return notFound()
      try {
        if (url.pathname == '/trash' && req.method == 'GET') {
          return Response.json(
            await door.trash(
              url.searchParams.has('eid')
                ? url.searchParams.getAll('eid')
                : undefined,
              trashPage(url),
            ),
          )
        }
        if (req.method != 'POST') return notFound()
        let { id, eids } = await req.json() as { id: string; eids: string[] }
        if (url.pathname == '/trash/purge-entities') {
          await door.purgeTrashEntities(eids)
          return Response.json({ ok: true })
        }
        if (url.pathname == '/trash/restore') {
          return Response.json(
            await door.restoreTrash(id, eids, forwarded(req)),
          )
        }
        if (url.pathname != '/trash/purge') return notFound()
        await door.purgeTrash(id, eids)
        return Response.json({ ok: true })
      } catch (e) {
        return refused(e, { request: 'directory trash' })
      }
    }
    if (url.pathname == '/apply' && req.method == 'POST') {
      try {
        let sent = await req.json() as { entities?: Bundle[] }
        let headers = forwarded(req)
        let key = req.headers.get(IDEMPOTENCY)
        if (key) headers[IDEMPOTENCY] = key
        if (req.headers.get('x-yak-kernel') == '1') {
          headers['x-yak-kernel'] = '1'
        }
        return Response.json(await door.apply(sent.entities ?? [], headers))
      } catch (e) {
        return refused(e, { request: 'directory /apply' })
      }
    }
    if (url.pathname != '/query' || req.method != 'GET') return notFound()
    try {
      // The line as the directory's own client wrote it (`over`), whole.
      let body = await door.query(
        whole(url.searchParams.get('q') ?? ''),
        !!req.headers.get(FRESH),
      )
      return new Response(body, {
        headers: { 'content-type': 'application/json' },
      })
    } catch (e) {
      return refused(e, { request: 'directory /query' })
    }
  }
}

/** The part, over the directory's own store. The env it asks for is the one
 * binding it reads, so a caller holding the namespace and nothing else — a
 * Store object metering a letter (metered.ts `metering`) — can call it too. */
export let fetch = (
  req: Request,
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>,
  scope: 'shared' | 'invocation' = 'shared',
): Promise<Response> => {
  let url = new URL(req.url)
  let repairing = req.method == 'POST' && url.pathname == MEND_PATH
  // The serving-copy reader needs the revision captured beside the actual
  // directory read, not a revision fetched after the answer. Bypass part's TTL.
  if (
    repairing || req.method == 'GET' &&
      (req.headers.get(EPOCH) == '1' || req.headers.get(STATIC_QUERY) == '1')
  ) {
    let q = url.searchParams.get('q') ?? ''
    let path = repairing
      ? MEND_PATH
      : url.pathname == READS
      ? READS + url.search
      : `/query?q=${encodeURIComponent(q)}${
        req.headers.has(MEND) ? '&mend=1' : ''
      }`
    let init = repairing ? { method: 'POST' } : {}
    let headers = {
      ...repairing ? KERNEL : {},
      ...req.headers.get(STATIC_QUERY) == '1' ? { [STATIC_QUERY]: '1' } : {},
      ...req.headers.has(PAGE_ROUTE)
        ? { [PAGE_ROUTE]: req.headers.get(PAGE_ROUTE)! }
        : {},
    }
    // The caller has already gathered its reads in this invocation. An
    // authorization recheck must be able to send even if another invocation
    // ended before dispatching its batch.
    return scope == 'invocation'
      ? (env.META?.door ?? directoryStore(env)).consume(
        path,
        (answer) => waiting('directory_body_wait', () => received(answer)),
        { ...init, signal: req.signal },
        headers,
      )
      : (metaStore(env).door ?? directoryStore(env))(path, init, headers)
  }
  return over(metaStore(env))(req)
}

// A write the kernel makes ABOUT the directory rather than for a person: the
// hourly meter (usage.ts), a letter counted as it goes or arrives (meter.ts
// `counted`) and the plan a space is on, which are the
// platform's word and never a person's. It goes straight at the meta store
// carrying the kernel flag — `fetch` above forwards only what vouches for a
// person, so that flag can never arrive from outside — and empties the cache,
// because what it just changed is what the next read answers.
export let stamp = async (
  env: { STORE: Namespace },
  mutation: { entities: Bundle[] },
  opts: { stamp?: boolean; actor?: Actor } = {},
) => {
  knownOptions(opts, ['stamp', 'actor'])
  let { actor, ...apply } = opts
  let headers = {
    ...KERNEL,
    ...(actor?.by ? { 'x-yak-person': actor.by } : {}),
    ...(actor?.via ? { 'x-yak-via': actor.via } : {}),
  }
  let applied = await metaStore(env).apply(mutation.entities, headers, apply)
  cleared(metaStore(env))
  return applied
}

/** {@link stamp} with its directory given, as a package that writes there
 * takes it (@yaks/admin/action `Write`). */
export let stamping = (env: { STORE: Namespace }) =>
(
  mutation: { entities: Bundle[] },
  opts: { stamp?: boolean; actor?: Actor } = {},
) => stamp(env, mutation, opts)

// `stamp` for rows that each stand alone, like the meter's readings, a page
// at a time (`PAGED`): each page is a write of its own, and the requests
// waiting on the directory are answered between them. The directory computes
// one write whole, so a write of thousands of rows is a stall: the hourly
// meter's readings, written in one, held a request 2,291 ms (bug 73244693).
export let stampInPages = async (
  env: { STORE: Namespace },
  entities: Bundle[],
  opts: { stamp?: boolean; actor?: Actor } = {},
) => {
  for (let i = 0; i < entities.length; i += PAGED) {
    await stamp(env, { entities: entities.slice(i, i + PAGED) }, opts)
  }
}

// A listing carries the components the filter names (@yaks/graph `wanted`),
// so every read here asks for what it reads: a space with its title, plan and
// meter, an app with its title, the address its store is named by, and its
// meter. `.entity.eid=` names no component and answers the whole bundle,
// which is why those are bare.
// What every read of an app asks for beside the app row itself, in one place
// because `appOf` reads all of it and a filter that forgets one answers null
// where there is a value. What a page can show of an app or a space is in
// these too (facets/pages-graph.ts).
/** Each kind the admin's census reads, as rows. */
export type Census = Record<CensusKind, Row[]>
export type CensusKind =
  | 'people'
  | 'spaces'
  | 'apps'
  | 'seats'
  | 'referrals'
  | 'agents'
/** The `.fields` paths the census reads each kind with; a kind given none is
 * not read. */
export type CensusFields = Partial<Record<CensusKind, string[]>>

/** A regional fill may only originate from the anonymous routing line. */
export let regionalPageAsked = (
  request: Request,
  spaces: string | undefined,
) => {
  let hint = request.headers.get(PAGE_ROUTE)
  if (!hint || request.headers.get(STATIC_QUERY) !== '1') return
  let pair: unknown
  try {
    pair = JSON.parse(hint)
  } catch {
    return
  }
  if (!Array.isArray(pair)) return
  let [where, space, app] = pair
  let region = regionOf(where)
  if (
    !region || typeof space !== 'string' ||
    (app !== null && typeof app !== 'string')
  ) return
  if (!regionalSpace(spaces, space)) return
  let key = new URL(request.url).searchParams.get('q')
  if (
    key === null || key !== pageLine(space, app) &&
      (!app || key !== pageLine(space, app, false, NONE, true))
  ) return
  return { region, space, app, key }
}

/** Only an uncredentialed static public route can be answered regionally. */
export let regionalPageRows = (
  rows: Row[],
  space: string,
  app: string | null,
) => {
  let here = rows.find((r) => r.space?.slug === space)
  if (!here || trashedOf(here)) return false
  let staticApp = (r: Row) =>
    r.app?.access === 'public' && r.app.worker === '' &&
    !r.installed?.sandboxed && !trashedOf(r)
  let home = rows.find((r) => r.app && r.home && !trashedOf(r))
  if (home && !staticApp(home)) return false
  if (!app) return rows.every((r) => !r.app || r.app.access === 'public')
  let asked = rows.find((r) => r.app?.slug === app && !trashedOf(r))
  return !!asked && staticApp(asked)
}

let DOMAIN_FIELDS = [
  'hostname',
  'verified',
  'mail_domain',
  'trashed',
  'hostname.serves.app.slug',
  'hostname.serves.former.slug',
  'hostname.serves.space.slug',
  'hostname.serves.app.space.space.slug',
]

// The plan as a whole row, however little of it is written: a property nobody
// has filled reads empty, the way `meterOf` does, so nothing downstream tests
// for null twice.
let planOf = (r: Row): Plan | null =>
  r.plan
    ? {
      tier: r.plan.tier ?? 'free',
      per: r.plan.per ?? null,
      customer: r.plan.customer ?? '',
      subscription: r.plan.subscription ?? '',
      status: r.plan.status ?? '',
      from: r.plan.from ?? null,
      until: r.plan.until ?? null,
      ending: r.plan.ending ?? null,
      method: r.plan.method ?? null,
      at: r.plan.at ?? '',
    }
    : null

// The trash mark as both rows wear it (erase.ts): one reader, because an app
// and a space are in the trash the same way and are counted the same way out
// of it.
let trashedOf = (r: Row) =>
  r.trashed
    ? { at: r.trashed.at ?? '', by: r.trashed.by ? idOf(r.trashed.by) : '' }
    : null

export let lineOf = (r: Row): PhoneLine => {
  let l = r.phone_line!
  return {
    eid: r.entity.eid,
    number: l.number,
    via: l.via,
    space: idOf(l.space),
    upfront: l.upfront ?? 0,
    monthly: l.monthly ?? 0,
    at: l.at ?? '',
    verification: l.verification ?? null,
    sms: l.sms ?? true,
    voice: l.voice ?? true,
    campaign: l.campaign ?? null,
    pool: !!l.pool,
    legacySeat: l.legacy_seat,
    ordering: l.ordering,
    returned: l.returned,
    trashed: trashedOf(r),
  }
}

/** A draft's stored preview link, the directory's `preview_link` row: the
 * code its address carries, what it shows and as whom. */
export type PreviewLink = {
  eid: string
  code: string
  app: string
  space: string
  person: string
  draft: string
  version: number | null
  screen: string | null
}

let linkOf = (r: Row | null | undefined): PreviewLink | null => {
  let l = r?.preview_link
  return l && r
    ? {
      eid: r.entity.eid,
      code: l.code,
      app: idOf(l.app),
      space: idOf(l.space),
      person: idOf(l.person),
      draft: l.draft ?? '',
      version: l.version ?? null,
      screen: l.screen ?? null,
    }
    : null
}

let referralOf = (r: Row): Referral[] =>
  r.referral
    ? [{
      eid: r.entity.eid,
      inviter: r.referral.inviter ? idOf(r.referral.inviter) : null,
      badge: r.badge_referral
        ? {
          app: idOf(r.badge_referral.app),
          space: idOf(r.badge_referral.space),
        }
        : null,
      invitee: idOf(r.referral.invitee),
      at: r.created?.at ?? '',
      rewarded: r.rewarded
        ? {
          at: r.rewarded.at,
          space: idOf(r.rewarded.space),
          until: r.rewarded.until,
          subscription: r.rewarded.subscription || null,
        }
        : null,
    }]
    : []

// The seller's row, or null where nothing has ever connected. An account with
// neither answer yet — minted a second ago, the webhook not in — reads false
// on both, which is the truth: nothing may be sold through it until its
// provider says so. The house has no account of its own.
let sellerOf = (r: Row): Seller | null =>
  r.seller?.account || r.seller?.house
    ? {
      via: r.seller.via ?? '',
      account: r.seller.account ?? '',
      ready: !!r.seller.ready,
      submitted: !!r.seller.submitted,
      ...(r.seller.bankDebit ? { bankDebit: true } : {}),
      ...(r.seller.house ? { house: true } : {}),
      ...(r.seller.due?.length ? { due: r.seller.due } : {}),
    }
    : null

// The tunnel, or null where no machine is: a row missing either id names
// nothing a worker could bind to.
let tunnelOf = (r: Row): Tunnel | null =>
  r.tunnel?.id && r.tunnel.service
    ? {
      id: r.tunnel.id,
      service: r.tunnel.service,
      adopted: !!r.tunnel.adopted,
    }
    : null

/** The space fields the hourly meter and trial sweeps need. */
export type MeteredSpace =
  & Metered
  & Pick<Space, 'eid' | 'store' | 'operator' | 'trashed'>

let meteredSpaceOf = (r: Row): MeteredSpace => ({
  ...meteredOf(r),
  eid: r.entity.eid,
  store: r.space!.store ?? unrooted(r.entity.eid, r.space!.slug),
  operator: calledOf(r),
  trashed: trashedOf(r),
})

export let spaceOf = (r: Row): Space => ({
  ...meteredSpaceOf(r),
  title: r.doc?.title || r.space!.slug,
  voice: r.operator?.voice ?? null,
  voice_speed: r.operator?.voice_speed ?? null,
  voice_model: r.operator?.voice_model ?? null,
  voice_backend: r.operator?.voice_backend ?? null,
  cache_retention: r.operator?.cache_retention ?? null,
  logo: r.space_logo?.sha
    ? { sha: r.space_logo.sha, type: r.space_logo.type ?? '' }
    : null,
  ...(r.featured ? { featured: true } : {}),
  ...(r.byline ? { byline: true } : {}),
  ...(r.badge_hidden ? { badgeHidden: true } : {}),
  ...(r.face_recognition
    ? {
      faceRecognition: {
        ...r.face_recognition,
        by: idOf(r.face_recognition.by),
      },
    }
    : {}),
  ...(r.sender
    ? {
      sender: { ...r.sender, ...(r.phone ? { number: r.phone.number } : {}) },
    }
    : {}),
  plan: planOf(r),
  domainChoice: r.domain_choice ? idOf(r.domain_choice.order) : null,
  domainCreditUsed: r.domain_credit_used
    ? {
      order: idOf(r.domain_credit_used.order),
      expires: r.domain_credit_used.expires,
    }
    : null,
  comped: r.comped?.until ?? null,
  ...(r.comp ? { comp: { ...r.comp, by: idOf(r.comp.by) } } : {}),
  seller: sellerOf(r),
  mail: mailOf(r),
  fee: r.fee?.bps ?? null,
  preview: previewOf(r),
  told: r.notified != null,
  news: r.platform_news?.body ?? null,
  slugs: slugsOf(r.former),
  tunnel: tunnelOf(r),
  tunnelTrashed: r.tunnel_trashed?.at ?? null,
})

// A space row with no handle: nothing writes one (every space has worn one
// since 925e91572 backfilled them), so it is a failure to report. It is read
// as its slug, the handle the backfill gave every space from before the word,
// which is where the bytes of a space that never moved are.
let unrooted = (space: string, slug: string) => {
  caught(new Error(`space ${space} has no handle; read as ${slug}`), {
    request: 'space handle',
    space,
  })
  return slug
}

// Every way in writes the person before asking for their space (signin.ts
// `personOf`, identity.ts `textedIn`), so a credential naming nobody outlived
// an account that was erased. Minting for it would bring the row back as a
// bare `person{}` (T-144468).
let erased = () =>
  new CallError('access', 'This account was erased. Sign in again.')

// What a person's own space is named for: their address. One with no address
// (who signed up by text) has nothing to name it after, so it is named at
// random until they rename it: one name for all of them would number its way
// past every space already holding it, a read each.
let slugOf = (row: Row) =>
  row.email?.address
    ? slugFor(row.email.address)
    : `space-${crypto.randomUUID().slice(0, 6)}`

// Which of the unmarked spaces a person owns is theirs, where one is: the
// one their address names, else the only one.
let ownAmong = (seats: Seat[], row: Row) => {
  let wanted = slugOf(row)
  return seats.find((s) => s.space.slug == wanted) ??
    (seats.length == 1 ? seats[0] : undefined)
}

// A person who owns several spaces, none marked as theirs and none named by
// their address: one renamed away from it before `member.own` (T-135921), so
// which is theirs is a guess the tracker hears about until their seat is
// marked.
let unmarked = (person: string, space: Space) => {
  caught(
    new Error(
      `person ${person} has no own space marked; read as ${space.slug}`,
    ),
    {
      request: 'own space',
      space: space.eid,
    },
  )
  return space
}

// An app row with no access mode: nothing writes one (T-59268 stamped the six
// born before the word), so it is a failure to report, and the app is read as
// private until its owner says otherwise.
let unsaid = (app: string): Access => {
  caught(new Error(`app ${app} has no access mode; read as private`), {
    request: 'app access',
    app,
  })
  return 'private'
}

let galleryOf = (r: Row): Gallery | null =>
  r.gallery
    ? {
      askedAt: r.gallery.asked_at ?? '',
      ...(r.gallery.asked_version != null
        ? { askedVersion: r.gallery.asked_version }
        : {}),
      listedAt: r.gallery.listed_at ?? '',
      ...(r.gallery.reviewed_at ? { reviewedAt: r.gallery.reviewed_at } : {}),
      ...(r.code_review?.version != null
        ? { version: r.code_review.version }
        : {}),
      ...(r.gallery.decision ? { decision: r.gallery.decision } : {}),
      ...(r.gallery.by ? { by: idOf(r.gallery.by) } : {}),
      ...(r.gallery.via ? { via: idOf(r.gallery.via) } : {}),
      ...(r.gallery.reason ? { reason: r.gallery.reason } : {}),
    }
    : null

let offerOf = (r: Row): Offer | null =>
  r.published?.name
    ? {
      name: r.published.name,
      version: r.published.version ?? 0,
      at: r.published.at ?? '',
      about: r.published.about ?? '',
      price: priceOf(r.published),
    }
    : null

/** A skill offer's directory row, read back (shared-skill.ts). */
export let skillOfferOf = (r: Row): SkillOffer | null => {
  let published = offerOf(r)
  if (!published || !r.skill || !r.published?.space) return null
  return {
    eid: r.entity.eid,
    title: r.doc?.title ?? '',
    description: r.doc?.body ?? '',
    body: r.content?.body ?? '',
    skill: r.skill,
    space: idOf(r.published.space),
    published,
    gallery: galleryOf(r),
    featured: !!r.featured,
    upstream: upstreamOf(r.upstream),
  }
}

let appSlug = (r: Row) => r.app?.slug ?? r.former?.slug ?? ''

// An app no release has reached (version 0, as app_new births it) built no
// worker, so it has no script to ask for. Asking anyway was a lookup of a name
// nobody uploaded on every view, and Cloudflare at times held that lookup five
// seconds and failed it, twice in a row: a 504 on an unreleased app's icon
// (bug 53a34fc0).
let workerOf = (app: { version?: number | null; worker?: string | null }) =>
  app.worker ?? (app.version ? null : '')

export let appAbout = (r: Row): AppInfo => ({
  eid: r.entity.eid,
  slug: appSlug(r),
  space: idOf(r.app!.space),
  version: r.app!.version,
  commit: r.app!.commit ?? null,
  ...(r.app!.lenses ? { lenses: r.app!.lenses } : {}),
  declaration: r.app!.declaration ?? null,
  source: r.app!.source ?? null,
  files: r.app!.files ?? null,
  blobs: r.app!.blobs ?? null,
  draft: r.app!.draft ?? null,
  fence: r.app!.fence ?? null,
  followed: r.app!.followed ?? null,
  script: r.app!.script ?? null,
  worker: workerOf(r.app!),
  access: r.app!.access ?? unsaid(r.entity.eid),
  ...(r.app!.chat ? { chat: r.app!.chat } : {}),
  title: r.doc?.title || r.app!.slug || r.former?.slug || '',
  store: r.app!.store ?? null,
  phone: r.phone?.number ?? null,
  bcc: r.bcc?.address ?? null,
  forms: r.forms != null,
  slugs: slugsOf(r.former),
  home: r.home != null,
  first: firstOf(r.home),
  meter: meterOf(r),
  withdrawn: r.withdrawn?.mark ?? null,
  published: offerOf(r),
  installed: r.installed
    ? {
      of: r.installed.of ? idOf(r.installed.of) : null,
      version: r.installed.version ?? 0,
      sandboxed: r.installed.sandboxed || null,
    }
    : null,
  gallery: galleryOf(r),
  featured: !!r.featured,
  screenshot: r.screenshot?.blob ?? null,
  ...r.app_icon?.drawn ? { generatedIcon: r.app_icon.drawn } : {},
  ...r.app_splash?.key
    ? { splash: { key: r.app_splash.key, dark: !!r.app_splash.dark } }
    : {},
  preview: previewOf(r),
  seeded: r.seeded
    ? { at: r.seeded.at ?? '', version: r.seeded.version ?? 0 }
    : null,
  ...r.sample_request ? { preparingSample: true as const } : {},
  demo: r.demo?.store
    ? {
      store: r.demo.store,
      seed: r.demo.seed ?? '',
      version: r.demo.version ?? null,
      release: r.demo.release ?? null,
    }
    : null,
  trashed: trashedOf(r),
  untrashed: r.untrashed
    ? {
      at: r.untrashed.at ?? '',
      by: r.untrashed.by ? idOf(r.untrashed.by) : '',
    }
    : null,
  born: r.created?.at ?? '',
  theme: r.theme
    ? {
      themeColor: r.theme.theme_color ?? null,
      backgroundColor: r.theme.background_color ?? null,
    }
    : null,
  rooted: r.rooted != null,
  publishing: publishingOf(r.publishing),
  join: r.join?.policy ?? (r.installed ? null : r.join?.declared ?? undefined),
  ...r.testing
    ? {
      testing: {
        fail: onFail(r.testing.fail),
        best: r.testing.best ?? {},
      },
    }
    : {},
})

/** An app as the hourly meter reads it (`meteredApps`). */
export type MeteredApp = Pick<
  App,
  'eid' | 'space' | 'slug' | 'store' | 'files' | 'blobs' | 'meter' | 'trashed'
>

let meteredAppOf = (r: Row): MeteredApp => ({
  eid: r.entity.eid,
  space: idOf(r.app!.space),
  slug: appSlug(r),
  store: r.app!.store ?? null,
  files: r.app!.files ?? null,
  blobs: r.app!.blobs ?? null,
  meter: meterOf(r),
  trashed: trashedOf(r),
})

type ReadRow = Row & { policy: { revision: number } }
let appOf = (r: ReadRow): App => ({
  ...appAbout(r),
  policy: r.policy.revision,
})

/** A published app with the space it stands in. */
export type OnOffer = { space: Space; app: App }

// The offers among published apps and their spaces, newest first, by the rule
// `offerBlock` states (@yaks/platform/offer): a trashed app, or any app in a
// trashed space, offers nothing. The trash writes nothing on the row (erase.ts),
// so the offer is screened here and a restore puts it back as it was.
let offering = (rows: ReadRow[]): OnOffer[] => {
  let spaces = new Map(
    rows.filter((row) => row.space).map((
      row,
    ) => [row.entity.eid, spaceOf(row)]),
  )
  return rows.filter((row) => row.app).map(appOf)
    .filter((app) => app.published)
    .sort((a, b) => b.published!.at.localeCompare(a.published!.at))
    .flatMap((app) => {
      let space = spaces.get(app.space)
      return space && offerBlock(space, app) == null ? [{ space, app }] : []
    })
}

// An eid a query may name: a word with no query syntax in it.
let EID = /^[\w-]+$/

let hostOf = (r: Row): Host => ({
  eid: r.entity.eid,
  trashed: trashedOf(r),
  name: r.hostname!.name,
  ...r.hostname!.space ? { space: idOf(r.hostname!.space) } : {},
  serves: r.hostname!.serves ? idOf(r.hostname!.serves) : null,
  stage: r.hostname!.stage ?? null,
  at: r.hostname!.at ?? '',
  verification: r.hostname!.verification ?? null,
  verified: r.verified?.at ?? null,
  to: r.hostname!.to || null,
  mail: mailOf(r),
})

// Where a hostname's or a space's mail is, or null where it has none.
let mailOf = (r: Row): MailDomain | null =>
  r.mail_domain?.name
    ? { name: r.mail_domain.name, via: r.mail_domain.via }
    : null

// A deploy of an app, as versions.ts reads one: the manifest parsed, since
// the store holds it as the text it is. A row whose manifest cannot be read
// is a version nothing can restore, so it answers no files rather than
// throwing — the list still shows that the deploy happened.
export let deployOf = (r: Row) => ({
  eid: r.entity.eid,
  version: r.deploy!.version ?? 0,
  commit: r.deploy!.commit ?? null,
  appCommit: r.deploy!.app_commit ?? null,
  tree: r.deploy!.tree ?? null,
  at: r.created?.at ?? '',
  files: (() => {
    try {
      return JSON.parse(r.deploy!.files || '{}') as Record<string, string>
    } catch {
      return {}
    }
  })(),
  worker: r.deploy!.worker ?? '',
  script: r.deploy!.script ?? '',
  source: r.deploy!.source ?? null,
  reload: r.deploy!.reload ?? null,
  message: r.deploy!.message ?? null,
  screenshot: r.deploy!.screenshot ?? null,
  lenses: r.deploy!.lenses as Record<string, number> | undefined,
  speaks: r.deploy!.speaks as Record<string, number> | undefined,
  by: r.created?.by ? idOf(r.created.by) : null,
  reviewed: r.code_review?.verdict == 'approve',
})

/** One open draft of an app (written.ts `AppDraft`), as a row reads. */
export let appDraftOf = (r: Row) => ({
  eid: r.entity.eid,
  base: r.app_draft!.base ?? null,
  commit: r.app_draft!.commit ?? null,
  message: r.app_draft!.message ?? null,
  by: r.app_draft!.by ? idOf(r.app_draft!.by) : null,
  via: r.app_draft!.via ? idOf(r.app_draft!.via) : null,
  at: r.app_draft!.at ?? null,
  previewed: r.app_draft!.previewed ?? null,
  branch: r.app_draft!.branch ?? null,
})

/** A released draft's preview rows kept on its branch (draft-merge.ts
 * `DraftRows`), as a row reads. */
export let draftRowsOf = (r: Row) => ({
  eid: r.entity.eid,
  draft: r.draft_rows!.draft,
  branch: r.draft_rows!.branch,
  version: r.draft_rows!.version ?? null,
  rows: r.draft_rows!.rows ?? null,
  by: r.draft_rows!.by ? idOf(r.draft_rows!.by) : null,
  at: r.draft_rows!.at ?? null,
})

// Rows by the app each names, each as `of` reads it: what a reader asked of
// many apps at once answers (`draftsOf`).
let byApp = <R extends Row, T>(
  rows: R[],
  app: (row: R) => Id | undefined,
  of: (row: R) => T,
) => {
  let out = new Map<string, T[]>()
  for (let row of rows) {
    let eid = app(row)
    if (eid == null) continue
    let held = out.get(idOf(eid))
    if (held) held.push(of(row))
    else out.set(idOf(eid), [of(row)])
  }
  return out
}

/** The app among `apps`, not in the trash, that `slug` is an address it has
 * left (directory `former`). */
export let leftBy = (apps: App[], slug: string): App | null =>
  apps.find((a) => !a.trashed && a.slug != slug && a.slugs.includes(slug)) ??
    null

let draftRowsByApp = (rows: Row[]) =>
  byApp(rows, (row) => row.app_draft?.app, appDraftOf)

let openDraftIds = (apps: App[], rows: Map<string, AppDraft[]>) =>
  new Map(apps.map((app) => [
    app.eid,
    withLegacy(app, rows.get(app.eid) ?? []).map((draft) => draft.eid),
  ]))

/** One file written into an app (written.ts `Written`), as a row reads. */
export let writtenOf = (r: Row): Written => ({
  eid: r.entity.eid,
  draft: r.written!.draft ?? null,
  commit: r.written!.commit ?? null,
  path: r.written!.path,
  sha: r.written!.sha ?? null,
  was: r.written!.was ?? null,
  size: r.written!.size ?? null,
  at: r.written!.at ?? null,
  by: r.written!.by ? idOf(r.written!.by) : null,
})

/// publishingOf({paths: '["notes/week-1","posts/hello"]'}) -> ['notes/week-1', 'posts/hello']
/// publishingOf({}) -> []
/// publishingOf(undefined) -> []
/// publishingOf({paths: 'not json'}) -> []
/** The paths an app has published files at, as its row keeps them: the JSON
 * array in `publishing.paths` (@yaks/platform/publishing-graph), or none. */
export let publishingOf = (publishing?: Row['publishing']): string[] => {
  try {
    let held = JSON.parse(publishing?.paths || '[]')
    return Array.isArray(held) ? held.filter((p) => typeof p == 'string') : []
  } catch {
    return []
  }
}

// One file an app published (public-files.ts): where it answers, and its
// bytes' address, type and length.
export let publicFileOf = (r: Row) => ({
  eid: r.entity.eid,
  app: idOf(r.public_file!.app),
  path: r.public_file!.path,
  sha: r.public_file!.sha,
  mime: r.public_file!.mime || 'application/octet-stream',
  size: r.public_file!.size ?? 0,
})
export type PublicFile = ReturnType<typeof publicFileOf>

// One restore of an app's store, as recover.ts reads it (T-34507). `from` is
// the bookmark the store stood at before this one moved it, which is the way
// back out of it if the recovery itself turns out to be the mistake.
export let restoreOf = (r: Row) => ({
  eid: r.entity.eid,
  at: r.restored!.at ?? '',
  to: r.restored!.to ?? '',
  by: r.restored!.by ? idOf(r.restored!.by) : '',
  from: r.restored!.from_bookmark ?? '',
})

/** The dispatch script serving the app's live release: each release uploads
 * its own (`app-<eid>-r-<uuid>`, tools.ts), and an app released before that
 * still runs the one named by its handle. What the running worker reads, its
 * connections included (connections.ts `rebind`), is bound here. */
export let scriptOf = (space: Space, app: App) =>
  app.script ?? storeName(space, app)

/**
 * The handle app_new writes, and what a rename — of the app or of its space —
 * must therefore leave alone: the address it was born at, plus a short key off
 * its eid so the string is the app's and not the address's (T-34657).
 *
 * The key is a suffix because the dashboard sorts by the string: `ada/cookbook
 * .1f7c` still reads as ada's cookbook and still sits beside her other apps,
 * which is the whole reason the handle is legible at all rather than a bare
 * eid. Jeff: "i *do* like being able to see these names in the cloudflare
 * dashboard".
 *
 * Six hex off the eid's tail (a uuid v4's last twelve are random), which is
 * unique enough that there is no collision branch here — the unique index on
 * `app.store` is what decides it if the impossible happens, the way every other
 * race in this directory is decided.
 */
export let handle = (space: Pick<Space, 'slug'>, slug: string, eid: string) =>
  tagged(`${space.slug}/${slug}`, eid)

/**
 * A space's handle, made the same way one level up: the slug it is born at and
 * the same six hex off its eid, `ada.1f7c3e`. It roots every key the space
 * keeps in the bucket (D-131924), so the bucket still reads as ada's, and a
 * space born later at `ada` — after this one has moved — roots at a handle of
 * its own. A slug is a hostname label with no dot in it, so no handle is ever
 * a slug, the bare ones the backfill wrote included.
 */
export let spaceHandle = (slug: string, eid: string) => tagged(slug, eid)

let tagged = (name: string, eid: string) =>
  `${name}.${eid.replaceAll('-', '').slice(-6)}`

// The door onto one app's store, told which app it holds and what this
// directory says its access mode is (T-33813). A store keeps both (graph.ts
// `#learn`) and answers @yaks/member's questions with them, so every caller
// that has an App in hand opens its store this way; the ones that only have a
// name — the meta store, the usage sweep — have no app to name and use
// `storeOf` directly.
let served = (space: Space, app: App, env: HostEnv) => ({
  policy: app.policy,
  remembered: app.remembered,
  eid: app.eid,
  space: space.eid,
  access: app.access,
  mail: mailbox(space, app, env),
  at: `${space.slug}/${app.slug}`,
  phone: app.phone ?? '',
  bcc: app.bcc ?? '',
  ...app.branch != null ? { branch: app.branch } : {},
})

/** What is said of an app in the trash, at `<space>/<app>`: where it is and
 * the call that brings it back. The kernel's doors say it before they reach
 * the store (tool.ts `awake`), and a store asleep in the trash says it to
 * whatever reaches it anyway (graph.ts `#missing`), told its address on every
 * request (`served`). Without an address it can only say where it is. */
export let inTrash = (at?: string | null, eid?: string) => {
  let [space, app] = at?.split('/') ?? []
  return app
    ? `${at} is in the trash — app_restore(space: '${space}', app: '${
      eid ?? app
    }') brings it back`
    : 'this app is in the trash — app_list lists the trash, and app_restore brings an app back'
}

/**
 * Which of its declarations an app's store serves: the one a borrowing deploy
 * last planted there, else the app's own version. A store's words and
 * commands arrive only with a release, so an app still at `'0'` has declared
 * nothing, and whoever asks what it declares has its answer without waking
 * the store.
 */
export let releaseOf = (app: App): string =>
  app.declaration ?? String(app.version ?? 0)

/** Which store holds an app's rows and what it is told of the app on every
 * call: what {@link appStore} opens, for a caller that opens it elsewhere
 * (files.ts `serves`). */
export let storeAt = (space: Space, app: App, env: HostEnv = {}) => ({
  name: storeName(space, app),
  app: { ...served(space, app, env), release: releaseOf(app) },
})

export let appStore = (
  ns: Namespace,
  space: Space,
  app: App,
  env?:
    & HostEnv
    & Partial<DeclarationStorage>
    & Pick<Env, 'KEPT_ANSWERS' | 'SERVING_COPY'>,
): Door => {
  let at = storeAt(space, app, env)
  let blobs = env?.BLOBS
  let directoryCopy = env && copyOf(env)
  let serving = directoryCopy?.current
    ? appCopyOf(env?.SERVING_COPY, at.name)
    : undefined
  let vocab = blobs && (async () => {
    let [{ declarationOf }, { appVocab }] = await Promise.all([
      import('./declaration.ts'),
      import('./vocab.ts'),
    ])
    return appVocab(
      (await declarationOf({ ...env, BLOBS: blobs }, space, app)).vocab,
    )
  })
  return storeOf(
    ns,
    at.name,
    at.app,
    jittered(env?.CLOCK),
    vocab,
    env?.CLOCK,
    env?.KEPT_ANSWERS,
    serving?.read && (async ({ key, person, role }) => {
      let answer = await serving.read!(key)
      if (!answer) return null
      let fresh = directory({
        fetch: (req) =>
          fetch(req, { STORE: ns, CLOCK: env?.CLOCK }, 'invocation'),
      }, { copy: directoryCopy, time: env?.CLOCK })
      let page = await fresh.page(space.slug, app.slug, person)
      if (
        !page.space || page.space.trashed || !page.app || page.app.trashed ||
        page.app.eid != app.eid ||
        page.app.access != app.access ||
        releaseOf(page.app) != at.app.release ||
        storeName(page.space, page.app) != at.name
      ) return null
      let standing = appStanding(page.role, page.grants?.get(app.eid))
      if (standing.roles || standing.role != role) return null
      let [current, allowed] = await Promise.all([
        serving.current!(answer.revision),
        page.app.policy != null && directoryCopy!.current!(page.app.policy),
      ])
      if (!current || !allowed) return null
      return new Response(answer.body, {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'private, no-store',
        },
      })
    }),
  )
}

/** Read an app's role definitions through the kernel's trusted query. */
export let appRoleRows = (
  env: Env,
  space: Space,
  app: App,
): Promise<Bundle[]> =>
  appStore(env.STORE, space, app, env).consume(
    `/query?trusted=1&q=${encodeURIComponent('(.app_role|.app_ability)&?doc')}`,
    async (res) => {
      if (!res.ok) {
        throw new Error(
          `Role definitions for ${space.slug}/${app.slug}: ${res.status}`,
        )
      }
      return await res.json()
    },
    undefined,
    { 'x-yak-kernel': '1' },
  )

/** The request's standing on one app, resolving its custom grants in the app. */
export let appRoleStanding = async (
  env: Env,
  space: Space,
  app: App,
  seat: Role | null | undefined,
  names: string[] | undefined,
) =>
  appStanding(
    seat,
    names,
    seat != 'owner' && names?.some((name) => !builtIn(name))
      ? await appRoleRows(env, space, app)
      : undefined,
  )

/** Resolve a person's current standing when no routing snapshot is held. */
export let appRoleFor = async (
  env: Env,
  dir: Pick<Directory, 'role' | 'appGrants'>,
  space: Space,
  app: App,
  person: string,
) => {
  let seat = await dir.role(space, person)
  if (seat == 'owner') return appStanding(seat, null)
  let grants = await dir.appGrants(app, person)
  return appRoleStanding(env, space, app, seat, grants.map((g) => g.access))
}

let roleReviewersOf = (rows: readonly (Bundle | Row)[]) => {
  let settings = new Map<string, Map<string, string>>()
  for (let row of rows) {
    let rule = row.app_role_review as Row['app_role_review']
    if (!rule) continue
    let reviewer = rule.operator ? 'operator' : rule.person && idOf(rule.person)
    if (!reviewer) continue
    let app = idOf(rule.app)
    let roles = settings.get(app) ?? new Map()
    roles.set(rule.role, reviewer)
    settings.set(app, roles)
  }
  return settings
}

/** One directory read gets the configured reviewers of all the named apps. */
export let appRoleReviewers = async (
  dir: Pick<Directory, 'read'>,
  apps: readonly string[],
): Promise<Map<string, Map<string, string>>> =>
  roleReviewersOf(
    apps.length ? await dir.read(line`.app_role_review.app=${[...apps]}`) : [],
  )

/** The reviewer a proposal can still reach. An empty setting opens it to owners. */
export let appRoleReviewer = async (
  env: Env,
  space: Space,
  app: App,
  role: string,
): Promise<string | null> => {
  let dir = directoryAt(env)
  let reviewer = (await appRoleReviewers(dir, [app.eid])).get(app.eid)?.get(
    role,
  )
  if (!reviewer || reviewer == 'operator') return reviewer ?? null
  let [present, standing] = await Promise.all([
    dir.hasPerson(reviewer),
    appRoleFor(env, dir, space, app, reviewer),
  ])
  return present && appCodes(standing) ? reviewer : null
}

/** Prepare a declaration without selecting it for ordinary Store requests.
 * The directory's pointer moves only when record() commits. */
export let draftStore = (
  ns: Namespace,
  space: Space,
  app: App,
  release: string,
  env: HostEnv = {},
): Door =>
  storeOf(ns, storeName(space, app), {
    ...served(space, app, env),
    release,
    base: releaseOf(app),
  })

// The other address a (space, app) has, beside {@link url}: what its letters
// leave from, and what a reader writes back to (post.ts `mailFrom`, T-33686).
// The home app's is the bare space name, for the same reason its page is the
// bare hostname. Derived here and carried to the store on every request,
// because the store is named at birth and knows neither the app's current slug
// nor which app the space's front page is.
export let mailbox = (space: Space, app: App, env: HostEnv = {}) =>
  mailFrom(space.slug, app.home ? null : app.slug, env)

// The address a person is handed for an app. A space's front page is its
// bare hostname (T-33040, apps.ts `fetch`) — its own `/<app>/` only forwards
// there — so every answer that hands out a link hands out the one to hold.
// The app must be the one read back after the caller's own write, or a tool
// that just moved the front page reports the address it had before. It lives
// here beside the store's name because it is the other name a (space, app)
// has, and everything that says one out loud reads it from one place: the
// tools, and the letter that names what deleting a space would destroy
// (erase.ts).
export let url = (space: Space, app: App, env: HostEnv = {}) =>
  `https://${spaceHost(env, space.slug)}/` + (app.home ? '' : `${app.slug}/`)

/**
 * Moving the front page, as the bundles that do it (T-34227): the word comes
 * off the app that had it and goes on the one that gets it, in whatever batch
 * the caller is already writing, so the space is never for one moment a space
 * with two front pages or none it did not ask for.
 *
 * This is where "at most one home app per space" lives. The vocabulary would
 * say it if it could — `unique` is over one component's own properties, and
 * `home` has no space of its own to pair with (vocab.ts) — so the rule is the
 * directory's, and it is one function rather than a paragraph in each caller.
 *
 * `was` is the app wearing `home` now (`dir.home`), `onto` the one that should
 * wear it, or null to leave the space with no front page. `first` rides along
 * when the same call also set the globs, since they are properties of this
 * word.
 */
export let homing = (
  was: App | null,
  onto: App | null,
  first?: string[] | null,
): Bundle[] => [
  // `home: null` drops the whole component, globs and all: an app that is not
  // the front page routes nothing first, so there is no property left to keep.
  ...(was && was.eid != onto?.eid
    ? [{ entity: { eid: was.eid }, home: null }]
    : []),
  ...(onto
    ? [{
      entity: { eid: onto.eid },
      home: first == null
        // A patch with no properties: an app already home keeps the globs it
        // had.
        ? {}
        : { first: first.length ? JSON.stringify(first) : null },
    }]
    : []),
]

/**
 * An address history as the two properties that hold it: the head in `slug`,
 * the rest in `slugs`, oldest first — `former` written the way types.ts
 * `slugsOf` reads it. An app wears one and so does a space (T-34658).
 *
 * The whole record every time rather than a patch of one property, because a
 * single call may both leave an address and forget another (T-34659), and two
 * patches of one history disagree about what the history is. A history that has
 * emptied clears both properties, which is a row that redirects from nowhere.
 */
export let addresses = (had: string[]) => ({
  slug: had[0] ?? null,
  slugs: had.slice(1).join(' ') || null,
})

/** The address history a call leaves behind: the one it had, minus an
 * address forgotten, plus the address a move is leaving. Null when neither
 * happened, which is a call that must not write the property at all.
 * app_set and a space's `rename` both keep theirs this way. */
/// kept('ada', [], true, null) -> ['ada']
/// kept('bob', ['ada'], false, 'ada') -> []
/// kept('ada', ['ada'], false, null) -> null
export let kept = (
  live: string,
  had: string[],
  moving: boolean,
  drop: string | null,
) => {
  if (!moving && drop == null) return null
  let now = drop == null ? had : had.filter((s) => s != drop)
  return moving && !now.includes(live) ? [...now, live] : now
}

// The typed client over the handler, in-process or across a binding.
export type Directory = ReturnType<typeof directory>

/** Where the directory answers where `people` are: each named once. */
export let whereaboutsPath = (people: string[]) =>
  `/whereabouts?${new URLSearchParams(people.map((p) => ['person', p]))}`

/** The people a whereabouts read names: its `person`s, or, from a kernel
 * older than the read being asked as one, the body it posted. */
export let whereaboutsAsked = async (req: Request): Promise<string[]> =>
  req.method == 'POST'
    ? await req.json() as string[]
    : new URL(req.url).searchParams.getAll('person')

let remote = (via: Fetcher) => ({
  // A read, asked as one: a request that asks where people are has written
  // nothing, and what it read before still answers (lib/hops.ts `recall`).
  whereabouts: async (people: string[]): Promise<WhereaboutsRow[]> => {
    if (!people.length) return []
    let r = await via.fetch(
      new Request(`http://directory${whereaboutsPath(people)}`, {
        headers: KERNEL,
      }),
    )
    if (!r.ok) throw await answered(r)
    return await r.json() as WhereaboutsRow[]
  },
  trash: async (eids?: string[], page?: TrashPage): Promise<Trash[]> => {
    if (eids && !eids.length) return []
    let r = await via.fetch(
      new Request(
        `http://directory/trash?${trashSearch(eids, page)}`,
        { headers: KERNEL },
      ),
    )
    if (!r.ok) throw await answered(r)
    return await r.json() as Trash[]
  },
  restoreTrash: async (
    id: string,
    eids: string[],
    headers: Record<string, string> = {},
  ) =>
    restored(
      await via.fetch(
        new Request('http://directory/trash/restore', {
          method: 'POST',
          body: JSON.stringify({ id, eids }),
          headers: { ...headers, ...KERNEL },
        }),
      ),
    ),
  purgeTrash: async (id: string, eids: string[]): Promise<void> => {
    let r = await via.fetch(
      new Request('http://directory/trash/purge', {
        method: 'POST',
        body: JSON.stringify({ id, eids }),
        headers: KERNEL,
      }),
    )
    if (!r.ok) throw await answered(r)
  },
  purgeTrashEntities: async (eids: string[]): Promise<void> => {
    if (!eids.length) return
    let r = await via.fetch(
      new Request('http://directory/trash/purge-entities', {
        method: 'POST',
        body: JSON.stringify({ eids }),
        headers: KERNEL,
      }),
    )
    if (!r.ok) throw await answered(r)
  },
  apply: async (entities: Bundle[], headers: Record<string, string>) => {
    let r = await via.fetch(
      new Request('http://directory/apply', {
        method: 'POST',
        body: JSON.stringify({ entities }),
        headers,
      }),
    )
    return written(r)
  },
})

// A versioned door's read, always fresh, its rows marked with the revision the
// directory answered at (`policy`): the revision belongs to this response, not
// a shared last-response slot, since parallel reads resume in either order.
type Revised = Readonly<{ text: string; revision: number }>
let revised = async (
  via: Fetcher,
  q: string,
  hint?: string,
): Promise<Revised> => {
  let answer = await via.fetch(
    new Request(
      `http://directory/query?q=${encodeURIComponent(q)}`,
      {
        headers: {
          [EPOCH]: '1',
          [FRESH]: '1',
          [STATIC_QUERY]: '1',
          ...hint ? { [PAGE_ROUTE]: hint } : {},
        },
      },
    ),
  )
  if (!answer.ok) throw await answered(answer)
  let epoch = answer.headers.get(EPOCH)
  let text = await answer.text()
  if (
    epoch == null || !/^\d+$/.test(epoch) ||
    !Number.isSafeInteger(Number(epoch))
  ) {
    throw new Error('The directory answered without a serving revision')
  }
  return { text, revision: Number(epoch) }
}

export type Page = ReturnType<typeof paged>
type PageRead = { files?: boolean; caller?: 'member' }
type RoutePage = Awaited<ReturnType<ReturnType<typeof directoryRows>['page']>>

let appIdentity = (name: string) =>
  minted(name) || BARE.test(name) || SHORT.test(name)

// What a page says out of the rows one snapshot answered: the space (its
// row given), the app at the address, the front page, the roster when
// `every` app was read, and the asker's seat (`directory.page`).
let paged = (
  rows: ReadRow[],
  space: ReadRow | undefined,
  app: string | null | undefined,
  person: string | null | undefined,
  over: boolean,
  every: Roster,
) => {
  let meta = rows.find((row) => platformSpace(row.space))?.entity.eid
  let apps = rows.filter((row) => row.app).map(appOf)
  // The app living at the address, as `app` asks: not one that left it
  // (an app's slug falls back to the address it left, `appAbout`), and a
  // live one before one in the trash that kept it.
  let here = rows.filter((row) => app && row.app?.slug == app).map(appOf)
  let member = space &&
    rows.find((row) =>
      row.member && idOf(row.member.person) == person &&
      idOf(row.member.space) == space.entity.eid
    )?.member
  return {
    space: space ? spaceOf(space) : null,
    app: here.find((one) => !one.trashed) ?? here.at(0) ?? null,
    home: apps.find((one) => one.home && !one.trashed) ?? null,
    roster: every ? apps : null,
    ...person
      ? {
        role: member?.role ?? null,
        ...(over
          ? {
            administrative: rows.some((row) =>
              row.member &&
              idOf(row.member.person) == person &&
              row.member.role == 'owner' &&
              idOf(row.member.space) == meta
            ) ||
              platformSpace(space?.space) && member?.role == 'owner',
          }
          : {}),
        grants: grantNames(rows),
      }
      : {},
  }
}

let callerName = (row: Row | undefined) =>
  row && nameOf(row.doc?.title, row.email?.address ?? '') || null

let grantNames = (rows: Row[]): Map<string, string[]> => {
  let names = new Map<string, string[]>()
  for (let { grant } of rows) {
    if (!grant) continue
    let app = idOf(grant.app)
    let roles = names.get(app) ?? []
    roles.push(grant.access)
    names.set(app, roles)
  }
  return names
}

// A person's seats and their spaces, or the same read bounded to named spaces.
let seatMatch = (person: string, spaces?: string[]) => {
  if (spaces) {
    return line`(.member.person=${person}&.member.space=${spaces})|(.entity.eid=${spaces}&.space)`
  }
  let mine = line`.members_space.member.person=${person}`
  return line`(.member.person=${person})|(.space&${sub(mine)})`
}

// Which of a person's seats a line reads: those in `spaces`, else those of
// one `role`, else every one. A line may read more; `seatsOf` keeps these.
type Seating = { spaces?: string[]; role?: Role }

/** Read the person's seats and their spaces during a write, including
 * sign-in (`seatsOf`), or only their seats in `spaces`. A write's own reads
 * bring back nothing a `.fields` path reaches, so one role's seats are read
 * among all of them. */
export let seatsLine = (person: string, { spaces }: Seating = {}) =>
  line`${sub(seatMatch(person, spaces))}&*`

// What a seat's space is read with (`spaceOf`).
let SEAT_SPACE = ['space.slug', 'space.store', ...SPACE_PARTS]

// A role read selects its seats and projects their spaces in the same round
// trip. When the selection already names both sets of entities, request their
// components so storage gathers what each entity has. A wide field projection
// probes each space's component tables for every seat and space it selects.
let pickedSeatsLine = (person: string, { spaces, role }: Seating = {}) =>
  !spaces && role
    ? line`.member.person=${person}&.member.role=${role}&.fields=${[
      'member',
      ...SEAT_SPACE.map((f) => `member.space.${f}`),
    ]}`
    : line`${sub(seatMatch(person, spaces))}&?member&?space&${sub(SPACE_ABOUT)}`

/** A person's seats among the rows `seatsLine` read. */
export let seatsOf = (rows: Row[], person: string, role?: Role): Seat[] => {
  let seats = rows.filter((r) => r.member)
  let held = new Map(
    seats.filter((r) => idOf(r.member!.person) == person)
      .map((r) => [idOf(r.member!.space), r]),
  )
  return rows.flatMap((r) => {
    let seat = r.space && held.get(r.entity.eid)
    if (!seat || role && seat.member!.role != role) return []
    return [{
      space: spaceOf(r),
      role: seat.member!.role as Role,
      seat: seat.entity.eid,
      own: !!seat.member!.own,
    }]
  })
}

/** The space marked a person's own (`own`) among the rows `seatsLine`
 * read, if one is. */
export let ownOf = (rows: Row[], person: string): Space | undefined =>
  seatsOf(rows, person, 'owner')
    .find((s) => s.own && !platformSpace(s.space))?.space

// Each seat, grant and invitation among the rows, as `held` answers them.
let heldOf = (rows: ReadRow[]) =>
  rows.flatMap((r): Held[] => {
    let { member: m, grant: g, invite: i, invite_link: l } = r
    let at = m
      ? { held: 'seat' as const, on: m.space, who: m.person, role: m.role }
      : g
      ? { held: 'grant' as const, on: g.app, who: g.person, role: g.access }
      : i
      ? { held: 'invite' as const, on: i.to, who: i.person, role: i.role }
      : l && !r.invite_used
      ? {
        held: 'link' as const,
        on: l.to,
        who: r.entity.eid,
        role: l.roles.join(', '),
      }
      : null
    return at
      ? [{
        eid: r.entity.eid,
        held: at.held,
        on: idOf(at.on),
        person: idOf(at.who),
        role: at.role,
        sent: i?.sent ?? null,
        ...at.held == 'link'
          ? {
            link: {
              code: l!.code,
              name: l!.name ?? null,
              phone: l!.phone ?? null,
            },
          }
          : {},
      }]
      : []
  })

/** Whom a funnel step is for, and the campaign it counts under
 * (`stepper`). */
export type Stepper = { who: string | null; campaign: string; test: boolean }

/** What to call a person, where their letters go, the number they gave, and
 * whether they are a bot (@yaks/platform/bots `testIs`), whom people never
 * see (`seenIn`). */
export type Known = {
  name: string
  email: string
  phone: string | null
  bot: boolean
}

// Each person among the rows with an address, by eid (`persons`), and with
// `phones` whoever signed in with a number alone, whose `email` is empty.
let personsOf = (rows: Row[], phones = false): Map<string, Known> =>
  new Map(
    rows.flatMap((row) =>
      row.email || phones && row.person && row.phone
        ? [
          [row.entity.eid, {
            name: nameOf(row.doc?.title, row.email?.address ?? '') ||
              (row.phone?.number ?? ''),
            email: row.email?.address ?? '',
            phone: row.phone?.number ?? null,
            bot: testIs(row),
          }] as const,
        ]
        : []
    ),
  )

/** Who in a space's people `viewer` sees (@yaks/platform/bots `seenBy`):
 * everyone holding or offered a place, but a bot only to another bot. */
export let seenIn = <L extends Pick<Listing, 'held' | 'persons'>>(
  listing: L,
  viewer: string,
): L => {
  let bots = new Set(
    [...listing.persons].flatMap(([eid, p]) => p.bot ? [eid] : []),
  )
  let seen = seenBy(bots, viewer)
  return {
    ...listing,
    held: listing.held.filter((h) => seen(h.person)),
    persons: new Map([...listing.persons].filter(([eid]) => seen(eid))),
  }
}

/** A person's whole listing (tools.ts `app_list`): their seats, the meta
 * space's left out as `seats` leaves it; every app in those spaces and what is
 * bound to each; and, in the spaces they own, who holds or is offered a place
 * in the space or its apps, and what to call each of them (people.ts). */
export type Listing = {
  fee?: number
  freeMonthly: number | null
  seats: Seat[]
  apps: App[]
  drafts: Map<string, string[]>
  bound: Bundle[]
  held: Held[]
  persons: Map<string, Known>
  /** what of each space's month nothing has measured (budget.ts) */
  unsure: Map<string, Unmeasured>
}

// The arms of a read answering who holds or is offered a place in the spaces
// `at` walks to, and their apps: each place by the row that holds it and its
// walk to the space, and whom it names by the same walk back from them
// (`people`, `listing`).
let placed = (at: Built, offers = true) => {
  let places = [
    ['member', line`space${sub(at)}`],
    ['grant', line`app.app.space${sub(at)}`],
    ...offers
      ? [
        ['invite', line`to${sub(at)}`],
        ['invite', line`to.app.space${sub(at)}`],
      ] as const
      : [],
  ] as const
  return [
    ...places.map(([held, to]) => line`(.${held}.${sub(to)})`),
    ...places.map(([held, to]) =>
      line`(.${held}s_person.${held}.${
        sub(to)
      }&?person&?email&?doc&?phone&?test&?newcomer)`
    ),
    ...offers
      ? [
        line`(.invite_link.to${sub(at)}&!invite_used)`,
        line`(.invite_link.to.app.space${sub(at)}&!invite_used)`,
      ]
      : [],
  ]
}

// A listing out of the rows one read answered: only what stands in the
// person's spaces is kept, and who is in a space, and what to call them, only
// where they own it, since that is the owner's alone (people.ts).
let listed = (rows: ReadRow[], person: string): Listing =>
  listedIn(
    rows,
    seatsOf(rows, person).filter((s) => !platformSpace(s.space)),
    person,
  )

// The same over seats already known (`listingIn`), as `viewer` sees it.
let listedIn = (rows: ReadRow[], seats: Seat[], viewer: string): Listing => {
  let spaces = new Set(seats.map((s) => s.space.eid))
  let apps = rows.filter((r) => r.app && spaces.has(idOf(r.app.space)))
    .map(appOf)
  let eids = new Set(apps.map((a) => a.eid))
  let owned = new Set(
    seats.filter((s) => s.role == 'owner').map((s) => s.space.eid),
  )
  let theirs = new Set([
    ...owned,
    ...apps.filter((a) => owned.has(a.space)).map((a) => a.eid),
  ])
  let held = heldOf(rows).filter((h) => theirs.has(h.on))
  let named = new Set(held.map((h) => h.person))
  let platform = rows.find((row) => platformSpace(row.space))
  let people = seenIn({
    held,
    persons: new Map(
      [...personsOf(rows, true)].filter(([eid]) => named.has(eid)),
    ),
  }, viewer)
  return {
    ...platform ? { fee: platform.fee?.bps ?? 0 } : {},
    freeMonthly: freeBudgetOf(platform),
    unsure: unmeasuredBy(rows),
    seats,
    apps,
    drafts: openDraftIds(apps, draftRowsByApp(rows)),
    bound: rows.map(({ policy: _, ...row }) => row as Bundle)
      .filter((row) => {
        let app = (row.binding as { app?: Id } | undefined)?.app
        return app != null && eids.has(idOf(app))
      }),
    ...people,
  }
}

// Every read carries the directory's revision. The app and the homes it borrows
// from select declarations written by one directory commit.
// Address lookups select one app, routing the app and the front page; the
// bare address of a space reads its roster (`page`), and other roster
// consumers explicitly ask apps().
//
// A request asks once. The door, the reach it answers over and the tool itself
// each ask who the caller is and where they sit, and within one request those
// are one moment, so a line already asked is answered from what came back
// until the request writes to the directory, by this client or any other door
// (hops.ts `recall`). Each answer holds the revision it was read at: every
// directory read is a round trip from wherever the request landed (T-130730).
// What is kept is the text: every caller parses rows of its own.
export let directory = (
  via: Fetcher,
  options: ServingDirectoryOptions & { memory?: object; git?: GitStorage } = {},
) => {
  let serving = servingDirectory(via, options)
  let door = remote(via)
  let memory = options.memory && routesOf<RoutePage>(options.memory)
  let change = <T>(bundles: Bundle[] | null, write: () => Promise<T>) =>
    options.memory ? changingRoutes(options.memory, bundles, write) : write()
  let decoded = ({ text, revision }: Revised): ReadRow[] =>
    (JSON.parse(text) as Row[]).map((row) => ({
      ...row,
      policy: { revision },
    }))
  let query = (
    q: string,
    read = () => revised(serving, q),
  ): Promise<ReadRow[]> =>
    recall(META_STORE, `${EPOCH} ${q}`, read, true, decoded)
  let pageQuery = (q: string, space: string, app: string | null) => {
    let regional = options.regional
    if (!regional || !regionalSpace(regional.spaces, space)) return query(q)
    let { region, door } = regional
    return query(q, async () => {
      let tags = { request: 'regional route read', region }
      let looked = await elapsed(
        'regional_route_wait',
        () => regionalLook(() => door.regionalRead(q), options.time ?? system),
        region,
      ).catch((e) => {
        caught(e, tags)
        return null
      })
      if (looked?.answer) {
        return { text: looked.answer.body, revision: looked.answer.revision }
      }
      return revised(
        serving,
        q,
        looked?.reachable ? JSON.stringify([region, space, app]) : undefined,
      )
    })
  }
  let rows = directoryRows({
    query,
    batch: (q) =>
      recall(
        META_STORE,
        `${EPOCH} ${q}`,
        () => revised(serving, q),
        true,
        ({ text, revision }) =>
          (JSON.parse(text) as Row[][]).map((rows) =>
            rows.map((row) => ({ ...row, policy: { revision } }))
          ),
      ),
    held: (q) =>
      holding<Revised>(META_STORE, `${EPOCH} ${q}`, true)?.then(decoded),
    count: (q) =>
      recall(
        META_STORE,
        `${EPOCH} ${q}`,
        () => revised(serving, q),
        true,
        ({ text }) => (JSON.parse(text) as { count: number }).count,
      ),
    pageQuery,
    git: options.git,
    apply: (bundles, headers) =>
      change(bundles, () => door.apply(bundles, headers)),
    whereabouts: door.whereabouts,
    trash: door.trash,
    restoreTrash: (...args) => change(null, () => door.restoreTrash(...args)),
    purgeTrash: (...args) => change(null, () => door.purgeTrash(...args)),
    purgeTrashEntities: (...args) =>
      change(null, () => door.purgeTrashEntities(...args)),
    get stale() {
      return serving.stale
    },
  })
  let page = rows.page
  return Object.assign(rows, {
    page: async (
      slug: string,
      app?: string | null,
      person?: string | null,
      over = false,
      every: Roster = !app,
      detail: boolean | PageRead = false,
      admits?: (page: RoutePage) => boolean,
    ): Promise<RoutePage & { remembered?: number }> => {
      let wanted = typeof detail == 'boolean' ? { files: detail } : detail
      let read = (refreshing?: true): Promise<RoutePage> => {
        let look = refreshing
          ? directory(via, { ...options, memory: undefined, copyFirst: false })
            .page
          : page
        return look(slug, app, person, over, every, wanted)
      }
      if (
        !memory || !admits || over || every !== !app || wanted.files ||
        wanted.caller
      ) return read()
      let { value, remembered } = await memory.read(
        JSON.stringify([slug, app ?? null, person ?? null]),
        (options.time ?? system).now,
        read,
        (value) => admits(value) ? value.space?.eid ?? null : null,
        (work) =>
          background(
            apart(work).catch((error) => {
              caught(error, { request: 'refresh route', space: slug, app })
            }),
          ),
      )
      return remembered
        ? {
          ...value,
          remembered,
          app: value.app && { ...value.app, remembered },
          home: value.home && { ...value.home, remembered },
        }
        : value
    },
  })
}

// What this request's reads found, kept with the request (hops.ts `ambient`)
// and answering no other, since a client outlives a request (`directoryOf`
// holds one an isolate long), and shared by every client the request reads
// through, as a line already read is (hops.ts `recall`). Each is kept with
// where the request stood in its directory writes then (hops.ts `wrote`): it
// answers until the request writes there. `apps` is every app of each space a
// page named whole (`page` with `every`) or an Operator reaches (`reaches`),
// by the space's eid, so a request asks a space's apps once. `live` is the
// apps out of the trash of each space a person sits in (`reachable`), which
// reads none of a trash that only grows. `invited` is the
// invitations standing for the person a page asked about, by the space or app
// each is to, so `invite` asks nothing more of them; a space or app the read
// held with no invitation to it is known to have none.
type Kept = Map<string, { at: number; apps: App[] }>
type Found = {
  apps: Kept
  live: Kept
  invited?: {
    at: number
    person: string
    to: Map<string, { eid: string; role: string } | null>
  }
}
let requests = new WeakMap<Tally, Found>()
let found = () => {
  let tally = ambient()
  if (!tally) return undefined
  let held = requests.get(tally)
  if (!held) requests.set(tally, held = { apps: new Map(), live: new Map() })
  return held
}

// The apps a read found of each of `spaces`, kept for this request's `apps`
// of them (or its `live` ones), as of where it stood in its directory writes
// before reading.
let keep = (
  spaces: Iterable<string>,
  apps: App[],
  since?: number,
  into: 'apps' | 'live' = 'apps',
) => {
  let mine = found()
  if (!mine || since == null) return
  for (let space of spaces) {
    mine[into].set(space, {
      at: since,
      apps: apps.filter((app) => app.space == space),
    })
  }
}

/** The directory's decisions over a write's own transaction, for a hook
 * deciding inside it (facets/directory-graph.ts, facets/signin-graph.ts): its
 * reads are the write's, and it writes nothing itself. Over a synchronous
 * store they answer synchronously, so the write stays inside the transaction
 * its storage holds open only until the body returns (a Durable Object's
 * `transactionSync`). An `async` step here commits the write half way, and a
 * write that then lost its serving fence kept what it had done: a new
 * person's sign-in was spent by the try that lost, and refused the code on
 * the try that won (T-316). */
export let inside = (tx: Tx) =>
  decisions((q) => tx.read(q) as Row[] | Promise<Row[]>)

/** What minting a person their space decides, over `read`: each answer is a
 * promise only when a read it took was one (@yaks/fp `after`). The
 * directory's client asks them over its own reads (`directoryRows`), and a
 * write's hook over the write's (`inside`). */
export let decisions = (
  read: (q: Line) => Row[] | Promise<Row[]>,
  seatQuery = seatsLine,
  held: (q: Line) => Row[] | Promise<Row[]> | undefined = () => undefined,
) => {
  let one = (q: Line) => after(read(q), (rows) => rows[0])
  // Some of a person's seats: out of every seat of theirs where the reader
  // already holds them (a page that read them all ahead asks no more), else
  // read as `which` says.
  let seating = (person: string, which: Seating, role?: Role) =>
    after(
      held(seatQuery(person)) ?? read(seatQuery(person, which)),
      (rows) =>
        seatsOf(rows, person, role).filter((s) =>
          !which.spaces || which.spaces.includes(s.space.eid)
        ),
    )
  let claimOwn = (
    person: string,
    seats: Seat[],
    row?: Row,
    want?: string,
  ): Bundle[] | Promise<Bundle[]> => {
    if (!row || seats.some((s) => s.role == 'owner')) return []
    let chosen = !!want && SLUG.test(want) && !unspaced(want)
    return after(
      chosen ? self.space(want!) : null,
      (taken) =>
        after(
          chosen && !taken ? want! : self.free(slugOf(row)),
          (slug) =>
            after(
              self.minting(person, slug, slug, { own: true }, seats),
              (minted) => minted.entities,
            ),
        ),
    )
  }
  let self = {
    // An empty query operand matches absence. A missing slug names no space.
    space: (slug: string) =>
      slug
        ? after(
          one(line`.space.slug=${slug}&${sub(SPACE_ABOUT)}`),
          (row) => row ? spaceOf(row) : null,
        )
        : null,
    // The space that left `slug` and still answers there.
    formerly: (slug: string) =>
      after(
        read(line`.former&.space&${sub(SPACE_ABOUT)}`),
        (rows) =>
          rows.map(spaceOf)
            .find((s) => s.slug != slug && s.slugs.includes(slug)) ?? null,
      ),
    claimed: (slug: string, by?: string) =>
      after(
        self.formerly(slug),
        (was): Bundle[] =>
          !was || was.eid == by ? [] : [{
            entity: { eid: was.eid },
            former: addresses(was.slugs.filter((s) => s != slug)),
          }],
      ),
    // A person's seats, or those of one `role`.
    seated: (person: string, role?: Role): Seat[] | Promise<Seat[]> =>
      !person ? [] : seating(person, { role }, role),
    // A person's seats in `spaces`, read by key.
    seatedIn: (
      person: string,
      spaces: string[],
      role?: Role,
    ): Seat[] | Promise<Seat[]> =>
      !person || !spaces.length ? [] : seating(person, { spaces }, role),
    seats: (person: string, role?: Role) =>
      after(
        self.seated(person, role),
        (seats) => seats.filter((s) => !platformSpace(s.space)),
      ),
    // The name itself, else numbered until nothing answers to it.
    free: (base: string, n = 2, slug = base): string | Promise<string> =>
      unspaced(slug) ? self.free(base, n + 1, `${base}${n}`) : after(
        self.space(slug),
        (taken) => taken ? self.free(base, n + 1, `${base}${n}`) : slug,
      ),
    // `operator` is the name its Operator was given (space_new `operator`),
    // else one is picked clear of the Operators they already reach.
    minting: (
      person: string,
      slug: string,
      title: string,
      { own = false, operator }: { own?: boolean; operator?: string } = {},
      seats?: Seat[],
    ) => {
      let eid = crypto.randomUUID()
      return after(
        together([
          self.claimed(slug),
          seats ?? self.seats(person),
          one(line`.entity.eid=${person}&?started`),
        ]),
        ([claims, seats, row]) => {
          let others = seats.map((s) => ({
            eid: s.space.eid,
            name: s.space.operator,
          }))
          let name = operator
            ? named(operator, others)
            : christened(eid, others)
          let first = !row?.started && !seats.some((s) => s.role == 'owner')
          return {
            eid,
            entities: [
              {
                entity: { eid: person },
                person: {},
                ...(first ? { started: { space: eid } } : {}),
              },
              {
                entity: { eid },
                doc: { title },
                space: { slug, store: spaceHandle(slug, eid) },
                operator: { name },
                ...(first ? {} : { starter: { dollars: 0 } }),
              },
              // Its eid chosen here too, not a `$seat` the store resolves: a
              // batch decided inside a write (`owning`) is past resolving one.
              {
                entity: { eid: crypto.randomUUID() },
                member: {
                  space: eid,
                  person,
                  role: 'owner',
                  ...(own ? { own } : {}),
                },
              },
              ...claims,
            ] as Bundle[],
          }
        },
      )
    },
    owning: (
      person: string,
      want?: string,
      as?: Row,
    ): Bundle[] | Promise<Bundle[]> =>
      after(
        together([self.seats(person), as ?? one(line`.entity.eid=${person}`)]),
        ([seats, row]) => claimOwn(person, seats, row, want),
      ),
    // A sign-in can say where an existing seat lands, or mint a new person's
    // space in the same transaction. Both use the seats already read here.
    // `mint` false is an app's sign-in (T-9173): an existing space still
    // lands, and nothing is minted.
    landing: (
      person: string,
      as?: Row,
      mint = true,
    ): Bundle[] | Promise<Bundle[]> =>
      after(self.seats(person), (seats) => {
        let own = seats.find((s) => s.role == 'owner' && s.own)?.space
        return own
          ? [{ entity: { eid: own.eid }, space: { slug: own.slug } }]
          : mint
          ? claimOwn(person, seats, as)
          : []
      }),
  }
  return self
}

// How many rows one page of a read of every space or app holds (`inPages`):
// a few tens of milliseconds of the directory's compute.
let PAGED = 250

// How many spaces one read of their apps names (`allApps`, `meteredApps`).
let SPACES = 50

// Read only the fields the hourly jobs use. Projecting avoids hydrating
// unrelated rows (including text) while the directory serves requests.
let SPACE_METER = joined(
  [
    'plan',
    'comped',
    'comp',
    'plan_trial',
    'overage',
    'budget',
    'starter',
    'visitor_share',
    'files_extra',
    'limits_told',
    'meter',
    'operator',
    'trashed',
  ].map((part) => line`?${part}`),
  '&',
)

// What the meter reads of an app: where its bytes are, its last reading,
// and whether it is in the trash.
let METERED = [
  'app.space',
  'app.slug',
  'app.store',
  'app.files',
  'app.blobs',
  'former.slug',
  'meter',
  'trashed',
]

// An app's deploys a page at a time by version, which the unique index on
// (app, version) holds, so each page seeks past the last. By eid no index
// holds the order, and every page read and sorted all of them.
// The commits an isolate has read, by SHA, newest last (`commitsAt`).
let COMMITS = 2_000
let commitsRead = new Map<string, NonNullable<Row['commit']>>()

let byVersion: Paging<Row> = {
  order: line`&.order=deploy.version`,
  past: (last) => line`&.deploy.version>${last.deploy?.version ?? 0}`,
}

/** Directory decisions over supplied reads and writes. The binding client
 * above owns revisions, request caching and transport recovery. */
export let directoryRows = (rows: {
  trash?: (eids?: string[], page?: TrashPage) => Promise<Trash[]>
  restoreTrash?: (
    id: string,
    eids: string[],
    headers: Record<string, string>,
  ) => Promise<Restored>
  purgeTrash?: (id: string, eids: string[]) => Promise<void>
  purgeTrashEntities?: (eids: string[]) => Promise<void>
  whereabouts?: (people: string[]) => Promise<WhereaboutsRow[]>
  query: (q: Line) => Promise<ReadRow[]>
  /** each bundle's rows of a line of several, read in one request */
  batch?: (q: Line) => Promise<ReadRow[][]>
  /** what `query` answered at `q` earlier in this request, if it did and
   * would answer the same again; nothing for a reader that keeps nothing */
  held?: (q: Line) => Promise<ReadRow[]> | undefined
  git?: GitStorage
  /** how many entities a `.count` line matches, which only a reader that
   * says a number asks */
  count?: (q: Line) => Promise<number>
  pageQuery?: (
    q: Line,
    space: string,
    app: string | null,
  ) => Promise<ReadRow[]>
  apply: (
    entities: Bundle[],
    headers: Record<string, string>,
  ) => Promise<Bundle[]>
  readonly stale?: boolean
}) => {
  let { query, pageQuery } = rows
  let one = async (q: Line) => (await query(q))[0]
  // A read about each of these apps, and none about no app: an empty list
  // would say `.app=`, which is a question about rows naming none.
  let many = (apps: Pick<App, 'eid'>[], about: (eids: string[]) => Line) =>
    apps.length ? query(about(apps.map((a) => a.eid))) : Promise.resolve([])
  // Every match of `q`, a page at a time. The directory computes one read
  // whole while every request behind it waits, so a read of thousands of rows
  // is a stall; each page is a request of its own, and others are answered
  // between them.
  let inPages = (q: Built) => directoryPages(query, q, PAGED, byId)
  // The commits releases name, by SHA. A commit is its content, so one read
  // once stands for good: an isolate keeps what it read (`COMMITS`).
  let commitsAt = async (shas: string[]) => {
    let out = new Map<string, NonNullable<Row['commit']>>()
    let missing = []
    for (let sha of new Set(shas)) {
      let held = commitsRead.get(sha)
      if (held) out.set(sha, held)
      else missing.push(sha)
    }
    for (let i = 0; i < missing.length; i += 100) {
      for (
        let row of await query(
          line`.entity.eid=${missing.slice(i, i + 100)}&.commit`,
        )
      ) {
        out.set(row.entity.eid, row.commit!)
        if (row.commit?.tree && row.commit.message != null) {
          commitsRead.set(row.entity.eid, row.commit)
          if (commitsRead.size > COMMITS) {
            commitsRead.delete(commitsRead.keys().next().value!)
          }
        }
      }
    }
    return out
  }
  let noted = (
    releases: ReturnType<typeof deployOf>[],
    commits: Map<string, NonNullable<Row['commit']>>,
  ) => {
    for (let v of releases) {
      if (!v.commit) continue
      let commit = commits.get(v.commit)
      if (!commit?.tree || commit.message == null) {
        throw new Error(`release v${v.version}: missing commit ${v.commit}`)
      }
      v.message = commit.message
      v.tree ??= commit.tree
    }
    return releases
  }
  let commitNotes = async (releases: ReturnType<typeof deployOf>[]) =>
    noted(
      releases,
      await commitsAt(releases.flatMap((v) => v.commit ? [v.commit] : [])),
    )
  let decided = decisions(query, pickedSeatsLine, rows.held)
  let held = (to: string, person: string) => {
    let invited = found()?.invited
    return invited?.person == person && invited.at == wrote(META_STORE)
      ? invited.to.get(to)
      : undefined
  }
  let write = (
    mutation: { entities: Bundle[] },
    headers: Record<string, string> = {},
  ): Promise<Bundle[]> =>
    writing(META_STORE, () => rows.apply(mutation.entities, headers))
  // What a filter on one person answers. A filter resolves an eid to an
  // entity, so a person the meta store has never seen — someone who signed in
  // before it kept a row — makes the question itself unanswerable: no row,
  // nothing held. Nobody at all (an empty person, `member` below) holds
  // nothing either. Both are asked at once, since `seated` is the first step
  // of every signed-in call (mcp.ts `door`) and each read waited on in turn is
  // a round trip under every tool; the answer for a person with no row is
  // never read, and its refusal is nobody's to report.
  let theirs = async (person: string, held: Line) => {
    if (!person) return []
    let asked = query(held)
    if (!(await one(line`.entity.eid=${person}`))) {
      asked.catch(() => {})
      return []
    }
    return await asked
  }
  // The `operator_reach` rows on one side, each with the live space on the
  // other, in one read: of the space by its eid, or by a walk to it, kept to
  // its eid once known.
  let reaching = async (
    side: 'space' | 'operator',
    other: 'space' | 'operator',
    on: string | Walk,
  ): Promise<Reach[]> => {
    let at = typeof on == 'string' ? line`=${on}` : on.path
    let reached = line`.operator_reachs_${other}.operator_reach.${side}${
      sub(at)
    }`
    // The spaces an Operator reaches come with their apps, which is what it
    // asks of them next (grants.ts `narrowed`): this request's `apps` of
    // them is answered from this read.
    let withApps = other == 'space'
    let since = wrote(META_STORE)
    let [got, eid] = await Promise.all([
      query(
        line`(.operator_reach.${side}${sub(at)})|(.space&${sub(reached)}&${
          sub(SPACE_ABOUT)
        })${
          sub(
            withApps ? line`|(.app.space${sub(reached)}&${sub(ABOUT)})` : NONE,
          )
        }`,
      ),
      typeof on == 'string' ? on : on.eid,
    ])
    let rows = got.filter((r) =>
      r.operator_reach && idOf(r.operator_reach[side]) == eid
    )
    let spaces = new Map(
      got.filter((r) => r.space).map((r) => [r.entity.eid, spaceOf(r)]),
    )
    if (withApps) {
      keep(
        spaces.keys(),
        got.filter((r) => r.app).map(appOf),
        since,
      )
    }
    return rows.flatMap((r) => {
      let space = spaces.get(idOf(r.operator_reach![other]))
      return space && !space.trashed
        ? [{
          eid: r.entity.eid,
          space,
          role: r.operator_reach!.role,
          ...r.operator_reach!.by ? { by: idOf(r.operator_reach!.by) } : {},
        }]
        : []
    })
  }
  // Named, because two of the questions below are asked in terms of the
  // others: a person's own space is read, minted, and read back.
  let appGrants = async (app: App, person: string) => {
    if (!person) return []
    let rows = await query(line`.grant.app=${app.eid}&.grant.person=${person}`)
    return rows.flatMap((row) =>
      row.grant
        ? [{
          eid: row.entity.eid,
          access: row.grant.access,
          build: !!row.grant.build,
        }]
        : []
    )
  }

  let self = {
    get stale() {
      return !!rows.stale
    },
    // Ask again what this request already asked: what another request wrote
    // since is read, rather than this request's first answer (versions.ts
    // `waiting` watches another's release lift its fence).
    reread: () => forget(META_STORE),
    git: rows.git,
    // A write that changes the directory: a batch of bundles, each minting at
    // an eid its author chose (T-32455), answered as applied.
    apply: write,
    trash: (eids?: string[], page?: TrashPage): Promise<Trash[]> => {
      if (!rows.trash) {
        throw new Refused('this directory has no retained trash')
      }
      return rows.trash(eids, page)
    },
    restoreTrash: (
      id: string,
      eids: string[],
      headers: Record<string, string> = {},
    ): Promise<Restored> => {
      if (!rows.restoreTrash) {
        throw new Refused('this directory cannot restore trash')
      }
      return writing(META_STORE, () => rows.restoreTrash!(id, eids, headers))
    },
    purgeTrash: (id: string, eids: string[]): Promise<void> => {
      if (!rows.purgeTrash) {
        throw new Refused('this directory cannot purge trash')
      }
      return rows.purgeTrash(id, eids)
    },
    purgeTrashEntities: (eids: string[]): Promise<void> => {
      if (!rows.purgeTrashEntities) {
        throw new Refused('this directory cannot purge trash')
      }
      return rows.purgeTrashEntities(eids)
    },
    // One filter line, answered as rows: a read the questions below don't
    // name (connections.ts `connectionsOf`), asked through this client so it
    // travels with whatever else this moment asks. The rows are as the store
    // keeps them, each reference an eid: the door names a person's for the
    // people who read it (listing.ts `named`), and these readers compare eids.
    read: async <Q extends string>(asked: Q & Asked<Q>): Promise<Bundle[]> =>
      unnamed((await query(asked as Line)).map(({ policy: _, ...row }) => row))
        .map((row) => row as Bundle),
    // How many entities `asked` matches, counted where they are kept: a page
    // that says a number reads none of the rows it counts (admin.ts).
    count: (asked: Built): Promise<number> => {
      if (!rows.count) {
        throw new Error('This directory cannot count: it was given no count')
      }
      return rows.count(line`${sub(asked)}&.count`)
    },
    whereabouts: (people: string[]): Promise<WhereaboutsRow[]> =>
      rows.whereabouts?.(people) ??
        (people.length
          ? self.read(line`.whereabouts.person=${people}&*`)
          : Promise.resolve([])),
    // A credential's row and its person's row, in one read: whether the
    // person still stands, and the row whose `cancelled` mark ends the
    // credential (browser-sessions.ts, grants.ts `shelf`, identity.ts
    // `unwrapped`). The directory is one strongly consistent store, so a
    // credential ended here is ended for every caller at once.
    credential: async (eid: string, person: string) => {
      let rows = (await query(line`.entity.eid=${[eid, person]}`))
        .map(({ policy: _, ...row }): Row => row)
      let owner = rows.find((r) => r.entity.eid == person) ?? null
      return {
        owner,
        present: !!owner?.person && !owner.trashed,
        row: rows.find((r) => r.entity.eid == eid) ?? null,
      }
    },
    browserSession: async (eid: string, person: string) => {
      let rows = await query(
        line`.entity.eid=${[
          eid,
          person,
        ]}&?person&?trashed&?sessions_ended&?browser_session&?cancelled`,
      )
      let owner = rows.find((r) => r.entity.eid == person)
      let row = rows.find((r) => r.entity.eid == eid)
      return {
        ended: !!owner?.sessions_ended,
        present: !!owner?.person && !owner.trashed,
        cancelled: !!row?.cancelled,
        session: row?.browser_session
          ? {
            ...row.browser_session,
            eid,
            person: idOf(row.browser_session.person),
            via: idOf(row.browser_session.via),
          }
          : null,
      }
    },
    // The accounts a person connected as themselves (chat.ts `ownLinks`),
    // which Profile names beside its other reads.
    ownConnections: async (person: string): Promise<Bundle[]> =>
      unnamed(
        (await query(
          line`.connection.owner=${person}&.secret.value&*`,
        )).map(({ policy: _, ...row }) => row),
      ).map((row) => row as Bundle),
    browserSessions: async (person: string): Promise<BrowserSession[]> =>
      (await query(
        line`.browser_session.person=${person}&!cancelled&.browser_session.until>now&?created`,
      ))
        .map((row) => ({
          ...row.browser_session!,
          eid: row.entity.eid,
          person,
          via: idOf(row.browser_session!.via),
          at: row.created?.at,
        })),
    hasPerson: async (eid: string) =>
      !!await one(line`.entity.eid=${eid}&.person&!trashed`),
    stamp: (mutation: { entities: Bundle[] }, headers = {}) =>
      write(mutation, { ...headers, 'x-yak-kernel': '1' }),
    space: async (slug: string) => await decided.space(slug),
    platform: async () => {
      let row = await one(
        line`.space.store=${PLATFORM_SPACE}&${sub(SPACE_ABOUT)}`,
      )
      return row ? spaceOf(row) : null
    },
    freeBudget: async () => freeBudgetOf(await one(FREE_BUDGET_QUERY)),
    withBudget: async (space: Space): Promise<Space> =>
      usesFreeBudget(space)
        ? { ...space, freeMonthly: await self.freeBudget() }
        : space,
    // A page needs the space, its two possible apps and the seat of whoever
    // is asking, together. Filtering through app.space and member.space
    // avoids an earlier trip just to learn the space eid; the same
    // authoritative snapshot answers the whole route. `role` is said only
    // when a person was asked about: their role, or null for no seat. With no
    // app named it is the space's bare address, where the front page or else
    // the listing of every app answers, so the read is every app (`roster`,
    // oldest first, as `apps` says) and the listing asks nothing more. A door
    // admitting a call that names an app asks for `every` app too, for what
    // its answer says about the space (agent.ts `answered`): the apps out of
    // the trash, beside those at the address in it (directory-route.ts
    // `pageLine`). A space's trash only grows, and every call into it would
    // otherwise read all of it. A page drawn beside the space's Operator asks
    // for its `live` apps alone, kept as the request's `live` read.
    page: async (
      slug: string,
      app?: string | null,
      person?: string | null,
      over = false,
      every: Roster = !app,
      { files, caller }: PageRead = {},
    ) => {
      let seat = person
        ? chain([
          line`|(.member.space.space.slug=${slug}&.member.person=${person})`,
          ...caller == 'member' ? [] : [
            line`|(.grant.app.app.space.space.slug=${slug}&.grant.person=${person})`,
            line`|(.invite.to.space.slug=${slug}&.invite.person=${person})`,
            line`|(.invite.to.app.space.space.slug=${slug}&.invite.person=${person})`,
            line`|(.browser.by=${person})`,
            line`|(.entity.eid=${person}&?doc&?email&?desk_skin&?desk_sidecar)`,
          ],
          ...over
            ? [
              line`|(.space.store=${PLATFORM_SPACE})`,
              line`|(.member.space.space.store=${PLATFORM_SPACE}&.member.person=${person})`,
            ]
            : [],
        ])
        : NONE
      let epoch = wrote(META_STORE)
      let views = files && !every
      let asked = pageLine(slug, app, every, seat, views)
      let rows =
        await (!person && !over && every === !app && pageQuery
          ? pageQuery(asked, slug, app ?? null)
          : query(asked))
      let mine = epoch != null && epoch == wrote(META_STORE)
        ? found()
        : undefined
      if (mine && person && caller != 'member') {
        let to = new Map<string, { eid: string; role: string } | null>(
          rows.filter((row) => row.space || row.app)
            .map((row) => [row.entity.eid, null]),
        )
        for (let row of rows) {
          if (row.invite && idOf(row.invite.person) == person) {
            to.set(idOf(row.invite.to), {
              eid: row.entity.eid,
              role: row.invite.role,
            })
          }
        }
        mine.invited = { at: epoch!, person, to }
      }
      let page = paged(
        rows,
        rows.find((row) => row.space?.slug == slug),
        app,
        person,
        over,
        every,
      )
      if (mine && page.space && page.roster && !app) {
        mine[every == 'live' ? 'live' : 'apps'].set(page.space.eid, {
          at: epoch!,
          apps: page.roster,
        })
      }
      // The browsers whose guest work the person claimed (attribution.ts
      // `browsersOf`), read in this same trip.
      let said: Page & {
        browsers?: string[]
        title?: string | null
        skin?: string
        sidecar?: SidecarFold
        releaseViews?: NonNullable<Row['release_view']>[]
      } = page
      if (views) {
        said = {
          ...said,
          releaseViews: rows.flatMap(({ app, release_view: view }) =>
            view?.source && view.source == app?.source &&
              (app.access == 'public' || app.access == 'open')
              ? [view]
              : []
          ),
        }
      }
      if (person && caller != 'member') {
        let caller = rows.find((row) => row.entity.eid == person)
        said = {
          ...said,
          title: callerName(caller),
          ...caller?.desk_skin?.name ? { skin: caller.desk_skin.name } : {},
          ...caller?.desk_sidecar ? { sidecar: caller.desk_sidecar } : {},
          browsers: rows.filter((row) =>
            row.browser?.by && idOf(row.browser.by) == person
          ).map((row) => instrumentEid(row.entity.eid)),
        }
      }
      return said
    },
    // A space and the caller's seat in one read, with their name where
    // requested. An object knows the space's eid and a page route its slug.
    seat: async (
      at: string | { slug: string },
      person: string,
      over = false,
      { caller = false }: { caller?: boolean } = {},
    ) => {
      let space = typeof at == 'string'
        ? line`.entity.eid=${at}&.space`
        : line`.space.slug=${at.slug}`
      let member = typeof at == 'string'
        ? line`.member.space=${at}`
        : line`.member.space.space.slug=${at.slug}`
      let rows = await query(
        chain([
          line`(${sub(space)}&${sub(SPACE_ABOUT)})`,
          line`|(${sub(member)}&.member.person=${person})`,
          ...caller ? [line`|(.entity.eid=${person}&?doc&?email)`] : [],
          ...over
            ? [
              line`|(.space.store=${PLATFORM_SPACE})`,
              line`|(.member.space.space.store=${PLATFORM_SPACE}&.member.person=${person})`,
            ]
            : [],
        ]),
      )
      let page = paged(
        rows,
        rows.find((row) =>
          row.space &&
          (typeof at == 'string'
            ? row.entity.eid == at
            : row.space.slug == at.slug)
        ),
        null,
        person,
        over,
        false,
      )
      let who = caller
        ? rows.find((row) => row.entity.eid == person)
        : undefined
      return {
        ...page,
        ...caller
          ? {
            title: callerName(who),
            email: who?.email?.address ?? null,
            own: rows.some((row) =>
              row.member?.own && row.member.role == 'owner' &&
              idOf(row.member.person) == person &&
              idOf(row.member.space) == page.space?.eid
            ),
          }
          : {},
      }
    },
    // The page of the one space among the person's seats holding a live app
    // at `app`: what a call naming an app and no space means (tool.ts
    // `ownSpace`), in the same one snapshot as `page`. `holding` is every
    // such space, so a caller whose two spaces each hold the app is asked
    // which, and `page` is said only when one does. The meta space is the
    // platform's, never a space a call means without naming it. Null is a
    // directory that cannot say it in one read (grants.ts `narrowed`), and
    // the caller asks the long way.
    holding: async (
      app: string,
      person: string,
      over = false,
      every = false,
    ): Promise<{ holding: Space[]; page: Page | null } | null> => {
      if (!person) return { holding: [], page: null }
      let mine = line`members_space.member.person=${person}`
      let held = line`apps.app.slug=${app}`
      let at = line`.app.slug=${app}&.app.space.${sub(mine)}`
      let which = every
        ? line`((.app.space.${sub(mine)}&.app.space.${sub(held)}&${
          sub(LIVE)
        })|(${sub(at)}))`
        : line`((${sub(at)})|(.home&.app.space.${sub(mine)}&.app.space.${
          sub(held)
        }))`
      let rows = await query(chain([
        line`(.space&.${sub(mine)}&.${sub(held)}&${sub(SPACE_ABOUT)})|(${
          sub(which)
        }&${sub(ABOUT)})`,
        line`|(.member.person=${person})`,
        line`|(.grant.person=${person}&.grant.app.app.space.${sub(held)})`,
        over ? line`|(.space.store=${PLATFORM_SPACE})` : NONE,
      ]))
      let meta = rows.find((row) => platformSpace(row.space))
      let apps = rows.filter((row) => row.app).map(appOf)
      let holding = rows.filter((row) =>
        row.space && !platformSpace(row.space) &&
        apps.some((one) =>
          one.slug == app && !one.trashed && one.space == row.entity.eid
        )
      ).map(spaceOf).filter((space) => !space.trashed)
      if (holding.length != 1) return { holding, page: null }
      let [space] = holding
      // The page's rows: this space's own, and the caller's seat in the
      // platform's where the door says `over`.
      let theirs = new Set(
        apps.filter((one) => one.space == space.eid).map((one) => one.eid),
      )
      let here = (eid: Id) =>
        idOf(eid) == space.eid || over && idOf(eid) == meta?.entity.eid
      let own = rows.filter((row) =>
        row.space
          ? here(row.entity.eid)
          : row.app
          ? idOf(row.app.space) == space.eid
          : row.member
          ? here(row.member.space)
          : !!row.grant && theirs.has(idOf(row.grant.app))
      )
      return {
        holding,
        page: paged(
          own,
          own.find((row) => row.space && row.entity.eid == space.eid),
          app,
          person,
          over,
          every,
        ),
      }
    },
    // A person's whole listing in one read (tools.ts `app_list`): one
    // snapshot of every row reached from the person's own seats, so nothing
    // in it waits on ids an earlier read learned. Who is in their spaces, and
    // what to call them, is read in each of them and kept only where they own
    // it (`listed`), since no one hop says "a seat of theirs that is an
    // owner's".
    listing: async (person: string): Promise<Listing> => {
      if (!person) return listed([], person)
      let mine = line`members_space.member.person=${person}`
      let rows = await query(
        chain([
          line`(.member.person=${person})`,
          line`(${sub(FREE_BUDGET_QUERY)}&?fee)`,
          line`(.space&.${sub(mine)}&${sub(SPACE_ABOUT)})`,
          line`(.app.space.${sub(mine)}&${sub(ABOUT)})`,
          line`(.app_draft.app.app.space.${sub(mine)})`,
          line`(.binding.app.app.space.${sub(mine)})`,
          ...placed(line`.${sub(mine)}`),
          unmeasuredRows(monthOf(new Date()), 'space', line`.${sub(mine)}`),
        ], '|'),
      )
      return listed(rows, person)
    },
    // The listing over seats already known, in one read: every app in them
    // and what is bound to each, their open drafts, who is in the spaces
    // among them the caller owns, and the platform's budget. A narrowed
    // directory's seats are not what any one read of the whole directory
    // says (grants.ts `narrowed`), so it learns them first and asks the rest
    // here, never app by app or kind by kind in turn.
    listingIn: async (seats: Seat[], viewer: string): Promise<Listing> => {
      let spaces = seats.map((s) => s.space.eid)
      let owned = seats.filter((s) => s.role == 'owner').map((s) => s.space.eid)
      let rows = await query(
        chain([
          line`(${sub(FREE_BUDGET_QUERY)}&?fee)`,
          ...spaces.length
            ? [
              line`(.app.space=${spaces}&${sub(ABOUT)})`,
              line`(.app_draft.app.app.space=${spaces})`,
              line`(.binding.app.app.space=${spaces})`,
              unmeasuredRows(monthOf(new Date()), 'space', line`=${spaces}`),
            ]
            : [],
          ...owned.length ? placed(line`=${owned}`) : [],
        ], '|'),
      )
      return listedIn(rows, seats, viewer)
    },
    // A subdomain the space has left, still pointing at it (T-34658) — what
    // `former` is to an app, one level up. Asked only after `space` has
    // answered nobody, so a space is never found by an address it still lives
    // at: what is at an address and what redirects to it are two questions,
    // and this is only the second. One query over the spaces that have ever
    // moved, which is a handful of rows and never grows with the platform.
    formerly: async (slug: string) => await decided.formerly(slug),
    // The space an address reaches: the one living there, else the one that
    // left it and still answers there. What a letter, a webhook and a clone
    // aimed at an old address follow (inbox.ts, connections.ts `hook`,
    // git_door.ts) and are served by where they land, since none of their
    // senders follows a redirect — the hostname's pages redirect instead
    // (apps.ts `served`). Asked in that order, so a space living at the name
    // always wins it.
    answering: async (slug: string) =>
      await self.space(slug) ?? await self.formerly(slug),
    // The same one level down: the app at an address in its space, else the
    // app that left it.
    answeringApp: async (space: Space, slug: string) =>
      await self.app(space, slug) ?? await self.former(space, slug),
    // What taking `slug` costs the space it still redirects for (D-131924).
    // An address a space has left is anyone's to claim — Jeff: the old name is
    // free for someone else — and the claim drops it from that space's
    // history in the same write, so every door at the name (its hostname, its
    // letters, its hooks) reaches the claimant alone, and no later move of
    // the claimant can hand it back. Nothing for a name that redirects for
    // nobody, or for `by` itself moving back to where it was.
    claimed: async (slug: string, by?: string): Promise<Bundle[]> =>
      await decided.claimed(slug, by),
    // A space minted at `slug`, owned by `person`: the batch both doors that
    // make one write (tools.ts `space_new`, `own` below) — the person's own
    // row (they may have none yet), the space with its handle and its
    // Operator's name (the one given, else one picked), clear of the
    // Operators they already reach, their seat, and the name taken from a
    // space it still redirected for. The eid is
    // minted here rather than by a `$alias` the store resolves, because the
    // handle is made out of it and there is no second moment to write it in
    // (`spaceHandle`); a bundle mints at an eid its author chose (T-32455).
    // A person's first space draws the starter (@yaks/platform/plans `STARTER`)
    // and the person wears `started` from then on; a space minted for someone
    // who owns one already, or who has had theirs, holds none. Both are the
    // platform's to say, and so is taking a name from another space, so the
    // batch is the kernel's. Answers the eid.
    mint: async (
      person: string,
      slug: string,
      title: string,
      headers: Record<string, string>,
      as?: { own?: boolean; operator?: string },
    ) => {
      let { eid, entities } = await self.minting(person, slug, title, as)
      await self.stamp({ entities }, headers)
      return eid
    },
    // What minting that space writes, read and decided here and written by
    // whoever asked: `mint` above, or the directory itself inside the write
    // that mints a person their own (`owning`).
    minting: async (
      person: string,
      slug: string,
      title: string,
      as?: { own?: boolean; operator?: string },
    ) => await decided.minting(person, slug, title, as),
    // A space moved to another address, retitled, or made to forget one it
    // left: the one write behind both doors that do it (tools.ts `space_set`,
    // identity.ts `choose`). Nothing but directory rows change. The handle
    // stays where it is, so no byte moves (D-131924); the address left joins
    // the space's history and redirects until another space takes it, and
    // the address moved onto is taken from whichever space still redirected
    // there. Answers the space as it now stands.
    rename: async (
      space: Space,
      change: {
        slug?: string | null
        title?: string | null
        forget?: string | null
      },
      headers: Record<string, string>,
    ): Promise<Space> => {
      let to = change.slug ?? space.slug
      let moving = to != space.slug
      let had = kept(space.slug, space.slugs, moving, change.forget ?? null)
      let claims = moving ? await self.claimed(to, space.eid) : []
      await (claims.length ? self.stamp : self.apply)({
        entities: [{
          entity: { eid: space.eid },
          ...(change.title == null ? {} : { doc: { title: change.title } }),
          ...(moving ? { space: { slug: to } } : {}),
          ...(had ? { former: addresses(had.filter((s) => s != to)) } : {}),
        }, ...claims],
      }, headers)
      return (await self.at(space.eid))!
    },
    // The space whose apps' visitors may spend `percent` of its month budget
    // together (@yaks/platform/meter `visiting`) and one of them `calls` model
    // calls a day (@yaks/platform/meter `visitorCalls`); what is not given
    // stays as it was.
    welcome: async (
      space: Space,
      share: { percent?: number | null; calls?: number | null },
      headers: Record<string, string>,
    ): Promise<Space> => {
      let percent = share.percent ?? space.visitors
      let calls = share.calls ?? space.visitorCalls
      await self.apply({
        entities: [{
          entity: { eid: space.eid },
          visitor_share: {
            ...percent == null ? {} : { percent },
            ...calls == null ? {} : { calls },
          },
        }],
      }, headers)
      return (await self.at(space.eid))!
    },
    // The space that may hold `gb` of photos and files past its plan's
    // allowance, charged by the hour from its budget (@yaks/platform/plans
    // `filesCeiling`, @yaks/platform/meter `storedDollars`); 0 holds none.
    storesMore: async (
      space: Space,
      gb: number,
      headers: Record<string, string>,
    ): Promise<Space> => {
      await self.apply({
        entities: [{ entity: { eid: space.eid }, files_extra: { gb } }],
      }, headers)
      return (await self.at(space.eid))!
    },
    // The space wearing the picture at `sha`, or none (apps.ts `logoed`).
    badge: async (
      space: Space,
      logo: { sha: string; type: string } | null,
      headers: Record<string, string>,
    ): Promise<Space> => {
      await self.apply({
        entities: [{ entity: { eid: space.eid }, space_logo: logo }],
      }, headers)
      return (await self.at(space.eid))!
    },
    // The space signing its apps' pages "Website by yaks.app", or not
    // (`byline`).
    byline: async (
      space: Space,
      on: boolean,
      headers: Record<string, string>,
    ): Promise<Space> => {
      await self.apply({
        entities: [{ entity: { eid: space.eid }, byline: on ? {} : null }],
      }, headers)
      return (await self.at(space.eid))!
    },
    hideBadge: async (
      space: Space,
      hidden: boolean,
      headers: Record<string, string>,
    ): Promise<Space> => {
      await self.apply({
        entities: [{
          entity: { eid: space.eid },
          badge_hidden: hidden ? {} : null,
        }],
      }, headers)
      return (await self.at(space.eid))!
    },
    app: async (space: Space, slug: string) => {
      let row = await one(
        line`.app.space=${space.eid}&.app.slug=${slug}&${sub(ABOUT)}`,
      )
      return row ? appOf(row) : null
    },
    // An identity takes the directory's ordinary graph query path, including
    // the shared resolver for short handles.
    appId: async (name: string, space?: Space): Promise<App | null> => {
      if (!appIdentity(name)) return null
      let within = space ? line`&.app.space=${space.eid}` : NONE
      let row = await one(
        line`.entity.eid=${name}&.app${sub(within)}&${sub(ABOUT)}`,
      ).catch((e) => {
        // A directory-wide ambiguity can include entities outside the
        // caller's reach. Keep the refusal without quoting its candidates.
        if (e instanceof Error && e.name == 'Refused') {
          throw new Refused(`give more of the app eid for ${name}`)
        }
        throw e
      })
      return row ? appOf(row) : null
    },
    findApp: async (space: Space, name: string, retained = false) => {
      let current = await self.app(space, name) ??
        await self.appId(name, space)
      if (current || !retained) return current
      let trash = (await self.apps(space)).filter((app) =>
        app.trashed && app.slug == name
      )
      return trash.length == 1 ? trash[0] : null
    },
    binned: (space: Space, name: string) => self.findApp(space, name, true),
    // `apps`, where the caller has already read the space's, answers which
    // app left `slug` without asking again.
    claimApp: async (
      space: Space,
      slug: string,
      by?: string,
      apps?: App[],
    ): Promise<Bundle[]> => {
      let was = apps ? leftBy(apps, slug) : await self.former(space, slug)
      return was && was.eid != by
        ? [{
          entity: { eid: was.eid },
          former: addresses(was.slugs.filter((s) => s != slug)),
        }]
        : []
    },
    // What routing a path asks (apps.ts): the app at its address and the
    // space's front page, whose router may claim the path first. One read
    // answers both, so a page view asks the directory about its apps once,
    // and each arm of the union is its own index seek (@yaks/sql seeks a
    // disjunction an index narrows), never the space's roster. With no
    // address, the front page alone.
    routing: async (space: Space, slug?: string | null) => {
      let at = line`.app.space=${space.eid}`
      let which = slug
        ? line`((${sub(at)}&.app.slug=${slug})|(${sub(at)}&.home))`
        : line`${sub(at)}&.home`
      let apps = (await query(line`${sub(which)}&${sub(ABOUT)}`)).map(appOf)
      return {
        app: apps.find((app) => app.slug == slug) ?? null,
        home: apps.find((app) => app.home && !app.trashed) ?? null,
      }
    },
    // An address the app has left, still pointing at it. A rename moves
    // `app.slug` and keeps the old address in the app's `former`, so the answer
    // is the app of this space that still answers to the address asked for —
    // a move to follow (T-32576: a rename used to strand every open page).
    former: async (space: Space, slug: string) => {
      let matches = await query(
        line`.app.space=${space.eid}&(.former.slug=${slug}|.former.slugs~=${slug})&${
          sub(ABOUT)
        }`,
      )
      return leftBy(matches.map(appOf), slug)
    },
    departedApps: async (space: Space) => {
      let receipts = await query(
        line`.app_transfer.from=${space.eid}&.app_transfer_answer&.app_transfer_answer.slugs`,
      )
      let apps = [...new Set(receipts.map((r) => idOf(r.app_transfer!.app)))]
        .filter(Boolean)
      return apps.length
        ? (await query(line`.entity.eid=${apps}&.app&${sub(ABOUT)}`)).map(appOf)
          .filter((a) => a.space != space.eid)
        : []
    },
    // When the app last came by app_transfer from another space, the
    // newest accepted transfer's answer; null for an app never given.
    given: async (app: Pick<App, 'eid'>) =>
      (await query(
        line`.app_transfer.app=${app.eid}&.app_transfer_answer&.app_transfer_answer.slugs`,
      )).map((r) => r.app_transfer_answer!.at).sort().at(-1) ?? null,
    transferredApp: async (space: Space, slug: string) => {
      let receipts = await query(
        line`.app_transfer.from=${space.eid}&.app_transfer_answer&.app_transfer_answer.slugs`,
      )
      let receipt =
        receipts.filter((r) =>
          r.app_transfer_answer?.slugs?.split(' ').includes(slug)
        )
          .sort((a, b) =>
            b.app_transfer_answer!.at.localeCompare(a.app_transfer_answer!.at)
          )[0]
      let found = receipt && await self.appAt(idOf(receipt.app_transfer!.app))
      return found && !found.app.trashed && !found.space.trashed &&
          found.space.eid != space.eid
        ? found
        : null
    },
    // Every app in a space, oldest first — the order they were made. Many
    // spaces is one read rather than one per space, because a person's whole
    // listing is one question (tools.ts `app_list`, T-35431); the answer is
    // still one flat list, and a caller wanting them per space groups by
    // `app.space`. A space named by the walk to what names it (`.space.slug=
    // ada`, @yaks/connections `Path`) is asked before its eid is known, beside
    // whatever learns it; a walk reaching several answers each one's apps.
    apps: async (
      space: Pick<Space, 'eid'> | Pick<Space, 'eid'>[] | { path: Built },
    ): Promise<App[]> => {
      if ('path' in space) {
        return (await query(line`.app.space${sub(space.path)}&${sub(ABOUT)}`))
          .map(
            appOf,
          )
      }
      let eids = [space].flat().map((s) => s.eid)
      if (!eids.length) return []
      let held = found()?.apps
      let read = eids.map((eid) => held?.get(eid))
      if (read.every((r) => r && r.at === wrote(META_STORE))) {
        return structuredClone(read.flatMap((r) => r!.apps))
      }
      return (await query(line`.app.space=${eids}&${sub(ABOUT)}`))
        .map(appOf)
    },
    // The space's apps out of the trash, oldest first: what its standing
    // counts (unseen.ts `ceiling`), without the trash, which only grows.
    // Of several spaces, one read, as `apps` reads them; a space this request
    // already read is answered from that read.
    live: async (
      space: Pick<Space, 'eid'> | Pick<Space, 'eid'>[] | { path: Built },
    ): Promise<App[]> => {
      if ('path' in space) {
        return (await query(
          line`.app.space${sub(space.path)}&${sub(LIVE)}&${sub(ABOUT)}`,
        )).map(appOf)
      }
      let eids = [space].flat().map((s) => s.eid)
      if (!eids.length) return []
      let mine = found(), at = wrote(META_STORE)
      let read = eids.map((eid) => {
        let live = mine?.live.get(eid), all = mine?.apps.get(eid)
        return live && live.at === at
          ? live.apps
          : all && all.at === at
          ? all.apps.filter((app) => !app.trashed)
          : undefined
      })
      if (read.every((r) => r)) return structuredClone(read.flat() as App[])
      return (await query(line`.app.space=${eids}&${sub(LIVE)}&${sub(ABOUT)}`))
        .map(appOf)
    },
    // The space that pays as this customer of the payment provider
    // (billing.ts). It is how a
    // subscription event is attributed when its metadata does not say — a
    // space keeps one customer for its whole life, so the answer is one space
    // or nobody.
    payer: async (customer: string) => {
      let row = await one(
        line`.plan.customer=${customer}&.space&${sub(SPACE_ABOUT)}`,
      )
      return row?.space ? spaceOf(row) : null
    },
    // The space that sells through this connected account at the provider
    // `via` (sell.ts). The provider's webhook's only way in: an event from a
    // connected account names its id and nothing of ours, so this is what
    // turns it back into a space. One account per space, so the answer is one
    // space or nobody — and nobody is an event about somebody else's
    // platform, or one for a space that has since disconnected.
    seller: async (via: string, account: string) => {
      let row = await one(
        line`.seller.via=${via}&.seller.account=${account}&.space&${
          sub(SPACE_ABOUT)
        }`,
      )
      return row?.space ? spaceOf(row) : null
    },
    // A space by eid, which is how an app names the space it belongs to.
    at: async (eid: string) => {
      let row = await one(line`.entity.eid=${eid}`)
      return row?.space ? spaceOf(row) : null
    },
    // The space's consent to face recognition, when a current owner of it
    // accepted: a row anyone else wrote, or one whose accepter no longer owns
    // the space, is none. Read with the space's owners and outstanding
    // cleanup at once, so turning recognition back on cannot expose
    // templates kept under the previous consent.
    recognition: async (eid: string): Promise<Space['faceRecognition']> => {
      let rows = await query(
        line`(.entity.eid=${eid} .face_recognition)|(.effect.handler=${CLEAR_FACE_TEMPLATES} .effect.target=${eid})|(.member.space=${eid}&.member.role=owner)`,
      )
      if (rows.some((row) => row.effect)) return
      let consent = rows.find((row) => row.face_recognition)?.face_recognition
      let by = consent && idOf(consent.by)
      let owner = rows.some((row) =>
        row.member && idOf(row.member.person) == by
      )
      if (consent && owner) return { ...consent, by: by! }
    },
    // One app by eid, with the space it belongs to — what an installed app's
    // pin names (`installed.of`), and how an offer is read back.
    // The app a store handle names, by its own store or its sample's: one
    // handle looked up where `all` and `apps` list every store, for a sweep
    // that asks one store a request (sweep.ts `storeNamed`).
    stored: async (name: string) => {
      let [slug, app, ...rest] = name.split('/')
      let rows = await query(joined([
        line`.app.store=${name}`,
        line`.demo.store=${name}&.app`,
        ...slug && app && !rest.length
          ? [line`.app.slug=${app}&.app.space.space.slug=${slug}`]
          : [],
      ], '|'))
      for (let row of rows) {
        let at = await self.appAt(row.entity.eid)
        if (!at) continue
        let sample = at.app.demo?.store == name
        if (sample || storeName(at.space, at.app) == name) {
          return { ...at, sample }
        }
      }
      return null
    },
    sampleRuns: async (apps: string[]) => {
      let runs = await query(
        line`.effect.handler=make_sample&.effect.target=${apps}&.order=effect.at`,
      )
      return new Map(runs.map(({ effect }) => [idOf(effect!.target), effect!]))
    },
    appAt: async (eid: string) => {
      if (!eid || eid.includes(',')) return null
      let rows = await query(
        line`(.entity.eid=${eid}&.app&${
          sub(ABOUT)
        })|(.space&.app.space[<=1]<-${eid}&${sub(SPACE_ABOUT)})`,
      )
      let app = rows.find((row) => row.app && row.entity.eid == eid)
      if (!app?.app) return null
      let home = idOf(app.app.space)
      let space = rows.find((row) => row.space && row.entity.eid == home)
      return space ? { space: spaceOf(space), app: appOf(app) } : null
    },
    // A target a tool holds, read again by identity in one round trip, as it
    // is after a directory commit (tool.ts `reacquire`): the space, the app
    // when one is held and still in it, and the person's role there, null for
    // no seat. Asked one after another these were four round trips, three
    // times in every deploy (T-130730).
    target: async (space: string, person: string, app?: string | null) => {
      let rows = await query(
        chain([
          line`(.entity.eid=${space}&.space&${sub(SPACE_ABOUT)})`,
          ...app ? [line`(.entity.eid=${app}&.app&${sub(ABOUT)})`] : [],
          // Never for nobody, as `member` says.
          ...person
            ? [
              line`(.member.space=${space}&.member.person=${person})`,
              ...app ? [line`(.grant.app=${app}&.grant.person=${person})`] : [],
            ]
            : [],
        ], '|'),
      )
      let found = rows.find((r) => r.space && r.entity.eid == space)
      let named = rows.find((r) =>
        r.app && r.entity.eid == app && idOf(r.app.space) == space
      )
      let seat = rows.find((r) =>
        r.member && idOf(r.member.person) == person &&
        idOf(r.member.space) == space
      )
      return {
        space: found ? spaceOf(found) : null,
        app: named ? appOf(named) : null,
        role: seat?.member?.role ?? null,
        grants: named ? grantNames(rows).get(named.entity.eid) : undefined,
      }
    },
    // What a hostname someone else owns is aimed at (T-33037, T-34596): the
    // hostname row, the space it opens, and the app when it opens one app
    // rather than the whole space — `app` null is the space form, which is the
    // difference index.ts `aimed` routes by. One hostname, one place, which the
    // unique index on `hostname.name` is what makes true. Null for a hostname
    // the platform has never been given, which is every hostname until someone
    // attaches one — and is what keeps an unknown host routing exactly as it
    // always did. Cached like every other read here, and an empty answer is not
    // cached, so a domain serves the moment it is attached rather than a TTL
    // later.
    hostname: async (host: string): Promise<Host | null> => {
      let row = await one(
        line`.hostname.name=${host}&?verified&?mail_domain&?trashed`,
      )
      return row?.hostname ? hostOf(row) : null
    },
    // Start at the indexed hostname and follow only its destination's
    // references. Routing needs identities and slugs from those rows.
    domain: async (name: string) => {
      let rows = await query(
        line`.hostname.name=${name}&.fields=${DOMAIN_FIELDS}`,
      )
      let row = rows.find((r) => r.hostname?.name == name)
      if (!row) return null
      let host = hostOf(row)
      let to = rows.find((r) => r.entity.eid == host.serves)
      let app = to?.app ? { eid: to.entity.eid, slug: appSlug(to) } : null
      let spaceEid = to?.app?.space ? idOf(to.app.space) : host.serves
      let space = rows.find((r) => r.entity.eid == spaceEid)
      let target =
        space?.space && (!app || !host.space || host.space == space.entity.eid)
          ? { space: { eid: space.entity.eid, slug: space.space.slug }, app }
          : null
      return { host, target }
    },
    serves: async (host: string) => {
      let domain = await self.domain(host)
      if (!domain?.target) return null
      let { app, space } = domain.target
      let full = await self.target(space.eid, '', app?.eid)
      return full.space && (!app || full.app)
        ? { host: domain.host, space: full.space, app: full.app }
        : null
    },
    domainTransfersTo: (walk: Walk) =>
      query(
        line`.domain_transfer.to${
          sub(walk.path)
        }&?domain_transfer_answer&?created`,
      ),
    domainTransferAt: (eid: string) =>
      one(line`.entity.eid=${eid}&.domain_transfer`),
    renewalPaid: async (eid: string) =>
      !!await one(line`.entity.eid=${eid}&.domain_renewal_paid`),
    renewalRefused: async (eid: string) =>
      !!await one(line`.entity.eid=${eid}&.domain_renewal_refused`),
    // A bought domain's name, whichever space holds it now.
    domainName: async (eid: string) =>
      (await one(line`.entity.eid=${eid}&.domain_order`))?.domain_order?.name,
    // Registrations belong to the space that paid, including while unattached.
    // A page asks them by its walk (`walkTo`), ahead of knowing the eid.
    // What of a space's month nothing has measured: asked by the walk to it
    // where a page asks it ahead of knowing the space (manage.ts `rowsAhead`).
    unmeasured: async (
      space: Pick<Space, 'eid'> | { path: Built },
      month: string,
    ) =>
      unmeasuredBy(
        await query(unmeasuredRows(
          month,
          'space',
          'path' in space ? space.path : line`=${space.eid}`,
        )),
      ),
    domainOrders: async (space: Pick<Space, 'eid'> | { path: Built }) =>
      (await query(
        line`.domain_order.space${
          sub('path' in space ? space.path : line`=${space.eid}`)
        }&?domain_registered&?domain_refused&?domain_refunded&?created&?domain_renewal&?domain_renewal_failing&?domain_courtesy`,
      ))
        .map((r) => ({
          eid: r.entity.eid,
          at: r.created?.at,
          order: r.domain_order!,
          renewal: r.domain_renewal,
          courtesy: r.domain_courtesy,
          failing: r.domain_renewal_failing,
          registered: r.domain_registered,
          refused: r.domain_refused?.why,
          refunded: !!r.domain_refunded,
        })),
    // The domains whose zone goes as `space` releases them: those it connected
    // (`domain_zone`), less any it bought, whose zone stays with the
    // registration (@yaks/domains/zone `unzoned`).
    zones: async (space: Pick<Space, 'eid'>): Promise<string[]> => {
      let [zoned, orders] = await Promise.all([
        query(line`.domain_zone.space=${space.eid}&?trashed`),
        query(
          line`.domain_order.space=${space.eid}&.domain_registered&!domain_refused`,
        ),
      ])
      let bought = new Set(orders.map((r) => r.domain_order!.name))
      return zoned.map((r) => r.domain_zone!.name)
        .filter((name) => !bought.has(name))
    },
    // The hostnames a space holds, the trashed among them: those naming it,
    // and those naming no space that serve it or an app of its. A page asks
    // them by its walk (`walkTo`), ahead of knowing the eid.
    hosts: async (
      space: Pick<Space, 'eid'> | { path: Built },
    ): Promise<Host[]> => {
      let at = 'path' in space ? space.path : line`=${space.eid}`
      return (await query(
        line`${sub(hostsAt(at))}&?verified&?mail_domain&?trashed`,
      ))
        .map(hostOf)
    },
    sendingMail: async (space: string, app?: string) => {
      let hosts = line`.hostname.serves=${
        app ? [app, space] : [space]
      }&.mail_domain&!trashed`
      let rows = await query(
        app
          ? line`(${
            sub(hosts)
          })|(.entity.eid=${app}&.app.space=${space}&!trashed)`
          : hosts,
      )
      let named = rows.find((row) => row.app)
      let domains = rows
        .filter((row) => !!row.mail_domain?.name)
        .sort((a, b) =>
          Number(idOf(b.hostname!.serves!) == app) -
            Number(idOf(a.hostname!.serves!) == app) ||
          a.hostname!.name.localeCompare(b.hostname!.name)
        )
        .map((row) => row.mail_domain!.name)
      return { slug: named?.app ? appSlug(named) : undefined, domains }
    },
    // The app offered under a platform-wide name (T-32888), with the space it
    // came from — an offer is an app, so this is one row read two ways.
    offered: async (name: string) => {
      let row = await one(line`.published.name=${name}&.app`)
      let offer = row?.app ? await self.appAt(row.entity.eid) : null
      return offer?.app.access == 'friends' ? null : offer
    },
    // The skill offered under a platform-wide name, or one by its eid, with
    // the space it came from: a trashed space offers nothing, as `offering`
    // screens it (shared-skill.ts).
    skillOffered: async (
      at: { name: string } | { eid: string },
    ): Promise<{ space: Space; skill: SkillOffer } | null> => {
      let key = 'name' in at
        ? line`.published.name=${at.name}`
        : EID.test(at.eid)
        ? line`.entity.eid=${at.eid}&.published`
        : null
      if (!key) return null
      let row = await one(
        line`${
          sub(key)
        }&.skill&?doc&?content&?gallery&?upstream&?code_review&?featured`,
      )
      let skill = row ? skillOfferOf(row) : null
      let space = skill ? await self.at(skill.space) : null
      return skill && space && !space.trashed ? { space, skill } : null
    },
    // Every skill on offer, newest first, with its space. Public lists
    // read only offers the gallery accepted.
    skillOffers: async (
      scope: 'published' | 'listed' = 'published',
    ): Promise<{ space: Space; skill: SkillOffer }[]> => {
      let gallery = scope == 'listed'
        ? line`.gallery.listed_at`
        : line`?gallery`
      let skills = (await query(
        line`.published&.skill&?doc&?content&${
          sub(gallery)
        }&?upstream&?code_review&?featured`,
      ))
        .flatMap((r) => skillOfferOf(r) ?? [])
        .sort((a, b) => b.published.at.localeCompare(a.published.at))
      let owners = [...new Set(skills.map((s) => s.space))]
      let spaces = new Map(
        await Promise.all(
          owners.map(async (id) => [id, await self.at(id)] as const),
        ),
      )
      return skills.flatMap((skill) => {
        let space = spaces.get(skill.space)
        return space && !space.trashed ? [{ space, skill }] : []
      })
    },
    // What the spaces that installed `of` made of it, credited to `maker`,
    // the space that shared it ({@link Uptake}).
    uptake: async (of: string, maker: string): Promise<Uptake> =>
      (await self.uptakes([{ of, maker }])).get(of) ?? NO_UPTAKE,
    // The same for many at once: each `of`'s uptake by its eid, as a listing
    // shows them (T-160642).
    uptakes: async (made: { of: string; maker: string }[]) =>
      self.uptaken(
        await self.installers(made),
        (of) => of,
        made.map((m) => m.of),
      ),
    // The spaces that installed each `of`, by its eid, never its maker's own
    // (T-131912), one each however often it installs: for an app, those
    // holding a copy outside the trash, which also answers for copies made
    // before installs were recorded; for anything else, those with an
    // `install` row. Only spaces that count ({@link counting}) are kept.
    installers: async (
      made: { of: string; maker: string }[],
    ): Promise<Map<string, Set<string>>> => {
      let ofs = [
        ...new Set(made.map((m) => m.of).filter((of) => EID.test(of))),
      ]
      if (!ofs.length) return new Map()
      let rows = await query(
        line`(.install.of=${ofs})|(.installed.of=${ofs}&.app&?trashed)|(.entity.eid=${ofs}&.app)`,
      )
      let spaces = installing(rows, ofs, made)
      return counted(
        spaces,
        await self.counting([...spaces.values()].flatMap((s) => [...s])),
      )
    },
    // Of the eids given, the spaces whose installs count as somebody's: a
    // space outside the trash that is not a test space (`space.test`), so
    // never our own checks'.
    counting: async (eids: string[]): Promise<Set<string>> => {
      let all = [...new Set(eids)].filter((eid) => EID.test(eid))
      return new Set(
        all.length
          ? (await query(line`.entity.eid=${all}&.space.test=false&!trashed`))
            .map((r) => r.entity.eid)
          : [],
      )
    },
    // The uptake of each integration named (T-160642), by its name.
    integrationUptakes: async (
      all: { name: string; owner?: string | null }[],
    ) =>
      self.uptaken(
        await self.integrationInstallers(all),
        integrationEid,
        all.map((i) => i.name),
      ),
    // The spaces other than its owner's that hold a connection through each
    // integration named, by the integration's eid (`integrationEid`): an
    // integration's installs.
    integrationInstallers: async (
      all: { name: string; owner?: string | null }[],
    ): Promise<Map<string, Set<string>>> => {
      let names = all.map((i) => i.name)
      let spaces = new Map(all.map((i) => [i.name, new Set<string>()]))
      if (names.length) {
        for (
          let r of await query(line`.connection.integration=${names}`)
        ) {
          let c = (r as Row & {
            connection?: { integration?: string; owner?: Id | null }
          }).connection
          if (c?.integration && c.owner) {
            spaces.get(c.integration)?.add(idOf(c.owner))
          }
        }
      }
      // A person's own connection is no space's install.
      let spaced = await self.counting(
        [...spaces.values()].flatMap((s) => [...s]),
      )
      return new Map(all.map(({ name, owner }) => [
        integrationEid(name),
        new Set([...spaces.get(name) ?? []]
          .filter((at) => spaced.has(at) && at != owner)),
      ]))
    },
    // Each key's uptake, from the spaces that installed each thing (by its
    // eid, which `eid` finds from a key) and how they rate it.
    uptaken: async <K extends string>(
      installed: Map<string, Set<string>>,
      eid: (key: K) => string,
      keys: K[],
    ): Promise<Map<K, Uptake>> =>
      uptakesOf(installed, await self.rated(installed), eid, keys),
    // How each thing is rated by the spaces that installed it, given those
    // spaces by its eid (T-160643): the latest `rating` from each counts
    // once. A rating from any other space is kept, and not counted.
    rated: async (
      installed: Map<string, Set<string>>,
    ): Promise<Map<string, Rated>> => {
      let ofs = [...installed.keys()].filter((of) => EID.test(of))
      if (!ofs.length) return new Map()
      return ratedBy(
        await query(line`.rating.of=${ofs}&?created`),
        installed,
      )
    },
    // That someone in `space` rated `of` ({@link ratingOf}), as them.
    rate: (
      of: string,
      space: string,
      stars: number,
      why: string | undefined,
      headers = {},
    ) => self.stamp({ entities: [ratingOf(of, space, stars, why)] }, headers),
    // Record that `space` installed `of` ({@link installOf}).
    install: (of: string, space: string, headers = {}) =>
      self.stamp({ entities: [installOf(of, space)] }, headers),
    // Every offer standing, newest first — what a person's agent browses. Its
    // spaces are found from their published apps, so it reads rows in
    // proportion to the offers, never to the directory (T-143237).
    offers: async (): Promise<OnOffer[]> =>
      offering(
        await query(
          line`(.published&.app&${sub(ABOUT)})|(.space&.apps.published&${
            sub(SPACE_ABOUT)
          })`,
        ),
      ),
    // The gallery's listings (gallery.ts `listed`) in one trip: every read
    // names the listing rather than eids an earlier read found, so they go
    // out together (directory-copy.ts `gathered`). The uptakes are
    // `uptakes`', where an app's installs are its copies.
    galleryListings: async (): Promise<Listings> => {
      let [rows, kept, ratings] = await Promise.all([
        query(
          line`(.gallery.listed_at&.published&.app&${
            sub(ABOUT)
          })|(.installed.of.gallery.listed_at&.app&${
            sub(ABOUT)
          })|(.space&.apps.gallery.listed_at&${
            sub(SPACE_ABOUT)
          })|(.space&.apps.installed.of.gallery.listed_at&${sub(SPACE_ABOUT)})`,
        ),
        query(
          line`.space&.space.test=false&!trashed&.apps.installed.of.gallery.listed_at`,
        ),
        query(line`.rating.of.gallery.listed_at&?created`),
      ])
      let offers = offering(rows)
      let made = offers.filter(({ app }) => app.gallery?.listedAt)
        .map(({ space, app }) => ({ of: app.eid, maker: space.eid }))
      let ofs = made.map((m) => m.of)
      let installed = counted(
        installing(rows, ofs, made),
        new Set(kept.map((r) => r.entity.eid)),
      )
      return {
        offers,
        uptakes: uptakesOf(
          installed,
          ratedBy(ratings, installed),
          (of) => of,
          ofs,
        ),
      }
    },
    // One app's offer, or null: the app with the space its `app.space` names,
    // in the same one round trip, screened as `offers` screens it.
    offer: async (eid: string): Promise<OnOffer | null> =>
      EID.test(eid)
        ? offering(
          await query(
            line`(.entity.eid=${eid}&.published&.app&${
              sub(ABOUT)
            })|(.space&.app.space[<=1]<-${eid}&${sub(SPACE_ABOUT)})`,
          ),
        )[0] ?? null
        : null,
    // The integration directory (T-132636): every built integration and every
    // custom one its owner listed, which anyone may read, signed in or not
    // (integrations.ts); with `words`, those holding them, the catalog's
    // rows found in what `catalog` holds of it (catalog.ts `catalogOf`).
    integrations: (
      words?: ListingQuery,
      catalog?: Catalog,
    ): Promise<Listed[]> =>
      // `listing` asks lines of text it writes itself.
      listing((q) => query(q as Line) as Promise<Bundle[]>, words, catalog),
    // An app's moves of its live pointer, its `switched` rows.
    switches: async (app: Pick<App, 'eid'>) =>
      (await inPages(line`.switched.app=${app.eid}`)).map((row) => ({
        ...row,
        switched: row.switched && {
          ...row.switched,
          by: row.switched.by ? idOf(row.switched.by) : null,
          via: row.switched.via ? idOf(row.switched.via) : null,
        },
      })),
    // What an app's history still serves, for the daily sweep to mark
    // (written.ts `pruned`): the source each deploy and each move of its live
    // pointer names, and the files of every deploy, since none is ever buried.
    // Only those properties, a page at a time, each page seeking past the
    // last: the sweep reads each app's own rows once. Asked of every app at
    // once, a page of deploys read and sorted every deploy there is, again for
    // each page (bug 73244693). Its open drafts come with them, and the reads
    // share their requests (@yaks/platform/directory-pages `batching`).
    pins: async (app: Pick<App, 'eid'>) => {
      let ask = rows.batch ? batching(query, rows.batch) : query
      // Each page of deploys gives up its file map as soon as its shas are
      // counted: every deploy's map held at once reset the isolate (bug
      // 9a482a0c).
      let sources: string[] = []
      let shas = new Set<string>()
      let deploys = 0
      let [, moves, open] = await Promise.all([
        directoryEach(
          ask,
          line`.deploy.app=${app.eid}&.fields=deploy.version,deploy.source,deploy.files`,
          32,
          byVersion,
          (page) => {
            for (let r of page) {
              deploys++
              let source = r.deploy?.source
              if (typeof source == 'string' && source) sources.push(source)
              for (let sha of Object.values(deployOf(r).files)) shas.add(sha)
            }
          },
        ),
        directoryPages(
          ask,
          line`.switched.app=${app.eid}&.fields=switched.source`,
          PAGED,
          byId,
        ),
        ask(line`.app_draft.app=${app.eid}`),
      ])
      for (let r of moves) {
        let source = r.switched?.source
        if (typeof source == 'string' && source) sources.push(source)
      }
      let drafts = draftRowsByApp(open).get(app.eid) ?? []
      return { sources, shas, deploys, drafts }
    },
    // What was written into an app's files (drafts.ts): every row it keeps,
    // or one draft's alone. Never cached: a write reads its own draft back.
    written: async (app: App, draft?: string) =>
      (await directoryPages(
        query,
        line`.written.app=${app.eid}${
          sub(draft ? line`&.written.draft=${draft}` : NONE)
        }&.fields=written.path,written.sha,written.was,written.size,written.at,written.draft,written.by,written.commit`,
        512,
      )).map(writtenOf),
    // What every row an app's history keeps names, and no more: each write's
    // path, the shas it left and replaced, when, and in which draft. The
    // daily sweep marks from every app's whole history (written.ts
    // `pruned`), and the rest of a row is most of its weight.
    marks: async (app: Pick<App, 'eid'>) =>
      (await directoryPages(
        query,
        line`.written.app=${app.eid}&.fields=written.path,written.sha,written.was,written.at,written.draft`,
        512,
      )).map(writtenOf),
    // An app's open drafts (written.ts `draftsOf`), each its `app_draft`
    // row. Never cached: a write chooses among them.
    drafts: async (app: Pick<App, 'eid'>) =>
      (await self.draftsOf([app])).get(app.eid) ?? [],
    draftsOf: async (apps: Pick<App, 'eid'>[]) =>
      draftRowsByApp(
        await many(apps, (eids) => line`.app_draft.app=${eids}`),
      ),
    openDraftsOf: async (apps: App[]) =>
      openDraftIds(apps, await self.draftsOf(apps)),
    // A released draft's preview rows kept on its branch, by the draft's
    // eid (draft-merge.ts `DraftRows`); none once merged or discarded.
    draftRows: async (app: App, draft: string) => {
      let row = await one(
        line`.draft_rows.app=${app.eid}&.draft_rows.draft=${draft}`,
      )
      return row?.draft_rows ? draftRowsOf(row) : null
    },
    // The eid of an app's newest write, which names the draft a writer
    // opens (written.ts `modifying`); none before its first.
    newestWrite: async (app: App) =>
      (await query(
        line`.written.app=${app.eid}&.order=-written.at&.limit=1&.written.at`,
      ))[0]?.entity.eid ?? null,
    // One open draft by its eid, with its app's; none once it is closed.
    // A draft's stored preview link by the code its address carries
    // (preview.ts `issued`), or null for none: revoked, or never made.
    previewLink: async (code: string) =>
      linkOf(
        await one(line`.preview_link.code=${code}`),
      ),
    // The preview links that show a draft, by its eid, or one version of an
    // app: few, one a person and a screen. Or every link of an app.
    previewLinks: async (shows: string | { app: string; version?: number }) =>
      (await query(
        typeof shows == 'string'
          ? line`.preview_link.draft=${shows}`
          : shows.version == null
          ? line`.preview_link.app=${shows.app}`
          : line`.preview_link.app=${shows.app}&.preview_link.version=${shows.version}`,
      )).map(linkOf)
        .filter((l): l is PreviewLink => !!l),
    draftAt: async (eid: string) => {
      let row = await one(line`.entity.eid=${eid}&.app_draft`)
      return row?.app_draft
        ? { app: idOf(row.app_draft.app), draft: appDraftOf(row) }
        : null
    },
    // The file an app published at a path, or none (public-files.ts). Its
    // eid is derived from the two, so this asks for one row by its eid.
    publicFile: async (app: App, path: string) => {
      let row = await one(
        line`.entity.eid=${
          identityEid('public_file', [app.eid, path])
        }&.public_file`,
      )
      return row?.public_file ? publicFileOf(row) : null
    },
    // Every file an app published, by path.
    publicFiles: async (app: App) =>
      (await query(line`.public_file.app=${app.eid}`))
        .map(publicFileOf)
        .sort((a, b) => a.path.localeCompare(b.path)),
    // Every deploy of an app, newest first — the versions app_versions pages
    // through, app_rollback picks from, and the retention sweep marks live
    // bytes off (versions.ts). None is ever buried, so this grows with the
    // app; a manifest is a few hundred bytes and git derives its commit chain
    // from them (D-34942). Never cached: a deploy reads its own versions back
    // the moment it writes one.
    deploys: async (app: Pick<App, 'eid'>, through?: number) => {
      let range = through == null ? NONE : line`&.deploy.version<=${through}`
      let held = await commitNotes(
        (await directoryPages(
          query,
          line`.deploy.app=${app.eid}${sub(range)}&?created&?code_review`,
          32,
          byVersion,
        )).map(deployOf),
      )
      return held.sort((a, b) => b.version - a.version)
    },
    // Every version of an app, newest first, as its number, the source it
    // was built from and the commit it names, and nothing else: enough to
    // count them, name them and find what each went out over (versions.ts
    // `deployedOver`) without reading every manifest. `deploysAt` reads whole
    // the ones a page shows.
    deployIndex: async (app: Pick<App, 'eid'>) =>
      (await directoryPages(
        query,
        line`.deploy.app=${app.eid}&.fields=deploy.version,deploy.source,deploy.commit`,
        1000,
        byVersion,
      )).map((r) => ({
        eid: r.entity.eid,
        version: r.deploy?.version ?? 0,
        source: r.deploy?.source ?? null,
        commit: r.deploy?.commit ?? null,
      })).sort((a, b) => b.version - a.version),
    // Those deploys whole, with their release messages. The index names each
    // one's commit, so the commits are read beside the deploys, not after.
    deploysAt: async (of: { eid: string; commit: string | null }[]) => {
      let eids = of.map((v) => v.eid)
      let [rows, commits] = await Promise.all([
        (async () => {
          let rows = []
          for (let i = 0; i < eids.length; i += 100) {
            rows.push(
              ...await query(
                line`.entity.eid=${
                  eids.slice(i, i + 100)
                }&.deploy&?created&?code_review`,
              ),
            )
          }
          return rows
        })(),
        commitsAt(of.flatMap((v) => v.commit ? [v.commit] : [])),
      ])
      let releases = rows.map(deployOf)
      // A commit the index did not name (a release recorded since) is read
      // now.
      let late = releases.flatMap((v) =>
        v.commit && !commits.has(v.commit) ? [v.commit] : []
      )
      for (let [sha, c] of late.length ? await commitsAt(late) : []) {
        commits.set(sha, c)
      }
      let held = noted(releases, commits)
      return new Map(held.map((v) => [v.eid, v]))
    },
    // The list reads the newest messages even when the live pointer rolled
    // back, and reads manifests only when comparing a draft with live.
    deployNotes: async (app: Pick<App, 'eid'>) =>
      await commitNotes((await query(
        line`.deploy.app=${app.eid}&?created&.fields=deploy.version,deploy.commit,deploy.tree,deploy.message,created.at&.order=-deploy.version&.limit=${RECENT}`,
      )).map(deployOf)),
    // Read the Git draft tip alongside the history when a release may reuse it.
    deployHead: async (
      app: Pick<App, 'eid' | 'version'>,
      withDraft = false,
    ) => {
      let releases =
        line`.deploy.app=${app.eid}&.fields=deploy.version,deploy.speaks,deploy.app_commit,deploy.tree,deploy.files`
      let [newest, draft] = await Promise.all([
        one(line`${sub(releases)}&.order=-deploy.version&.limit=1`),
        withDraft
          ? refAt({ read: (q) => query(whole(stringify(q))) }, app.eid, DRAFT)
          : undefined,
      ])
      let live = newest?.deploy?.version == app.version
        ? newest
        : app.version
        ? await one(line`${sub(releases)}&.deploy.version=${app.version}`)
        : undefined
      return {
        newest: newest?.deploy?.version ?? 0,
        live: live?.entity.eid ?? null,
        commit: newest?.deploy?.app_commit ?? null,
        // The app commit's root tree, so the next commit is folded onto it
        // without reading the commit's body (gitobj.ts `prepared`).
        tree: newest?.deploy?.tree ?? null,
        draft,
        files: newest?.deploy ? deployOf(newest).files : undefined,
        speaks: live?.deploy?.speaks,
      }
    },
    // When the app's newest release made of a draft went out (written.ts
    // `marked`), or null where none was: a release of other files (a Save,
    // a version put back) took no draft.
    picked: async (app: Pick<App, 'eid'>) =>
      (await one(
        line`.deploy.app=${app.eid}&.deploy.draft&?created&.order=-deploy.version&.limit=1&.fields=deploy.version,created.at`,
      ))?.created?.at ?? null,
    draftRelease: async (app: App, draft: string) => {
      let [release, kept] = await Promise.all([
        one(
          line`.deploy.app=${app.eid}&.deploy.draft=${draft}&.fields=deploy.version`,
        ),
        self.draftRows(app, draft),
      ])
      return release?.deploy?.version ?? kept?.version ?? null
    },
    // When each app of a space out of the trash was made and last put live,
    // and by whom (T-151161): its `created` and `last_deploy`, read off the
    // apps alone, never their releases. No page lists a trashed app's (side.ts
    // `listedApps` lists `shelf`'s `all`), and a trash only grows, so a
    // trashed app costs only the test that finds it trashed. With them, what each writer is called (stamps.ts
    // `writers`), so a page says every one the same way. Asked by the walk to
    // the space in one read, so a page asks it beside the read that learns its
    // space and it travels in that trip (`walkTo`).
    provenance: async (space: Walk) => {
      let apps = line`app.space${sub(space.path)}`
      // Each stamp's writer comes back beside the row it stamps, as a bundle
      // of its own (@yaks/graph projections): their names, and for an agent
      // that it is one.
      let who = (stamp: string) => [
        line`${stamp}.at`,
        ...[
          'doc.title',
          'email.address',
          'phone.number',
          'acts_for.person',
          'space.slug',
          'operator.name',
        ].map((n) => line`${stamp}.by.${n}`),
      ]
      let made = await query(
        line`.${sub(apps)}&!trashed&?created&?last_deploy&.fields=${[
          ...who('created'),
          ...who('last_deploy'),
        ]}`,
      )
      let of = new Map<
        string,
        { made: Stamp | null; deployed: Stamp | null }
      >()
      let by = new Set<string>()
      let stamped = (s: { by?: Id | null } | undefined) => {
        if (s?.by) by.add(idOf(s.by))
        return stampOf(s)
      }
      for (let r of made) {
        if (!r.created && !r.last_deploy) continue
        of.set(r.entity.eid, {
          made: stamped(r.created),
          deployed: stamped(r.last_deploy),
        })
      }
      let named = made.filter((r) => by.has(r.entity.eid))
      return { of, writers: writers(named) }
    },
    // The releases agents put out in the space at `walk` (T-3702), newest
    // first, at most `count`: its Operator's, which writes as the space
    // (operator.ts `opened`) and is named `operator`, and an agent's writing
    // for a person (@yaks/platform/instrument `agentRow`), named as itself. A
    // person's own are left out, and so are the releases of apps in the trash.
    // The activity already knows its space eid. Seek from the space's app
    // index without first walking through its slug. Each release's writer
    // comes back beside it, as a bundle of its own.
    agentWork: async (
      walk: Walk,
      operator: Space['operator'],
      count = 40,
    ): Promise<Release[]> => {
      let space = await walk.eid
      let rows = await query(
        line`.deploy.app.app.space=${space}&!deploy.app.trashed&?created&.order=-created.at&.limit=${count}&.fields=${[
          'deploy.app',
          'deploy.version',
          'created.at',
          'created.by',
          'created.by.doc.title',
          'created.by.acts_for.person',
        ]}`,
      )
      let agents = new Map(
        rows.flatMap((r) =>
          r.acts_for ? [[r.entity.eid, agentName(r) ?? 'An agent']] : []
        ),
      )
      return rows.flatMap((r): Release[] => {
        let at = stampOf(r.created)
        let by = at?.by
        if (!r.deploy || !at || !by) return []
        let release = { app: idOf(r.deploy.app)!, version: r.deploy.version }
        if (by == space) {
          return [{
            ...release,
            at: at.at,
            by,
            name: operator,
            operator: true,
          }]
        }
        let name = agents.get(by)
        return name ? [{ ...release, at: at.at, by, name }] : []
      })
    },
    // The facts the suggestions on the Dashboard of the space at `walk` are
    // picked by (@yaks/platform/dashboard `Uses`), but whether it sells,
    // which its row says: for `person`, about `apps`, and the suggestions
    // they dismissed there. The Dashboard can ask once its apps are visible.
    suggesting: async (
      walk: Walk,
      apps: Pick<App, 'eid' | 'phone'>[],
      person: string,
    ): Promise<{ uses: Omit<Uses, 'selling'>; dismissed: string[] }> => {
      let [serving, named, members, me] = await Promise.all([
        query(
          line`.hostname.serves.app.space${
            sub(walk.path)
          }&!trashed&.fields=hostname.serves`,
        ),
        one(
          line`.hostname.space${
            sub(walk.path)
          }&!trashed&.fields=entity.eid&.limit=1`,
        ),
        query(
          line`.member.space${
            sub(walk.path)
          }&.member.person&.fields=entity.eid&.limit=2`,
        ),
        one(line`.entity.eid=${person}&?phone&?dismissed_suggestions`),
      ])
      let shown = new Set(apps.map((a) => a.eid))
      let prefix = `${await walk.eid} `
      return {
        uses: {
          domain: apps.length
            ? serving.some((r) =>
              !!r.hostname?.serves && shown.has(idOf(r.hostname.serves))
            )
            : !!named,
          people: members.length > 1,
          texts: apps.some((a) => !!a.phone),
          phoned: !!me?.phone?.number,
        },
        dismissed: (me?.dismissed_suggestions?.keys ?? []).flatMap((key) =>
          key.startsWith(prefix) ? [key.slice(prefix.length)] : []
        ),
      }
    },
    // Dismisses `name` of the suggestions on the Dashboard of the space
    // `space` for `person`, for good.
    dismiss: async (person: string, space: string, name: string) => {
      let me = await one(line`.entity.eid=${person}&?dismissed_suggestions`)
      let keys = me?.dismissed_suggestions?.keys ?? []
      let key = `${space} ${name}`
      if (keys.includes(key)) return
      await write({
        entities: [{
          entity: { eid: person },
          dismissed_suggestions: { keys: [...keys, key] },
        }],
      }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
    },
    // What each writer is called (stamps.ts `writers`): a person, or an agent.
    writers: async (eids: string[]): Promise<Map<string, string>> => {
      let ids = [...new Set(eids)]
      if (!ids.length) return new Map()
      return writers(await query(line`.entity.eid=${ids}`))
    },
    // The person each writer stands for: an agent's, by its `acts_for`, and
    // anyone else themself. Who made a release, as a space's membership
    // knows them (@yaks/platform/installs `vetted`).
    authors: async (eids: string[]): Promise<Map<string, string>> => {
      let ids = [...new Set(eids)]
      if (!ids.length) return new Map()
      let rows = await query(line`.entity.eid=${ids}&?acts_for`)
      let agents = new Map(
        rows.map((r) => [r.entity.eid, principals([r])[0]] as const),
      )
      return new Map(ids.map((id) => [id, agents.get(id) ?? id]))
    },
    // A committed release identified by its original deploy invocation.
    deployReceipt: async (app: Pick<App, 'eid'>, release: string) => {
      let row = await one(
        line`.entity.eid=${release}&.deploy.app=${app.eid}&.fields=deploy.version,deploy.draft`,
      )
      if (row?.deploy) {
        let { version, draft } = row.deploy
        return { version, draft: draft ? idOf(draft) : undefined }
      }
    },
    // One release of the app, by its version.
    deployAt: async (app: App, version: number) => {
      let row = await one(
        line`.deploy.app=${app.eid}&.deploy.version=${version}&?created&?code_review`,
      )
      return row?.deploy ? (await commitNotes([deployOf(row)]))[0] : null
    },
    // A toolkit remake keeps the deploy's version and records its new
    // source in the switch history. Both histories own immutable assets a
    // page already open may still load, as the blob sweep keeps them.
    released: async (app: App, source: string) =>
      !!(await one(
        line`(.deploy.app=${app.eid}&.deploy.source=${source})|(.switched.app=${app.eid}&.switched.source=${source})`,
      )),
    // Every time this app's store was put back to a moment, newest first
    // (recover.ts, T-34507). Never cached, for the reason `deploys` is not: a
    // restore reads its own trail back the moment it writes to it.
    // Each restore of an app's store, or with `operator` of a space's
    // Operator, newest first.
    restores: async (of: App | Space, operator = false) =>
      (await query(
        operator
          ? line`.restored.space=${of.eid}`
          : line`.restored.app=${of.eid}`,
      ))
        .map(restoreOf)
        .sort((a, b) => b.at.localeCompare(a.at)),
    // Every space there is, and every app, a page at a time: only the
    // kernel's own sweeps running inside the directory ask. A tool works
    // in one space, and a person only ever sees their own.
    all: async (): Promise<Space[]> =>
      (await inPages(line`.space&${sub(SPACE_ABOUT)}`)).map(spaceOf),
    meteredSpaces: async (): Promise<MeteredSpace[]> =>
      (await inPages(line`.space&${sub(SPACE_METER)}`)).map(meteredSpaceOf),
    // Every app of these spaces, a few spaces at a time, each read sought
    // by the apps' space. Paged in the number's order instead, a page of the
    // apps' hundreds of shapes read and sorted all 2,680 of them, every page
    // of the hourly meter (bug 73244693).
    allApps: async (spaces: Pick<Space, 'eid'>[]): Promise<App[]> => {
      let apps: App[] = []
      for (let at = 0; at < spaces.length; at += SPACES) {
        let eids = spaces.slice(at, at + SPACES).map((s) => s.eid)
        let read = await inPages(line`.app.space=${eids}&${sub(ABOUT)}`)
        apps.push(...read.map(appOf))
      }
      return apps
    },
    // What the hourly meter reads of every app of these spaces (usage.ts
    // `sweep`), a few spaces at a time, each read whole. The meter runs
    // inside the directory, and its reads held a directory request two
    // seconds at the hour (bug 73244693): with every property an app is read
    // with, paged, each page of a big space read all its apps again. Over
    // SQLite this read takes a quarter of that time.
    meteredApps: async (
      spaces: Pick<Space, 'eid'>[],
    ): Promise<MeteredApp[]> => {
      let apps: MeteredApp[] = []
      for (let at = 0; at < spaces.length; at += SPACES) {
        let eids = spaces.slice(at, at + SPACES).map((s) => s.eid)
        let read = await query(line`.app.space=${eids}&.fields=${METERED}`)
        apps.push(...read.map(meteredAppOf))
      }
      return apps
    },
    // Every person, space, app, seat, invite and agent there is,
    // each read with only the properties `fields` names for its kind, and a
    // kind it names none for not read: an outreach trial, which writes to
    // every space (outreach.ts), and nothing else, asks this. A page reads
    // only the rows it draws (admin.ts `gather`). Fresh, since a trial reads
    // what is.
    census: async (fields: CensusFields): Promise<Census> => {
      let read = (kind: keyof CensusFields, of: Built) => {
        let paths = fields[kind]
        return paths?.length
          ? query(line`${sub(of)}&.fields=${paths}`)
          : Promise.resolve([])
      }
      let [people, spaces, apps, seats, referrals, agents] = await Promise.all([
        read('people', line`.person`),
        read('spaces', line`.space`),
        read('apps', line`.app`),
        read('seats', line`.member`),
        read('referrals', line`.referral`),
        // The agents a stamp may name (stamps.ts `writers`).
        read('agents', line`.acts_for`),
      ])
      return { people, spaces, apps, seats, referrals, agents }
    },
    // The outreach trials (outreach.ts), newest first, and the letters one
    // wrote: the admin's Letters page, and nothing else, asks these.
    trials: async () =>
      (await query(
        line`.outreach_trial&?outreach_batch&?outreach_written&?created`,
      )).sort((a, b) =>
        (b.created?.at ?? '').localeCompare(a.created?.at ?? '')
      ),
    letters: async (trial: string) =>
      await query(line`.outreach_letter.trial=${trial}&?doc`),
    // The app that answers the space's bare hostname, if it has one: the one
    // in this space wearing `home` (T-34227). At most one does — `homing`
    // below is the rule — so the first row is the answer.
    // A trashed app is nobody's front page (erase.ts, T-34430): the word
    // stays on it so a restore puts the space back exactly as it was, and
    // until then the space is one with no front page — which is the ordinary
    // state and already has an answer everywhere.
    home: async (space: Space) => (await self.routing(space)).home,
    // A person's membership row: the eid, so an invite can revise or remove
    // the one that stands, and the role, which is the same question asked
    // shorter.
    member: async (space: Pick<Space, 'eid'>, person: string) => {
      // Nobody is a member of nothing. An empty person is a caller who has not
      // signed in (anon.ts), and it must never be asked: `.member.person=`
      // reads as that property being absent, which is a question that could
      // answer yes and hand a stranger a seat.
      if (!person) return null
      let row = await one(
        line`.member.space=${space.eid}&.member.person=${person}`,
      )
      return row?.member ? { eid: row.entity.eid, role: row.member.role } : null
    },
    role: async (space: Pick<Space, 'eid'>, person: string) =>
      (await self.member(space, person))?.role ?? null,
    changeMember: async (
      seat: { eid: string; role: Role },
      role: Role | null,
      headers: Record<string, string>,
    ) => {
      try {
        await write({
          entities: [{
            entity: { eid: seat.eid },
            $was: { member: { role: token(seat.role) } },
            ...role ? { member: { role } } : { tombstone: {} },
          }],
        }, headers)
      } catch (error) {
        if (
          error instanceof Error && error.name == 'Refused' &&
          error.message == LAST_OWNER
        ) throw new CallError('conflict', LAST_OWNER)
        throw error
      }
    },
    // What one person holds on one app, by a grant rather than a seat
    // (T-37615): a guest invited to this app and nothing else in the space.
    // The same guard as `member` — an empty person is a caller who has not
    // signed in, and `.grant.person=` would read as that property being absent
    // and hand a stranger somebody's grant.
    appGrants: (app: App, person: string) => appGrants(app, person),
    spaceAppGrants: async (space: Space, person: string) =>
      person
        ? grantNames(
          await query(
            line`.grant.app.app.space=${space.eid}&.grant.person=${person}`,
          ),
        )
        : new Map<string, string[]>(),
    grant: async (app: App, person: string) => {
      let grants = await appGrants(app, person)
      let access = roleLevel(grants.map((g) => g.access))
      let primary = grants.find((g) => g.access == access) ?? grants[0]
      return primary
        ? {
          eid: primary.eid,
          access: access ?? 'viewer' as Role,
          ...grants.some((g) => g.build) ? { build: true } : {},
        }
        : null
    },
    // The invitation standing for this person on a space or an app (invite.ts,
    // T-37880): the eid, so asking again revises the one that stands, and the
    // role it offers. The same guard as `member`.
    appInvites: async (to: string, person: string) => {
      if (!person) return []
      return (await query(line`.invite.to=${to}&.invite.person=${person}`))
        .flatMap((row) =>
          row.invite ? [{ eid: row.entity.eid, role: row.invite.role }] : []
        )
    },
    invite: async (to: string, person: string) => {
      if (!person) return null
      let known = held(to, person)
      if (known !== undefined) return known
      let row = await one(
        line`.invite.to=${to}&.invite.person=${person}`,
      )
      return row?.invite ? { eid: row.entity.eid, role: row.invite.role } : null
    },
    // One invitation by the eid its letter carries, and who sent its latest
    // letter, when one went. Fresh, because the click that accepts it is
    // often the second one on the same letter.
    invitation: async (eid: string) => {
      let row = await one(line`.entity.eid=${eid}`)
      return row?.invite
        ? {
          eid: row.entity.eid,
          to: idOf(row.invite.to),
          person: idOf(row.invite.person),
          role: row.invite.role,
          by: row.invite.by ? idOf(row.invite.by) : null,
        }
        : null
    },
    // An invite link by the code its address carries, or by its eid.
    inviteLink: async (
      by: { code: string } | { eid: string },
    ): Promise<InviteLink | null> => {
      let row = await one(
        'code' in by
          ? line`.invite_link.code=${by.code}&?invite_used`
          : line`.entity.eid=${by.eid}&.invite_link&?invite_used`,
      )
      let link = row?.invite_link
      return row && link
        ? {
          eid: row.entity.eid,
          code: link.code,
          to: idOf(link.to),
          roles: link.roles,
          name: link.name ?? null,
          phone: link.phone ?? null,
          by: link.by ? idOf(link.by) : null,
          used: row.invite_used ? idOf(row.invite_used.person) : null,
        }
        : null
    },
    // Everyone holding or offered a place in these spaces and their apps, by
    // their eids or a walk to them: each seat, each guest's grant and each
    // invitation standing, what to call each of those people, and the roles'
    // assigned reviewers in one read (people.ts gives it its shape, keeping what is
    // of the space it draws). Fresh, because the page showing it is the page
    // an invitation was just sent again from. Shown to a `viewer`, it
    // leaves out whom they never see (`seenIn`); the platform's own reads
    // name no viewer and read every place.
    people: async (
      spaces: string[] | { path: Built },
      viewer?: string,
    ): Promise<
      Pick<Listing, 'held' | 'persons'> & {
        reviewers: Map<string, Map<string, string>>
      }
    > => {
      if (Array.isArray(spaces) && !spaces.length) {
        return { held: [], persons: new Map(), reviewers: new Map() }
      }
      let at = 'path' in spaces ? spaces.path : line`=${spaces}`
      let rows = await query(chain([
        ...placed(at),
        line`(.app_role_review.app.app.space${sub(at)})`,
      ], '|'))
      let all = {
        held: heldOf(rows),
        persons: personsOf(rows, true),
        reviewers: roleReviewersOf(rows),
      }
      return viewer == undefined ? all : seenIn(all, viewer)
    },
    // Invitation choices from other spaces the caller owns. Read seats and
    // possible matches together so a People page can ask alongside its space.
    inviteRoster: async (
      person: string,
      destination: string | Promise<string>,
    ): Promise<Map<string, Known> | null> => {
      let mine = line`.members_space.member.person=${person}`
      let [rows, seats, space] = await Promise.all([
        query(chain([
          line`(.app.space${sub(mine)})`,
          ...placed(mine, false),
        ], '|')),
        decided.seats(person, 'owner'),
        destination,
      ])
      let owned = new Set(
        seats.filter((s) => !s.space.trashed)
          .map((s) => s.space.eid),
      )
      if (!owned.delete(space)) return null
      let apps = new Set(
        rows.flatMap((r) =>
          r.app && owned.has(idOf(r.app.space)) ? [r.entity.eid] : []
        ),
      )
      let eligible = new Set(
        heldOf(rows)
          .filter((h) => h.held == 'seat' ? owned.has(h.on) : apps.has(h.on))
          .map((h) => h.person),
      )
      eligible.delete(person)
      let persons = personsOf(rows)
      let seen = seenBy(
        new Set([...persons].flatMap(([id, p]) => p.bot ? [id] : [])),
        person,
      )
      return new Map(
        [...persons].filter(([id]) => eligible.has(id) && seen(id)),
      )
    },
    // Public handles from each person's own space, read together.
    personHandles: async (people: string[]): Promise<Map<string, string>> => {
      if (!people.length) return new Map()
      let rows = await query(line`
        (.member.own=true&.member.person=${people})
        |(.space&!trashed&.members_space.member.person=${people})
      `)
      let slugs = new Map(
        rows.flatMap((r) =>
          r.space && !platformSpace(r.space)
            ? [[r.entity.eid, r.space.slug] as const]
            : []
        ),
      )
      return new Map(rows.flatMap(({ member }) => {
        if (!member) return []
        let slug = slugs.get(idOf(member.space))
        return slug ? [[idOf(member.person), slug] as const] : []
      }))
    },
    // How many invitations this person has sent in the hour it names. Fresh:
    // two invitations a second apart must not both read the same count.
    inviting: async (person: string) =>
      (await one(line`.entity.eid=${person}`))?.inviting ?? null,
    // The person's stable codes for invites and public share links.
    referralCodes: async (person: string) =>
      (await one(line`.entity.eid=${person}`))?.referral_code ?? {},
    referrer: async (code: string) =>
      (await one(line`.referral_code.code=${code}&.person&!trashed`))?.entity
        .eid ??
        null,
    shareReferrer: async (code: string) =>
      (await one(line`.referral_code.share=${code}&.person&!trashed`))?.entity
        .eid ??
        null,
    // Who signed up through a referral, and the month each one gave once
    // they built an app: those `inviter` invited, or everybody's.
    referrals: async (inviter?: string): Promise<Referral[]> =>
      (await query(
        line`${
          sub(inviter ? line`.referral.inviter=${inviter}` : line`.referral`)
        }&?badge_referral&?rewarded&?created&.order=-created.at`,
      )).flatMap(referralOf),
    // The referral that brought this person in, or null.
    referral: async (invitee: string): Promise<Referral | null> =>
      (await query(
        line`.referral.invitee=${invitee}&?badge_referral&?rewarded&?created`,
      ))
        .flatMap(referralOf)[0] ?? null,
    // Whether this person has built an app of their own: one in a space they
    // own that is not a copy of somebody else's.
    built: async (person: string) => {
      let spaces = await self.spaces(person, 'owner')
      return (await self.apps(spaces)).some((a) => !a.installed)
    },
    // Everyone in a space, by person eid — who to tell when an app's tools
    // move (declared.ts `toolsChanged`), since reaching the app is exactly
    // being in the space.
    members: async (space: Pick<Space, 'eid'>): Promise<string[]> =>
      (await query(line`.member.space=${space.eid}`))
        .map((r) => r.member && idOf(r.member.person))
        .filter((p): p is string => !!p),
    // Everyone in a space with their role: who may answer what an act
    // needs (operator-route.ts `route`).
    roles: async (space: Pick<Space, 'eid'>) =>
      (await query(line`.member.space=${space.eid}`)).flatMap((r) =>
        r.member && idOf(r.member.person)
          ? [{ person: idOf(r.member.person)!, role: r.member.role as Role }]
          : []
      ),
    friendOfOwner: (space: string, person: string) =>
      ownerFriend(query, space, person),
    // What a space paid for its plan outside the payment provider, oldest
    // first (@yaks/platform/plan-payment).
    planPayments: async (space: Pick<Space, 'eid'>): Promise<Payment[]> =>
      (await query(line`.plan_payment.space=${space.eid}`))
        .flatMap((r) => {
          if (!r.plan_payment) return []
          let { space: _, by, ...p } = r.plan_payment
          return [{
            ...p,
            reference: p.reference ?? null,
            by: by ? idOf(by) ?? null : null,
          }]
        })
        .sort((a, b) => a.at.localeCompare(b.at)),
    // Everyone who owns a space, by person eid.
    owners: async (space: Pick<Space, 'eid'>): Promise<string[]> =>
      (await query(line`.member.space=${space.eid}&.member.role=owner`))
        .map((r) => r.member && idOf(r.member.person))
        .filter((p): p is string => !!p),
    // The owner a question for the space is asked of, who reads it in
    // Updates: somebody's before an account of the fleet's own (bots.ts),
    // such as the platform's admin an agent acts as.
    asked: async (space: Pick<Space, 'eid'>): Promise<string | undefined> => {
      let owners = await self.owners(space)
      let fleet = owners.length
        ? (await query(line`.entity.eid=${owners}&.email`))
          .filter((r) => isFleetAddress(r.email?.address ?? ''))
          .map((r) => r.entity.eid)
        : []
      return owners.find((p) => !fleet.includes(p)) ?? owners[0]
    },
    // Add the plan's building credit to what is left of the starter. A first
    // paid subscription marks its owners as subscribed on either tier, and
    // a space's trial (@yaks/platform/trial) as subscribed: what the trial
    // turned into, counted once. Subscribing to the Plus plan while the
    // trial is still open gives SUBSCRIBED (D-476); a space with no trial
    // gives it on its owners' first paid subscription. The Pro plan gives
    // PRO_GRANT once per space, paid or comped. The guards make a repeated
    // delivery give each once.
    granting: async (
      space: Space,
      on: { subscribed: boolean; pro: boolean },
      now: Date = new Date(),
    ): Promise<Bundle[]> => {
      let owners = on.subscribed ? await self.owners(space) : []
      let [rows, held] = await Promise.all([
        Promise.all(owners.map((p) => one(line`.entity.eid=${p}&?subscribed`))),
        on.pro ? one(line`.entity.eid=${space.eid}&?pro_grant`) : null,
      ])
      let fresh = owners.filter((_, i) => !rows[i]?.subscribed)
      let tried = on.subscribed && !!space.trial && !space.trial.subscribed
      let pro = on.pro && !!held && !held.pro_grant
      // A space never given a trial (as every space is until trials begin,
      // trial.ts) keeps the first-subscription credit, once a person.
      let plus = !on.pro &&
        (space.trial
          ? tried && inTrial(space.trial, now.getTime())
          : fresh.length > 0)
      let dollars = pro ? PRO_GRANT : plus ? SUBSCRIBED : 0
      return [
        ...(dollars || tried
          ? [{
            entity: { eid: space.eid },
            ...(dollars
              ? { starter: { dollars: topUp(space, dollars, now) } }
              : {}),
            ...(pro ? { pro_grant: { at: now.toISOString() } } : {}),
            ...(tried ? { plan_trial: { subscribed: now.toISOString() } } : {}),
            $was: {
              ...(dollars
                ? {
                  starter: {
                    dollars: space.starter == null
                      ? null
                      : token(space.starter),
                  },
                }
                : {}),
              ...(pro ? { pro_grant: { at: null } } : {}),
              ...(tried ? { plan_trial: { subscribed: null } } : {}),
            },
          }]
          : []),
        ...fresh.map((p) => ({
          entity: { eid: p },
          subscribed: { space: space.eid },
          $was: { subscribed: { space: null } },
        })),
      ]
    },
    // Who is at an address, if the platform has met them. signin.ts's
    // `personOf` asks this same question and mints when the answer is
    // nobody, which is how an invited person's later sign-in finds the row
    // the invite made.
    personAt: async (email: string) =>
      (await one(line`.person&.email.address=${email}`))
        ?.entity.eid ?? null,
    // Who has this mobile number (@yaks/phone `mobile`'s form), if anyone:
    // where a text that arrived is from.
    phoned: async (number: string) =>
      (await one(line`.person&.phone.number=${number}`))
        ?.entity.eid ?? null,
    // A space's registered line, independent of the transport selected for it.
    textSpace: async (number: string) => {
      let row = await one(
        line`.space&.phone.number=${number}&${sub(SPACE_ABOUT)}`,
      )
      return row ? spaceOf(row) : null
    },
    // The numbers the platform holds for this space (numbers.ts).
    lines: async (
      space: Pick<Space, 'eid'> | { path: Built },
    ): Promise<PhoneLine[]> => {
      let at = 'path' in space ? space.path : line`=${space.eid}`
      return (await query(
        line`.phone_line.space${sub(at)} !phone_line.returned ?trashed`,
      ))
        .map(lineOf)
    },
    // A held number, including its trash state, wherever it was assigned.
    heldLine: async (
      number: string,
    ): Promise<{ space: Space; line: PhoneLine } | null> => {
      let row = await one(
        line`.phone_line.number=${number} !phone_line.returned ?trashed`,
      )
      if (!row?.phone_line) return null
      let held = lineOf(row)
      let space = await self.at(held.space)
      return space ? { space, line: held } : null
    },
    // The numbers in the platform's shared pool (text-pool.ts), held and in
    // no trash, in the order a pool number is chosen.
    pool: async (): Promise<PhoneLine[]> =>
      (await query(
        line`.phone_line.pool=true !phone_line.returned ?trashed`,
      ))
        .map(lineOf)
        .filter((l) => !l.trashed)
        .sort((a, b) => a.number.localeCompare(b.number)),
    // Which app each pool number texts the person at `to` for.
    pairs: async (to: string): Promise<{ number: string; app: string }[]> =>
      (await query(line`.pool_pair.to=${to}`)).map((r) => ({
        number: r.pool_pair!.number,
        app: idOf(r.pool_pair!.app),
      })),
    // The app whose own number this is (an app row's `phone{number}`), with
    // its space: where a text that arrived at it is kept (app-texts.ts).
    lined: async (number: string) => {
      let row = await one(line`.app&.phone.number=${number}`)
      return row ? await self.appAt(row.entity.eid) : null
    },
    // The same question the other way: where the platform writes to this
    // person — the letter's envelope, and nothing else (T-32629).
    emailAt: async (person: string): Promise<string | null> =>
      (await self.known(person))?.email ?? null,
    // Text-only people have no email, so `known` cannot supply their number.
    phoneAt: async (person: string): Promise<string | null> =>
      (await one(line`.entity.eid=${person}&.person&.phone`))?.phone
        ?.number ??
        null,
    // The number a person agreed to be texted at, in the words they agreed
    // to (@yaks/phone), or null when they have not agreed. Read off their
    // row rather than through `known`: a person who signed up by text has a
    // number and no address.
    texting: async (person: string): Promise<Texting | null> => {
      let [them, [row]] = await Promise.all([
        one(line`.entity.eid=${person}`),
        theirs(person, line`.sms_consent.person=${person}`),
      ])
      let agreed = row?.sms_consent
      let number = them?.phone?.number
      return number && agreed
        ? {
          number,
          consent: agreed.consent,
          at: agreed.at,
          ...(agreed.space ? { space: idOf(agreed.space) } : {}),
        }
        : null
    },
    // How this person chose to be told what their Operators tell them, or
    // null when they have not chosen (operator-alerts.ts `routeOf`).
    alerts: async (person: string): Promise<Alerting | null> =>
      (await one(line`.entity.eid=${person}`))?.operator_alerts?.channel ??
        null,
    // When this person answered Not now to alerts offered on a device, or
    // null (operator-page.ts `alertsOffer`).
    alertsDeclined: async (person: string): Promise<string | null> =>
      (await one(line`.entity.eid=${person}`))?.operator_alerts?.declined ??
        null,
    // How many free spaces this person may own (@yaks/platform/plans
    // `freeSpaces`): their own `free_spaces`, else their seat's role in the
    // platform's own space, else one person's.
    freeSpaces: async (person: string): Promise<number> => {
      let them = await one(line`.entity.eid=${person}`)
      if (them?.free_spaces) return freeSpaces(them.free_spaces)
      let meta = await one(
        line`.space.store=${PLATFORM_SPACE}&?role_free_spaces`,
      )
      let role = meta && await self.role({ eid: meta.entity.eid }, person)
      return freeSpaces(role && meta.role_free_spaces?.[role])
    },
    // The capacity for creating free spaces.
    spaceRoom: async (person: string) => {
      let [owned, allowed] = await Promise.all([
        self.spaces(person, 'owner'),
        self.freeSpaces(person),
      ])
      let held = owned.filter((space) => free(space) && !space.trashed)
      return { held, allowed, canCreate: held.length < allowed }
    },
    // The free spaces a seat of each role in the platform's own space may
    // own, where one was set (`role_free_spaces`).
    roleSpaces: async (): Promise<Partial<Record<Role, Allowance>>> =>
      (await one(line`.space.store=${PLATFORM_SPACE}&?role_free_spaces`))
        ?.role_free_spaces ?? {},
    // How this person keeps the panes of their pages: the side collapsed to
    // icons, and what sits at the right put away and how wide.
    panes: async (person: string): Promise<Panes> => {
      let row = await one(line`.entity.eid=${person}`)
      let width = row?.desk_aside?.width
      return {
        ...row?.desk_skin?.name ? { skin: row.desk_skin.name } : {},
        ...row?.desk_sidecar ? { sidecar: row.desk_sidecar } : {},
        collapsed: !!row?.desk_sidebar?.collapsed,
        shut: !!row?.desk_aside?.shut,
        ...width ? { width } : {},
      }
    },
    // The browsers and phone apps this person allowed notifications on
    // (@yaks/push), each as its `PushSubscription` or its push token gave
    // it, and since when.
    pushes: async (
      person: string,
    ): Promise<(Target & { since?: string })[]> => {
      let [browsers, phones] = await Promise.all([
        theirs(person, line`.push_subscription.person=${person}&?created`),
        theirs(person, line`.push_device.person=${person}&?created`),
      ])
      let since = (created?: { at?: string }) =>
        created?.at ? { since: created.at } : {}
      return [
        ...browsers.flatMap(({ push_subscription: sub, created }) =>
          sub
            ? [{
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
              ...sub.declarative ? { declarative: true } : {},
              ...since(created),
            }]
            : []
        ),
        ...phones.flatMap(({ push_device: phone, created }) =>
          phone ? [{ token: phone.token, ...since(created) }] : []
        ),
      ]
    },
    // The status the service returned for a retired subscription, without
    // the endpoint or keys. Its own eid identifies the browser in Settings.
    pushLosses: async (
      person: string,
      limit = 100,
    ): Promise<{ browser: string; at: string; status: Gone }[]> =>
      (await theirs(
        person,
        line`.push_loss.person=${person} .order=-push_loss.at .limit=${limit}`,
      ))
        .flatMap(({ entity, push_loss: loss }) =>
          loss
            ? [{ browser: entity.eid, at: loss.at, status: loss.status }]
            : []
        ),
    // A conversation refresh needs only the servers that can open a mention.
    mentionServers: async (person: string): Promise<Bundle[]> =>
      (await query(line`.mcp_server.owner=${person}&.mentions`))
        .map(({ policy: _, ...row }) => row as Bundle),
    // This person's MCP servers and the lists they offer the Operator's page
    // (operator-lists.ts), each as its row: asked beside the page that draws
    // them (manage.ts `foresee`), so they travel in that page's trip.
    listings: async (person: string) => {
      let bare = ({ policy: _, ...row }: ReadRow) => row as Bundle
      let [servers, lists] = await Promise.all([
        query(line`.mcp_server.owner=${person}&*`),
        query(line`.mcp_list.server.mcp_server.owner=${person}&*`),
      ])
      return { servers: servers.map(bare), lists: lists.map(bare) }
    },
    // The OAuth grants this person holds, as their agents are listed
    // (grant-rows.ts), and whether those rows are whole.
    grants: async (person: string) => {
      let [them, rows] = await Promise.all([
        one(line`.entity.eid=${person}`),
        theirs(person, line`.oauth_grant.person=${person}&!cancelled`),
      ])
      return {
        listed: !!them?.grants_listed,
        held: !!them,
        rows: rows.flatMap(({ oauth_grant: g }) =>
          g ? [{ ...g, person: idOf(g.person) }] : []
        ),
      }
    },
    // The display name, including for people with no email. Read the same
    // row as the dashboard's other person lookups so they share one answer.
    // Whether a person hides their presence from their friends
    // (`presence{hidden}`), read off the same row as their name.
    presenceHidden: async (person: string): Promise<boolean> =>
      !!(await one(line`.entity.eid=${person}`))?.presence?.hidden,
    nameAt: async (person: string): Promise<string | null> =>
      callerName(await one(line`.entity.eid=${person}`)),
    // Whether this person is a newcomer (`newcomerIs`).
    newcomer: async (person: string) =>
      newcomerIs(await one(line`.entity.eid=${person}`)),
    // Whether this person still wears a newcomer's mark: a newcomer, or one
    // signing up this moment, their address given and what their box built
    // not yet kept (newcomer.ts `keep` lifts the mark).
    signingUp: async (person: string) =>
      !!(await one(line`.entity.eid=${person}`))?.newcomer,
    // Whether this person is nobody's (`testIs`): what a failure, an app's
    // error or a funnel step of theirs is tagged with.
    tested: async (person: string) =>
      testIs(await one(line`.entity.eid=${person}`)),
    // Which of these people are bots (`testIs`), in one read: accounts people
    // never see (@yaks/platform/bots `seenBy`). A space or app eid among them
    // is nobody's account, so never one.
    bots: async (people: string[]): Promise<Set<string>> => {
      let ids = [...new Set(people.filter(Boolean))]
      if (!ids.length) return new Set()
      return new Set(
        (await query(line`.entity.eid=${ids}`))
          .filter((r) => r.person && testIs(r))
          .map((r) => r.entity.eid),
      )
    },
    // Whom a funnel step this person takes away from any request is for, and
    // the campaign it counts under (funnel.ts `step`): their address, the
    // campaign a newcomer came to the box by (identity.ts `begun`), and
    // whether they are nobody's (`testIs`).
    stepper: async (person: string): Promise<Stepper> => {
      let row = await one(line`.entity.eid=${person}`)
      return {
        who: row?.email?.address ?? null,
        campaign: row?.newcomer?.campaign ?? '',
        test: testIs(row),
      }
    },
    // All at once, from the person's one row: what to call them, where to
    // write to them and the mobile number they gave. Null for anybody the platform has no address for.
    known: async (person: string) =>
      (await self.persons([person])).get(person) ?? null,
    // The same, for many people in one read.
    persons: async (persons: string[]): Promise<Map<string, Known>> => {
      if (!persons.length) return new Map()
      return personsOf(await query(line`.entity.eid=${persons}`))
    },
    // The verified people who claimed these browsers' earlier guest words.
    // Live authorship may retain a browser after both row stamps changed.
    browserOwners: async (vias: string[]): Promise<Map<string, string>> => {
      if (!vias.length) return new Map()
      let rows = await query(line`.entity.eid=${vias}&.fields=browser.by`)
      return new Map(
        rows.flatMap((r) =>
          r.browser?.by ? [[r.entity.eid, idOf(r.browser.by)]] : []
        ),
      )
    },
    // Every space this person belongs to, the meta space left out: `yak` is
    // the platform's own, and a person who owns it (the first to sign in)
    // still means their own space when they name none. Name a role and the
    // answer is the spaces they hold it in — `owner` is the set that means
    // "spaces of theirs", which is not the set they can see (T-33142).
    spaces: async (person: string, role?: Role): Promise<Space[]> =>
      (await self.seats(person, role)).map((s) => s.space),
    // The same question with the seat kept: what the person is in each space,
    // which the membership read already answered. Asking `role` back per space
    // afterwards was a second read for a row this one held, and reading the
    // spaces one eid at a time was a third per space — three spaces cost eight
    // round trips where the whole answer is three (T-35431).
    seats: async (person: string, role?: Role): Promise<Seat[]> =>
      await decided.seats(person, role),
    // The spaces out of the trash that each of these people owns, by person,
    // the meta space left out.
    standing: async (people: string[]): Promise<Map<string, Space[]>> => {
      let out = new Map<string, Space[]>()
      if (!people.length) return out
      let spaces = new Map(
        (await query(
          line`.space&!trashed&.members_space.member.person=${people}&${
            sub(SPACE_ABOUT)
          }`,
        )).map(spaceOf).filter((s) => !platformSpace(s))
          .map((s) => [s.eid, s]),
      )
      if (!spaces.size) return out
      let at = [...spaces.keys()]
      let seats = await query(
        line`.member.space=${at}&.member.person=${people}&.member.role=owner`,
      )
      for (let { member } of seats) {
        let space = member && spaces.get(idOf(member.space))
        if (!member || !space) continue
        let person = idOf(member.person)
        out.set(person, [...out.get(person) ?? [], space])
      }
      return out
    },
    // Every seat, the meta space's among them: the same read, and what says
    // whether this person may address the platform's own store (agent.ts
    // `spoken`), which is a seat in `yak` like any other.
    seated: async (person: string, role?: Role): Promise<Seat[]> =>
      await decided.seated(person, role),
    // Their seats in `spaces` alone, read by key: a line about one space
    // never reads every seat.
    seatedIn: async (
      person: string,
      spaces: string[],
      role?: Role,
    ): Promise<Seat[]> => await decided.seatedIn(person, spaces, role),
    // The eid of each space this person sits in, with their role there: all
    // of them whatever a caller goes on to keep, so that every question about
    // a person's seats is the one line, asked once.
    sitting: async (person: string): Promise<Map<string, Role>> =>
      new Map(
        (await theirs(person, line`.member.person=${person}`)).flatMap((
          m,
        ) => m.member ? [[idOf(m.member.space), m.member.role]] : []),
      ),
    // Membership, app grants, spaces and apps are one question at the connector door.
    // Reverse associations let the directory answer it without waiting for
    // ids learned from an earlier read.
    reachable: async (
      person: string,
      withGrants = false,
    ): Promise<{
      space: Space
      app: App
      role: Role
      roles?: string[]
      guest?: true
    }[]> => {
      if (!person) return []
      let mine = line`.members_space.member.person=${person}`
      let granted = line`.grants_app.grant.person=${person}`
      let spacesIn = withGrants
        ? line`(${sub(mine)})|(.apps${sub(granted)})`
        : mine
      let appsOfSeats = line`.app.space${sub(mine)}`
      let appsIn = withGrants
        ? line`(${sub(appsOfSeats)})|(${sub(granted)})`
        : appsOfSeats
      let since = wrote(META_STORE)
      // Each row with the parts `spaceOf` and `appOf` read, and no others:
      // an app's whole row is much more than the reach says of it. No app in
      // the trash is reached, and a space's trash only grows, so none is read
      // whole to be dropped.
      let rows = await query(chain([
        line`(.member.person=${person})`,
        withGrants ? line`|(.grant.person=${person})` : NONE,
        line`|(.space&(${sub(spacesIn)})&${sub(SPACE_ABOUT)})`,
        line`|(.app&(${sub(appsIn)})&${sub(LIVE)}&${sub(ABOUT)})`,
      ]))
      let spaces = new Map(
        rows.filter((r) => r.space).map((r) => [r.entity.eid, spaceOf(r)]),
      )
      let roles = new Map(
        rows.filter((r) => r.member).map((
          r,
        ) => [idOf(r.member!.space), r.member!.role as Role]),
      )
      let apps = rows.filter((r) => r.app).map(appOf)
      let grants = grantNames(rows)
      // Every live app of each space they sit in, the platform's and an empty
      // one too, is what this request's `live` of those spaces asks.
      keep(roles.keys(), apps, since, 'live')
      return [...spaces.values()].flatMap((space) => {
        if (platformSpace(space) || space.trashed) return []
        let seat = roles.get(space.eid)
        return apps.filter((app) => app.space == space.eid)
          .flatMap((app) => {
            let { role, roles, guest } = appStanding(seat, grants.get(app.eid))
            return role
              ? [{
                space,
                app,
                role,
                ...roles ? { roles } : {},
                ...guest ? { guest } : {},
              }]
              : []
          })
      })
    },
    // The apps this person is a customer of (@yaks/platform/customers), with
    // their spaces: no seat or grant, so none of these is in `reachable`.
    customers: async (
      person: string,
    ): Promise<{ space: Space; app: App }[]> => {
      if (!person) return []
      let used = line`.app_customers_app.app_customer.person=${person}`
      let rows = await theirs(
        person,
        chain([
          line`(.space&(.apps${sub(used)})&${sub(SPACE_ABOUT)})`,
          line`|(.app&(${sub(used)})&${sub(LIVE)}&${sub(ABOUT)})`,
        ]),
      )
      let spaces = new Map(
        rows.filter((r) => r.space).map((r) => [r.entity.eid, spaceOf(r)]),
      )
      return rows.filter((r) => r.app).map(appOf).flatMap((app) => {
        let space = spaces.get(app.space)
        return space && !space.trashed && !platformSpace(space)
          ? [{ space, app }]
          : []
      })
    },
    // Every app this person is a guest of, by a grant rather than a seat
    // (T-37615), with its space and what the grant lets them do: what their
    // dashboard lists as shared with them (apps.ts `shared`). Fresh, because
    // that page is often opened right after the click that accepted one.
    granted: async (person: string): Promise<Granted[]> => {
      let held = grantNames(
        await theirs(person, line`.grant.person=${person}`),
      )
      if (!held.size) return []
      // Bare `.entity.eid=`, as in `seated`: the rows are read whole.
      let apps = (await query(line`.entity.eid=${[...held.keys()]}`))
        .filter((r) => r.app).map(appOf)
      let ids = [...new Set(apps.map((a) => a.space))]
      let spaces = new Map(
        ids.length
          ? (await query(line`.entity.eid=${ids}`))
            .filter((r) => r.space).map((r) => [r.entity.eid, spaceOf(r)])
          : [],
      )
      return apps.flatMap((app) => {
        let space = spaces.get(app.space)
        return space
          ? [{ space, app, access: appStanding(null, held.get(app.eid)).role! }]
          : []
      })
    },
    // The spaces that let a space's Operator in (T-136179), and the other
    // way, the Operators a space let in: each space with the role given.
    reaches: (operator: string | Walk) =>
      reaching('operator', 'space', operator),
    admits: (space: string | Walk) => reaching('space', 'operator', space),
    // The next free variant of a derived name: the name itself, else
    // numbered until nothing answers to it. What `own` mints, and what the
    // sign-in card offers a person before it does (T-32967).
    free: async (base: string) => await decided.free(base),
    // The person's own space, or null where they have none: the read every
    // page and door asks that may not make one. An account with no space is a
    // person who came for somebody's app (D-523), so only what they do at
    // yaks.app itself mints (`own`). Theirs is the space `own` would answer:
    // the seat marked so, else the one their address names or the only one
    // they own, else (reported) the first they own.
    owned: async (person: string): Promise<Space | null> => {
      let mine = await self.seats(person, 'owner')
      let marked = mine.find((s) => s.own)
      if (marked) return marked.space
      if (mine.length < 2) return mine[0]?.space ?? null
      let row = await one(line`.entity.eid=${person}`)
      if (!row) throw erased()
      return ownAmong(mine, row)?.space ?? unmarked(person, mine[0].space)
    },
    // The person's own space, minted the moment they first need one — at
    // sign-in, or at the first tool call by someone who signed in before this
    // existed (T-32482). Theirs is the space whose seat says so (`member.own`),
    // which a rename leaves standing: it was once the space their address
    // named, so renaming it away handed them whichever other space they owned,
    // and settings renamed a church's space for its second owner (T-135921).
    // A person seated before the mark is marked once, at the space their
    // address names or the only one they own. Being a member of somebody
    // else's is not having one, so an invited person is minted theirs here
    // rather than handed the inviter's (T-33142).
    //
    // The mint is the request `$own`, decided inside the write that makes it
    // (facets/directory-graph.ts, by `owning` below), so two doors asking at
    // once (a sign-in settling behind its answer and the first page it sent
    // them to) mint one space between them, and the later finds the earlier's.
    //
    // `want` is the address they chose at the sign-in card, taken only when it
    // is a slug and still free — the card asked the same question a moment
    // earlier and refused a taken one out loud (identity.ts `refuse`), so this
    // is the race between that answer and the mint, not the refusal a person
    // reads. Someone who already has a space is not minting one, so their
    // choice is moot here and their space's settings page is where they move
    // it (T-34137).
    own: async (person: string, want?: string): Promise<Space> => {
      let mine = await self.seats(person, 'owner')
      let marked = mine.find((s) => s.own)
      if (marked) return marked.space
      let row = await one(line`.entity.eid=${person}`)
      if (!row) throw erased()
      let found = ownAmong(mine, row)
      if (found) {
        await self.apply({
          entities: [{ entity: { eid: found.seat }, member: { own: true } }],
        }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
        return found.space
      }
      if (mine.length) return unmarked(person, mine[0].space)
      await self.stamp({
        entities: [{
          entity: { eid: '$own' },
          $own: { person, ...(want ? { want } : {}) },
        }],
      }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
      let seats = await self.seats(person, 'owner')
      let space = (seats.find((s) => s.own) ?? seats[0])?.space
      if (!space) throw erased()
      return space
    },
    // What minting a person their own space writes, decided over this
    // directory's reads: nothing once they own a space or have no row, else
    // the batch space_new writes (`minting`), at the address they chose if it
    // is still free and otherwise the next free one their address names. A
    // space nobody has named is known by the name it answers to, which is
    // what its settings page writes when one is chosen there too. `as` is the
    // person as the same write makes them, for a write that mints them too
    // (facets/signin-graph.ts `landing`), whose row is not stored yet.
    owning: async (
      person: string,
      want?: string,
      as?: Row,
    ): Promise<Bundle[]> => await decided.owning(person, want, as),
    // The space this directory is narrowed to: none, for the whole directory
    // (grants.ts `narrowed` answers one).
    narrowedTo: (): Promise<Space | null> => Promise.resolve(null),
    // Whether nobody belongs yet: read only to admit the first member.
    // Whether anybody at all holds a seat here — what identity.ts asks of the
    // meta space, so the first person ever to sign in owns the platform. The
    // admin's own seat is the seed's (`seed` above), not somebody claiming the
    // platform, so it does not answer that question: two rows are proof
    // somebody else is here, one row has to be looked at.
    memberless: async (space?: Pick<Space, 'eid'>) => {
      // Admission reads the directory directly because a cached vacancy
      // could outlive the first seat. Most sign-ins only need this answer.
      let on = space
        ? line`.member.space=${space.eid}`
        : line`.member.space.space.store=${PLATFORM_SPACE}`
      let seats = await query(line`${sub(on)}&.fields=member.person&.limit=2`)
      if (seats.length != 1) return !seats.length
      let seat = seats[0].member
      return !!seat && idOf(seat.person) == await self.personAt(ADMIN)
    },
  }
  return self
}

/** The directory a signed-in page reads, with its fenced serving copy available
 * if the primary stalls, and an app's files through `git` when given. */
export let directoryAt = (
  env: Pick<Env, 'DIRECTORY' | 'STORE' | 'META' | 'SERVING_COPY' | 'CLOCK'>,
  git?: GitStorage,
): Directory =>
  directory(env.DIRECTORY ?? { fetch: (req) => fetch(req, env) }, {
    ...git ? { git } : {},
    copy: copyOf(env),
    time: env.CLOCK,
  })

// The directory as a Store object reads it: the same client the kernel's own
// callers hold, over the meta store directly, since a Durable Object is handed
// the namespace and no service binding. Memoized per namespace so the meta
// space is seeded once per isolate rather than once per ask, and read fresh:
// what a store asks — what a space has spent this month (meter.ts
// `accounted`), whether its app is in the trash (graph.ts `tick`) — must not be
// a moment old.
let reached = new WeakMap<Namespace, Directory>()
export let directoryOf = (ns: Namespace, git?: GitStorage): Directory => {
  if (git) {
    return directory({ fetch: (req) => fetch(req, { STORE: ns }) }, { git })
  }
  let held = reached.get(ns)
  if (!held) {
    reached.set(
      ns,
      held = directory({ fetch: (req) => fetch(req, { STORE: ns }) }),
    )
  }
  return held
}
