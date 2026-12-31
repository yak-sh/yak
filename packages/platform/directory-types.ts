// A space and an app as the directory reads them, and what they carry: their
// plan, seller, pins, gallery listing and the rest. These are the directory's
// rows as every caller holds them, so a package that takes a space or an app
// from its host names it in these words.
import type { Asked, Built } from '@yaks/query'
import type { Door } from '@yaks/durable-object/door'
import type { Bundle } from '@yaks/graph'
import type { Trash, TrashPage } from '@yaks/graph/trash'
export type Restored = { bundles: Bundle[]; notices: string[] }
import type { Mode } from './access.ts'
import type { Tunnel } from '@yaks/host/tunnels'
import type { UsedCredit } from '@yaks/domains'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'

/** How a person keeps the panes of their pages (frame.ts): the side
 * collapsed to its icons (`desk_sidebar{collapsed}`), and what sits at the
 * right put away and how wide they dragged it (`desk_aside{shut, width}`). */
export type Panes = {
  collapsed: boolean
  shut: boolean
  width?: number
  sidecar?: SidecarFold
  /** The skin the person chose for these pages. */
  skin?: string
}

/** What a space pays and what the payment provider knows about it. The whole
 * row, because the webhook reads every property of it to decide whether an
 * event is news: `at` is the moment of the provider's event that last wrote
 * this, `status` is the provider's own word, and `ending` is set only when the
 * subscription will not renew. */
export type Plan = {
  tier: Tier
  per?: 'month' | 'year' | null
  customer: string
  subscription: string
  status: string
  /** when the current period began */
  from?: string | null
  until: string | null
  ending: string | null
  /** how the period is paid for */
  method?: 'card' | 'invoice' | null
  at: string
}

/** A space's connected account, as the directory holds it (sell.ts). The
 * merchant's own books are their provider's, and the platform keeps only
 * which provider it is (`via`), the id every call names them by, the
 * provider's two answers on whether they are ready (`submitted` is "they
 * finished the form", `ready` is "it will take money for them", and the
 * checkout door reads the second one alone), whether it can take US bank
 * debits (`bankDebit`), and what the provider is waiting for before it takes
 * money (`due`). */
export type Seller = {
  via: string
  account: string
  ready: boolean
  submitted: boolean
  bankDebit?: boolean
  /** it sells on the platform's own account, and `account` is '' */
  house?: boolean
  /** what the provider is waiting for, in plain words, one item each */
  due?: string[]
}

/** A space as the directory reads it: what its plan and meter read
 * (@yaks/billing/meter `Metered`), and everything else it is. */
