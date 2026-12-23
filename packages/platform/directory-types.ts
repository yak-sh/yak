// A space and an app as the directory reads them, and what they carry: their
// plan, seller, pins, gallery listing and the rest. These are the directory's
// rows as every caller holds them, so a package that takes a space or an app
// from its host names it in these words.
import type { ChatAccess } from './space-apps.ts'
import type { Mode } from '@yaks/member'
import type { Join } from './manifest.ts'
import type { Comp } from './comp.ts'
import type { Meter, Metered } from './meter.ts'
import type { Tier } from './plans.ts'
import type { Price } from './price.ts'
import type { Sample } from './visits.ts'
import type { Drawn } from './splash.ts'
import type { OnFail } from './app-tests.ts'
import type { Tunnel } from '@yaks/tunnel/hosted'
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
 * (@yaks/platform/meter `Metered`), and everything else it is. */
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
  // What its Operator is called (operator-name.ts).
  operator: string
  // The voice its Operator speaks in on a call (speech.ts `VOICES`), or none
  // for the provider's own.
  voice?: string | null
  // How fast its Operator speaks (speech.ts `PACES`), or none for Normal.
  voice_speed?: string | null
  // The model that answers its calls (speech.ts `setupOf`), the platform's
  // choice on the base persona (operator-persona.ts), or none for the
  // quickest on here.
  voice_model?: string | null
  // The larger model its talking model hands a hard request to, on the
  // provider's side (speech.ts `BACKENDS`), the platform's choice too, or
  // none for its Operator.
  voice_backend?: string | null
  // The model that says its answers aloud where the model that answers does
  // not talk (speech.ts `SPEAKERS`), the platform's choice too, or none for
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
  // paid plan (`byline`, @yaks/platform/woven `badged`).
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
  // (newcomer.ts `previewing`); null for every space no box was given an
  // address for, which is almost all of them.
  preview?: Preview | null
  // Whether the agent has already been told where this space stands against
  // its ceilings (unseen.ts `ceiling`). The mark is `notified`, the same one
  // an error wears once it has been served; the sweep clears it when the
  // standing changes, so a new line is one the agent has not heard.
  told: boolean
  // What yaks.app changed that bears on its apps, waiting for the next write
  // a connected agent makes here (@yaks/platform/platform-news, unseen.ts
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
  // Where its uploads are kept (blob-key.ts `blobPrefix`): written once at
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
  // tools ask only the apps that do (operator-signup.ts).
  forms?: boolean
  // The app's own number, its row's `phone{number}`: what its texts leave
  // from and arrive at (app-texts.ts). An admin writes it once the number is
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
  // its uploads is served (files.ts `servableOf`). Absent until one is.
  withdrawn?: string | null
  // The offer it stands as right now, null unless it is published, and where
  // it was installed from, null unless it was.
  published: Offer | null
  installed: Pin | null
  // Where this offer stands with the gallery (gallery.ts, T-34476): null for
  // every app that never asked, which is almost all of them.
  gallery: Gallery | null
  // Whether the platform features it (`featured`, T-160642).
  featured?: boolean
  // The app's uploaded image chosen by its owner for listings.
  screenshot: string | null
  generatedIcon?: string
  // The splash images drawn for it, by their set's key (@yaks/platform/splash).
  splash?: Drawn
  // The site somebody else may own that this app was rebuilt from
  // (newcomer.ts `previewing`): until its domain is verified here the app is
  // that site's private preview. Null for every other app.
  preview?: Preview | null
  // When this app's store was seeded and by which release (seed.ts), null
  // until it has been. A release reads it to know the seed has already run.
  seeded: Sowed | null
  // The sample a stranger at a private published app reads
  // (@yaks/platform/visits, D-134327): a store of its own holding the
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
  // The paths it has published files at (`publishing`, public-files.ts): a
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
// (null for free, @yaks/platform/price).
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

// Where a published app stands with the gallery (gallery.ts, T-34476): when
// its owner asked to be shown on yaks.app, and when we said yes. Asked and not
// yet listed is the waiting state. A decline clears both and keeps its review.
export type Gallery = {
  askedAt: string
  askedVersion?: number
  listedAt: string
  reviewedAt?: string
  /** the published version an agent's code review read (`code_review`) */
  version?: number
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
export type Trashed = { at: string; by: string }

/** Where a hostname's mail is, and the provider's name that carries it. */
export type MailDomain = { name: string; via: string }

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

/** Host capabilities an app's Git history needs. */
export type GitStorage = {
  BLOBS?: import('@yaks/blob').Bucket
  STORE?: import('@yaks/durable-object/door').Namespace
  META?: import('./meta.ts').Meta
  APEX?: string
}