export type Space = Metered & {
  eid: string
  // The space's handle: the root of every key it keeps in the bucket — its
  // apps' files, uploads, releases and declarations. Written once at birth
  // ({@link spaceHandle}) and never derived from the slug again, so a rename
  // moves an address and never a byte, and a space that later takes the old
  // name roots elsewhere (D-131924). A space from before the word wears its
  // slug, which is where its bytes already were (925e91572).
  store: string
  title: string
  publicName?: boolean
  // What its Operator is called (names.ts `calledOf`).
  operator: string
  // The voice its Operator speaks in on a call (@yaks/speech/choices `VOICES`), or none
  // for the provider's own.
  voice?: string | null
  // How fast its Operator speaks (@yaks/speech/choices `PACES`), or none for Normal.
  voice_speed?: string | null
  // The model that answers its calls (@yaks/speech/choices `setupOf`), the platform's
  // choice on the base persona (operator-persona.ts), or none for the
  // quickest on here.
  voice_model?: string | null
  // The larger model its talking model hands a hard request to, on the
  // provider's side (@yaks/speech/choices `BACKENDS`), the platform's choice too, or
  // none for its Operator.
  voice_backend?: string | null
  // The model that says its answers aloud where the model that answers does
  // not talk (@yaks/speech/choices `SPEAKERS`), the platform's choice too, or none for
  // the quickest of its voice's provider's.
  voice_speaker?: string | null
  // How long, in seconds, its Operator's conversations ask the model's
  // provider to keep their cached prefix, or none for the provider's default.
  cache_retention?: number | null
  // The picture it wears in place of its first letter, or null for none.
  logo?: { sha: string; type: string } | null
  // Whether the platform features this space as a publisher (`featured`,
  // T-160642): everything it shares shows the mark.
  featured?: boolean
  // Whether its apps' pages say "Website by yaks.app" at their foot on a
  // paid plan (`byline`, @yaks/serving/woven `badged`).
  byline?: boolean
  badgeHidden?: boolean
  faceRecognition?: { by: string; at: string; terms: string }
  sender?: import('@yaks/phone').Transport
  // The `plan` row its `tier` is read from, whole, for the one caller that
  // needs every property of it (plan-billing.ts). Null where none was ever
  // written.
  plan: Plan | null
  domainChoice?: string | null
  domainCreditUsed?: UsedCredit | null
  // The day the Plus plan given free runs through (`comped`, reward.ts),
  // past or to come; absent or null where none was ever given.
  comped?: string | null
  comp?: Comp | null
  // What this space sells through (sell.ts, T-34524): the connected account,
  // and whether its provider says it may take money yet. Null for a space
  // that has never asked to sell, which is almost all of them.
  seller: Seller | null
  // Where the space's own mail is beside `<space>@yaks.app`, and the provider
  // carrying it: its subdomain, set up the first time a Plus plan space uses
  // mail (@yaks/mail/domains, D-415). Null until then.
  mail?: MailDomain | null
  // Basis points set for this space. An unset fee inherits the platform rate.
  fee?: number | null
  // The site the box was given when it opened a build here, and when
  // (@yaks/directory/newcomer `previewing`); null for every space no box was given an
  // address for, which is almost all of them.
  preview?: Preview | null
  // Whether the agent has already been told where this space stands against
  // its ceilings (unseen.ts `ceiling`). The mark is `notified`, the same one
  // an error wears once it has been served; the sweep clears it when the
  // standing changes, so a new line is one the agent has not heard.
  told: boolean
  // What yaks.app changed that bears on its apps, waiting for the next write
  // a connected agent makes here (@yaks/mail/platform-news, unseen.ts
  // `news`); null when nothing waits, which is almost always.
  news?: string | null
  // In the trash, and since when (erase.ts, T-34431) — the same word an app
  // wears, on the row above it. Null for every space that is not, which is
  // almost all of them. While it is worn every hostname of the space answers
  // nothing, its apps leave every roster, its mail bounces and its slug is
  // held; its data stays until its owner confirms a purge.
  trashed: Trashed | null
  // Every subdomain this space has answered at, oldest first — the same word
  // an app wears for the same reason (T-34658). Empty for a space that has
  // never moved, which is almost all of them; each entry redirects to the
  // address it lives at now, and stays reserved until somebody forgets it.
  slugs: string[]
  // The tunnel this space has to a machine, whose opened paths an app's
  // worker reaches through a `vpc_services` door (tunnel.ts `reach`). Null for
  // a space with no tunnel, which is almost all of them.
  tunnel: Tunnel | null
  tunnelTrashed?: string | null
}

export type App = AppInfo & { policy: number; remembered?: number }

/** A site rebuilt from its web address, and when the box was given it. */
export type Preview = { site: string; at: string }

/** What a preview link shows: an open draft, or a release by its version. */
export type Shown = { draft: string } | { version: number | null }

export type AppInfo = {
  /** A transient view may keep its graph within this store alone. */
  scope?: 'store'
  /** An internal mount for an isolated preview, never directory state. */
  mount?: string
  /** The branch of its store a draft's preview reads and writes on
   * (preview.ts), never directory state. */
  branch?: number
  /** What a draft's preview link serves (preview.ts), never directory
   * state: the open draft it shows, or the release it shows by version. A
   * break there is the preview's, never the live app's. */
  shows?: Shown
  eid: string
  slug: string
  space: string
  version: number | null
  commit?: string | null
  lenses?: Record<string, number>
  // A borrowed property can move this while the app's own files stay put.
  declaration?: string | null
  source?: string | null
  files?: string | null
  // Where its uploads are kept (@yaks/blob/blob-prefix): written once at
  // birth with its store, so an app given a store it did not make keeps the
  // bytes that store names. Null where the mover has not reached the row.
  blobs?: string | null
  draft?: string | null
  fence?: string | null
  // The app's preview link (preview.ts), kept across deploys; its draft's
  // writes and its deploys are told to the link's pages.
  followed?: string | null
  script?: string | null
  // The worker its release built: empty when it built none, or when no
  // release has reached it yet, so a page asks the dispatch namespace for
  // nothing (dispatch.ts `called`); null where a release did not record it,
  // which asks.
  worker?: string | null
  title: string
  // Who may read and write its store (T-32504): 'public', 'open', or
  // 'private'. Every app is born with it said (`app_new`); a row without it is
  // read as 'private' and reported (`appOf`), since a lost row must lock an
  // app, never open it.
  access: Access
  chat?: ChatAccess
  // The app's handle: the name of everything the platform keeps for it — its
  // Durable Object, its dispatch script, its export path, its analytics rows
  // (`storeName` below). Written once at birth and never derived from a slug
  // again. Null only for an app the backfill has not reached (migrate.ts
  // `handled`), which no read can be: the pass runs on the directory's first
  // request of the deploy, before any app of it is answered for.
  store: string | null
  // Whether its store holds a form (@yaks/forms `form_held`): the sign-up
  // tools ask only the apps that do (@yaks/operator/operator-signup).
  forms?: boolean
  // The app's own number, its row's `phone{number}`: what its texts leave
  // from and arrive at (@yaks/phone/app-texts). An admin writes it once the number is
  // registered to text; null for every app without one, which texts only in
  // its pilot.
  phone?: string | null
  // Where the owner's copy of its mail goes (`bcc`), null unless they turned
  // it on.
  bcc?: string | null
  // Every address this app has answered at within its space — the slug it was
  // born at first, then each one a rename left behind, oldest first. They
  // resolve like ids ({@link slugsOf}), which is how an old link still finds
  // the app it was made for.
  slugs: string[]
  // Whether this app is the space's front page — the app wearing `home`
  // (T-34227). At most one app in a space does; `homing` below is what keeps
  // that true.
  home: boolean
  // The paths its worker answers before the app whose slug owns them, the
  // properties of that same word (D-34197, router.ts). Empty for every app that
  // never opted in, which is almost all of them.
  first: string[]
  // What this app's own store spent this month, as the hourly sweep last read
  // it (usage.ts). Null until it has been metered once.
  meter: Meter | null
  // The mark its store moves each time its rows stop naming an upload
  // (uploads.ts `withdrew`), under which the gateway keeps whether each of
  // its uploads is served (@yaks/serving/upload-permission `servableOf`). Absent until one is.
  withdrawn?: string | null
  // The offer it stands as right now, null unless it is published, and where
  // it was installed from, null unless it was.
  published: Offer | null
  installed: Pin | null
  // Where this offer stands with the gallery (@yaks/gallery/gallery-review, T-34476): null for
  // every app that never asked, which is almost all of them.
  gallery: Gallery | null
  // Whether the platform features it (`featured`, T-160642).
  featured?: boolean
  // The app's uploaded image chosen by its owner for listings.
  screenshot: string | null
  generatedIcon?: string
  // The splash images drawn for it, by their set's key (@yaks/serving/splash).
  splash?: Drawn
  // The site somebody else may own that this app was rebuilt from
  // (@yaks/directory/newcomer `previewing`): until its domain is verified here the app is
  // that site's private preview. Null for every other app.
  preview?: Preview | null
  // When this app's store was seeded and by which release (seed.ts), null
  // until it has been. A release reads it to know the seed has already run.
  seeded: Sowed | null
  // The sample a stranger at a private published app reads
  // (@yaks/visits/visits, D-134327): a store of its own holding the
  // published version's seed and nothing else. Null for every app that keeps
  // none.
  demo?: Sample | null
  preparingSample?: true
  // In the trash, and since when (erase.ts, T-34430). Null for every app that
  // is not — which is almost all of them — and every reader of an app asks
  // it: a trashed app serves nothing, declares nothing, is nobody's front
  // page and takes no mail, while its bytes and store stay recoverable.
  // Its slug is free immediately; former keeps the address to restore at.
  trashed: Trashed | null
  // Back out of the trash, and since when (erase.ts `untrash`). Null for every
  // app never restored, or trashed again since. It ranks the app among its
  // space's homes (`ranked`) in place of its birth.
  untrashed?: Trashed | null
  // When it was born, its row's `created.at`: where it ranks among its
  // space's homes (`ranked`). Empty where a fixture made it without one.
  born?: string
  // The colours this app's owner set for its installed chrome (apps.ts
  // `manifesting`/`pinned`, T-33055): the phone's splash while it opens
  // (`backgroundColor`) and the browser/status chrome around it
  // (`themeColor`), both CSS, set through `app_set`. Either half null where
  // the app never set it — the platform's own palette answers instead
  // (apps.ts `PLATFORM_THEME`/`PLATFORM_BACKGROUND`), so an app that asked
  // for neither is never colourless.
  theme: { themeColor: string | null; backgroundColor: string | null } | null
  // Whether its pages in folders resolve relative URLs from the app's root
  // rather than their own folder (`rooted`, apps.ts `asset`).
  rooted?: boolean
  // The paths it has published files at (`publishing`, @yaks/serving/public-files): a
  // request at one of them is answered its file before the app runs, and one
  // anywhere else goes on to the app without asking the directory again.
  publishing?: string[]
  // The effective join policy. Only an original app deployed before the
  // directory stored join policies can still have an undefined value.
  join?: Join | null
  // What a failing run of its tests does to a deploy, and each test's best
  // figure (`testing`, @yaks/platform/app-tests), where its owner set one or
  // a deploy ran its tests.
  testing?: { fail: OnFail; best: Record<string, number> }
}

export type Role = 'owner' | 'editor' | 'viewer'

/** A space reached by another's Operator, or the Operator's space a space let
 * in (`operator_reach`): that space, the role given, the row's eid and who gave it. */
export type Reach = { eid: string; space: Space; role: Role; by?: string }

export type Access = Mode

// The offer an app stands as while it is published (T-32888): the
// platform-wide name another space installs it by, the deploy on offer, when
// it was offered, the line a browsing agent reads, and what a copy costs
// (null for free, @yaks/selling/price).
export type Offer = {
  name: string
  version: number
  at: string
  about: string
  price: Price | null
}

// Where an installed app came from, and the version it took (T-32889). The pin
// is what makes `app_update` a deliberate act. `of` is null once the app it
// came from is gone, and the copy is still a copy. `sandboxed` is when its
// space's owner walled it off (@yaks/platform/installs), null while it runs
// like the space's own apps.
export type Pin = {
  of: string | null
  version: number
  sandboxed: string | null
}

// Where a published app stands with the gallery (@yaks/gallery/gallery-review, T-34476): when
// its owner asked to be shown on yaks.app, and when we said yes. Asked and not
// yet listed is the waiting state. A decline clears both and keeps its review.
export type Gallery = {
  askedAt: string
  askedVersion?: number
  listedAt: string
  reviewedAt?: string
  /** the published version an agent's code review read (`code_review`) */
  version?: number
  /** what that review said */
  code?: { verdict: 'approve' | 'reject'; findings: string }
  decision?: 'approved' | 'declined'
  by?: string
  via?: string
  reason?: string
}

// That the app's store carries the data its files seed it with, and the
// release that put it there (seed.ts, T-34327).
export type Sowed = { at: string; version: number }

// When an app or space entered trash and who requested it. Neither field
// grants permission for an automatic purge.
export type Trashed = {
  at: string
  by: string
  /** when it is erased for good; absent, it is kept */
  until?: string
  /** when its erasure began, after which nothing restores it */
  erasing?: string
}

/** Where a hostname's mail is, the provider's name that carries it, and which
 * ways it is turned on: `sends` and `receives`, each on where it is left out.
 * `dmarc` says its sending adds a DMARC policy, the domain having had none. */
export type MailDomain = {
  name: string
  via: string
  sends?: boolean
  receives?: boolean
  dmarc?: boolean
}

export type Written = {
  eid: string
  draft: string | null
  commit?: string | null
  path: string
  sha: string | null
  was: string | null
  size: number | null
  at: string | null
  by: string | null
}

export type Texting = {
  number: string
  consent: string
  at: string
  space?: string
}

/** Who may use an app’s embedded chat among people who can open the app. */
export let CHAT = {
  off: 'Off',
  'signed-in': 'Signed-in people',
  anyone: 'Anyone, including guests',
} as const

export type ChatAccess = keyof typeof CHAT

/** A revocable tier granted by the platform. */
export type Comp = {
  tier: 'plus' | 'pro'
  reason: string
  by: string
  /** Ends when a paid subscription at this tier or higher starts. */
  trial?: boolean
}

/** A space's use past its plan (`overageOf`): the hard cap its owner set
 * on a month of it, every dollar of it drawn, and the cents of that billed. */
export type Overage = { cap: number; spent: number; billed: number }

// What a space or an app spent this calendar month (platform.rs `Meter`,
// usage.ts writes it): on an app its own store's, on a space every app of it
// summed plus the letters it sent and received. Null where nothing has been
// metered yet.
export type Meter = {
  month: string
  // GraphQL invocation requests include hibernated WebSocket messages.
  requests: number
  // All inbound messages, and the subset included in `requests`. Older rows
  // without them remain conservative until the next hourly reading.
  ws_messages?: number
  ws_hibernated?: number
  rows_read: number
  rows_written: number
  bytes: number
  // An app's page views over the last 30 days, no month's figure.
  visits?: number
  // Stored R2 bytes, independent of the calendar month; absent before rollout.
  files?: number
  emails: number
  // Dollars spent on models this month: the Operator's and the apps' calls,
  // each weighed by its model's price (@yaks/serving/store-models).
  models: number
  // Dollars an app's voices received this month (@yaks/serving/app-rtc): Cloudflare
  // Realtime's egress, weighed at each renewal of a session's lease. It spends
  // the same space budget as `models` (`budget`).
  realtime: number
  // Dollars an app's texts cost this month (@yaks/phone/app-texts), the same budget.
  texts?: number
  // Dollars this month's photos and files past the plan's allowance cost,
  // charged by the hour (`storedDollars`), the same budget.
  stored?: number
  // The hour `stored` was last charged for, written with the charge.
  stored_at?: string | null
  // The seconds the workbench spent awake (sandbox.ts, T-34264).
  // Its own property beside `models` because a model call and a
  // container-second are billed separately, and one number made of both is a
  // number nobody can add up.
  seconds: number
  // Every dollar models, voice, texts and stored files have spent here, all months
  // together: what the starter is drawn against (`starterOf`).
  drawn?: number
  // The dollars of models, voice and texts this month that were spent for
  // the space's apps' visitors, already counted in each source's own.
  visitors?: number
  // The dollars of models, voice and texts this month that the platform's
  // owner refunded (budget.ts): off what the month spent and off `drawn`,
  // while each source's own still says what it cost.
  refunded?: number
  // The dollars of models, voice, texts and stored files this month past the
  // space's budget, billed by use (`overdrawn`).
  overage?: number
  at: string
}

/** A space as its plan and its meter read it: what its month is spent
 * against. The directory's whole space (workers/yak directory.ts `Space`)
 * is one of these and more. */
export type Metered = {
  slug: string
  store?: string | null
  // What this space pays (D-32751), a comp or a trial read as the plan it
  // gives (`tierOf`). Null for a space on no plan.
  tier: Tier | null
  // Its trial of the Plus plan (@yaks/billing/trial), where it was given one: a
  // person's first space. Null on every other.
  trial?: Trial | null
  // Whether that trial is all that gives it the Plus plan now: while it
  // does, the trial's AI use is the starter alone (`budgetOf`).
  trialing?: boolean
  // Its use past its plan, where its owner ever set a cap; null on every
  // other space, which spends nothing past its budget.
  overage?: Overage | null
  // Whether its subscription can be billed for use past its plan now: there
  // is one, and it is paid up (`billable`). A comp or a trial is not.
  billable?: boolean
  // The GB of photos and files its owner lets it hold past its plan's
  // allowance (plans.ts `filesCeiling`), where they chose any.
  extraFiles?: number | null
  // The limits it is at whose owners were told (@yaks/billing/limit-notices).
  limitsTold?: MeteredLimits | null
  // An override in dollars for the space's model and voice budget. It renews
  // monthly for an admin override and is one-time for a newcomer's build.
  budget: number | null
  // The platform's monthly Free plan allowance, where the owner set one.
  freeMonthly?: number | null
  // Whether that budget is a newcomer's one build (@yaks/directory/newcomer `oneBuild`):
  // what lifts it is keeping the app, so its refusals ask for their email
  // rather than offering a plan (@yaks/billing/standing `UNKEPT`).
  newcomer?: boolean
  // The dollars this space holds once, before its monthly budget, where it
  // holds other than `STARTER`: none for a person's later spaces
  // (directory.ts `mint`). Absent on almost every space.
  starter?: number | null
  // The percent of that budget its apps' visitors may spend together, where
  // its owner set one (`visiting`); none is `VISITORS`.
  visitors?: number | null
  // The model calls one visitor may ask its apps for in a day, where its
  // owner set a number (`visitorCalls`); none is `VISITOR_CALLS`.
  visitorCalls?: number | null
  // What it may run in sandboxes in place of its plan's, where the platform's
  // owner set it.
  compute?: Compute | null
  meter: Meter | null
}

/** A space's own sandbox allowance (`compute_allowance`): seconds a month, and
 * for its linked machine how many are awake at once, the longest command in
 * seconds, and whether new ones are coder containers. */
export type Compute = {
  seconds?: number | null
  awake?: number | null
  command?: number | null
  coder?: boolean | null
}

/** The components of a space's directory row that say how it is
 * {@link Metered}, each optional, since a row is whichever of them it wears. */
export type MeteredLimits = Told

export type Tier = 'free' | 'plus' | 'pro'

/** The monthly usage counters. Models, realtime, texts and the photos and
 * files held past the plan's allowance (`stored`) spend the same space
 * budget; their separate counters still say what each source cost. */
export type Spend =
  | 'emails'
  | 'models'
  | 'realtime'
  | 'texts'
  | 'stored'
  | 'seconds'

/** The spends counted in dollars against the space's one budget. */
export type Dollars = 'models' | 'realtime' | 'texts' | 'stored'

/** The spends each plan allows a number of. */
export type Limited = Exclude<Spend, Dollars>

export type Ceiling = 'apps' | 'requests' | 'bytes' | 'files' | Limited

/** What a space's owners have been told of: each limit it is still at, with
 * when they were told (`limits_told`). */
export type Told = Partial<Record<Ceiling, string | null>>

/** A trial as the space wears it. `through` is the day it ends, moved later
 * by each time away once its owner is back; `paused` is when its clock
 * stopped, none while it runs; `told` the notes its owners were sent, by
 * key ({@link due}), separated by spaces. */
export type Trial = {
  at: string
  through: string
  paused?: string | null
  resumed?: string | null
  subscribed?: string | null
  told?: string | null
}

/** Who may join an app through its own rows (workers/yak join.ts): a
 * manifest's `join` word, or the one its space's owner set on the app. */
export type Join = {
  emails?: string[]
  phones?: string[]
  where?: string
  domain?: string
  role?: 'viewer' | 'editor'
}

/** A price: whole cents, charged once (`interval` null) or each interval. */
export type Price = { cents: number; interval: Interval | null }

/** How often a recurring price is charged, in the payment provider's words. */
export type Interval = 'month' | 'year'

/** An app's sample: its store's handle, the sha it was made from
 * ({@link seedOf}), and the version and release it was made at, which
 * strangers are served. */
export type Sample = {
  store: string
  seed: string
  version: number | null
  release: string | null
}

/** What an app's drawn set is recorded as: its key, and whether it holds a
 * dark half. */
export type Drawn = { key: string; dark: boolean }

/** What a failing run does to a deploy, the app's `tests` setting:
 * `report` (the default) puts the release live and reports the failure as
 * an app error, `gate` puts it live only when its tests pass, and
 * `rollback` puts it live and puts the version before it back on a failure. */
export type OnFail = 'report' | 'gate' | 'rollback'

/** The meta store, in the graph's own wire. */
export type Meta = {
  /** The same transport for reads whose response carries serving metadata. */
  door?: Door
  trash?: (eids?: string[], page?: TrashPage) => Promise<Trash[]>
  restoreTrash?: (
    id: string,
    eids: string[],
    headers?: Record<string, string>,
  ) => Promise<Restored>
  purgeTrash?: (id: string, eids: string[]) => Promise<void>
  purgeTrashEntities?: (eids: string[]) => Promise<void>
  /** Write rows that are their writer's own bookkeeping (@yaks/graph `book`):
   * what one clears leaves no recoverable copy. */
  book?: (bundles: Bundle[]) => Promise<void>
  /** A filter line → the entities it selects, with canonical reference ids.
   * Public page adapters request names explicitly. A listing asks the Store
   * to screen platform bookkeeping using its authoritative vocabulary. */
  query: <Q extends string>(
    line: Q & Asked<Q>,
    opts?: {
      live?: boolean
      listing?: boolean
      trusted?: boolean
      graves?: boolean
      names?: boolean
      signal?: AbortSignal
    },
  ) => Promise<Bundle[]>
  /** a batch of bundles → the batch as applied, aliases resolved; with
   * `check`, rehearsed and kept nowhere. `unread` hears how many deleted rows
   * the batch as applied leaves out, this caller not one to read them. */
  apply: (
    bundles: Bundle[],
    headers?: Record<string, string>,
    opts?: {
      stamp?: boolean
      check?: boolean
      unread?: (rows: number) => void
    },
  ) => Promise<Bundle[]>
}

/** What answers the directory's queries. */
export type Reads = {
  read: (q: Built) => Promise<Bundle[]>
  count: (q: Built) => Promise<number>
}

// How many eids one read names: a line carries them in its address.
let CHUNK = 100

/** Each read of `keys`, a hundred keys to a read, and none for no keys. */
export let keyed = async <R = Bundle>(
  dir: Pick<Reads, 'read'>,
  keys: string[],
  read: (some: string[]) => Built,
): Promise<R[]> => {
  let all = [...new Set(keys)]
  let reads = []
  for (let i = 0; i < all.length; i += CHUNK) {
    reads.push(dir.read(read(all.slice(i, i + CHUNK))))
  }
  return (await Promise.all(reads)).flat() as R[]
}

/** Rows by eid, the first of each kept: one a page read whole stays whole. */
export let byEid = <R extends { entity: { eid: string } }>(
  ...all: R[][]
): Map<string, R> => {
  let out = new Map<string, R>()
  for (let r of all.flat()) {
    if (!out.has(r.entity.eid)) out.set(r.entity.eid, r)
  }
  return out
}

/** The eid of the space an app's row is in. */
export let appSpace = (
  r: { app?: { space: string | { eid: string } } | null },
): string => {
  let space = r.app!.space
  return typeof space == 'string' ? space : space.eid
}

/** Each kind of directory row the admin's census reads. */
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

/** What an act needs: a least role in the space, or `self`, the person. */
export type Need = Role | 'self'

let RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 }

/** Whether `role` allows what `need` asks. */
export let allows = (role: Role | null | undefined, need: Need) =>
  need != 'self' && !!role && RANK[role] >= RANK[need]

/** Something to tell a space's people, shown alone in their Updates and
 * read later, out of any conversation. `to` is a person, or the space for
 * everyone in it; `subject` names the app and what happened; `words` say it
 * plainly to them; `via` is the conversation it came from and `from` the
 * entry there it was written from; `by` is whoever
 * did what it tells, who is not told it; `id` names the event, so telling it
 * twice tells it once. */
export type Telling = {
  to: string
  words: string
  subject?: string
  about?: string
  by?: string
  via?: string
  from?: string
  /** the words it answers, when it is a reply (@yaks/notify `reply`) */
  replies?: string
  id?: string
}

/** An event as `/operator/tell` takes it: something to tell, whether it may
 * need the person to act, and whether its words are a stranger's (`heard`).
 * Events that need them and name the same `gather` share a turn. */
export type Happened =
  & Pick<Telling, 'to' | 'words' | 'subject' | 'about' | 'by' | 'id'>
  & { needs?: true; heard?: true; gather?: string }

/** How money arrives outside the payment provider. */
export let METHODS = ['check', 'transfer', 'cash'] as const

export type Method = typeof METHODS[number]

/** One payment received, as its `plan_payment` row holds it. */
export type Payment = {
  cents: number
  currency: string
  /** when it was received */
  at: string
  method: Method
  /** a check number or the like */
  reference: string | null
  /** the plan period it pays */
  from: string
  until: string
  /** who recorded it */
  by: string | null
}

/** Dollars of each kind of call a budget pays for. */
export type Kinds = { models: number; realtime: number; texts: number }

/** A month's open holds, and the estimates of its calls nothing measured. */
export type Unmeasured = { held: Kinds; estimated: Kinds }

/** The directory as visits read and write it, lent by the host: a query in
 * the graph's grammar, and a write vouched as the platform's own. */
export type Ledger = {
  query: (line: string, opts?: { live?: boolean }) => Promise<Bundle[]>
  apply: (bundles: Bundle[]) => Promise<unknown>
}

/** An app as its offer reads: who it is open to, what it publishes, and its
 * sample. */
export type Offered = {
  access: string
  published?: { name: string; version: number } | null
  demo?: Sample | null
}

/** Whether an app keeps a sample: a private app on offer. An open or public
 * app is one store everyone already shares. */
export let sampling = (app: Pick<Offered, 'access' | 'published'>) =>
  app.access == 'private' && !!app.published

/** An invite link, with the person who joined through it, once used. */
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

/** The source and reward recorded for a referred sign-up. */
export type RecordedReferral = {
  eid: string
  inviter: string | null
  badge: { app: string; space: string } | null
  invitee: string
  at: string
  rewarded: {
    at: string
    space: string
    until: string
    subscription: string | null
  } | null
}

/** One person holding or offered a place in a space or one of its apps:
 * a seat in the space, a grant on an app, or an invitation to either, and
 * for an invitation when its latest letter went. */
export type Holder = {
  picture?: string
  place: string
  held: 'seat' | 'grant' | 'invite' | 'link'
  on: string
  person: string
  name: string
  email: string | null
  role: string
  sent: string | null
  /** the number of somebody with no address */
  phone?: string
  /** an invite link's address; `person` is then the link itself */
  link?: string
}

/** The People page's row for one place held in `space`: everything a person
 * holds on its apps is one row. */
export let memberId = (
  p: Pick<Holder, 'on' | 'person' | 'held'>,
  space: string,
): string => `member-${p.on == space ? space : 'apps'}-${p.held}-${p.person}`

/** A release an agent put out: of which app and its version, when, by whom
 * (`by`, the actor's eid) and what they are called, and whether that was the
 * space's Operator. */
export type Release = {
  app: string
  version?: number
  at: string
  by: string
  name: string
  operator?: boolean
}

/** What a space already uses, as its rows say. */
export type Uses = {
  /** a hostname of its own on one of its apps */
  domain: boolean
  /** a member beside its owner */
  people: boolean
  /** a seller account, taking payments */
  selling: boolean
  /** an app with a phone number of its own */
  texts: boolean
  /** the person reaches its Operator by text */
  phoned: boolean
}

/** When something was written, and the actor who wrote it, where known. */
export type Stamp = { at: string; by: string | null }

/** Where something shared came from when someone outside the platform wrote
 * it, as `upstream{…}` holds it. */
export type Upstream = {
  source: string
  author?: string
  commit?: string
  licence?: string
  notice?: string
}

export type BrowserSession = {
  eid: string
  person: string
  via: string
  until: string
  agent: string
  /** Where its network placed it, when it said. */
  place?: string
  /** When it signed in. */
  at?: string
}

/** Which of a space's apps a page reads beside its own: every one, those out
 * of the trash (`live`), or none but the app at the address and the front
 * page. */
export type Roster = boolean | 'live'
