import type { PhoneLine as NumberLine } from '@yaks/phone'
import type { AppDraft } from './draft-row.ts'
import type { GitLoan } from '@yaks/git/app-source'
import type { Id } from './listing.ts'
// The directory operations a host lends to platform tools and routes.
import type { Bundle } from '@yaks/graph'
import type { Trash, TrashPage } from '@yaks/graph/trash'
import type { Asked, Built } from '@yaks/query'
import type { Row as WhereaboutsRow } from '@yaks/notify/whereabouts'
import type { Alerting } from '@yaks/notify/alerts'
import type { Gone, Target } from '@yaks/push'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import type { HostStage, Rec, Row } from './platform-row.ts'
import type { Seat } from './directory-decisions.ts'
import type { MeteredSpace } from './directory-space.ts'
import type {
  App,
  BrowserSession,
  CensusFields,
  CensusKind,
  MailDomain,
  Panes,
  Payment,
  Reach,
  Restored,
  Role,
  Roster,
  Space,
  Texting,
  Trashed,
  Unmeasured,
  Upstream,
  Written,
} from './directory-types.ts'
import type { Allowance } from './plans.ts'
import type { Gallery, Offer, Release, Stamp, Uses } from './directory-types.ts'
import type { Walk } from './platform-helpers.ts'
import type {
  InviteLink,
  RecordedReferral as Referral,
} from './directory-types.ts'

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

/** A skill a space published (@yaks/gallery/shared-skill): the text on offer, at the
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

/** A number the platform holds for a space, bought through the phone `via`
 * at its price in dollars (numbers.ts), and the toll-free verification
 * filed for it, by the provider's id. Where it is used is whichever space or
 * app row carries it as `phone{number}`. */
/** A number a space holds, and the trash it may be in. */
export type PhoneLine = NumberLine & { trashed: Trashed | null }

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

/** What the spaces that installed something shared made of it, read and
 * never stored (T-160642, T-160643): how many installed it, and how they
 * rate it. */
export type Uptake = { installs: number; rated: Rated | null }

/** The mean of each counting space's latest stars, and how many spaces. */
export type Rated = { stars: number; count: number }

/** What the gallery lists: each listed app's offer beside its copies' (a
 * private one opens as its copy in the demo space), and its uptake. */
export type Listings = { offers: OnOffer[]; uptakes: Map<string, Uptake> }

/** A draft's stored preview link, the directory's `preview_link` row: the
 * code its address carries, what it shows and who issued it. */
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

/** An app as the hourly meter reads it (`meteredApps`). */
export type MeteredApp = Pick<
  App,
  'eid' | 'space' | 'slug' | 'store' | 'files' | 'blobs' | 'meter' | 'trashed'
>

export type ReadRow = Row & { policy: { revision: number } }

/** A published app with the space it stands in. */
export type OnOffer = { space: Space; app: App }

/** Whom a funnel step is for, and the campaign it counts under
 * (`stepper`). */
export type Stepper = { who: string | null; campaign: string; test: boolean }

/** What to call a person, where their letters go, the number they gave, and
 * whether they are a bot (./bots `testIs`), whom people never
 * see (`seenIn`). */
export type Known = {
  picture?: string
  name: string
  email: string
  phone: string | null
  bot: boolean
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

/** What a release's tests found, as its deploy row keeps it. */
export type Tested = {
  passed: number
  failed: number
  ms: number
  statements: number
  rows: number
  skipped?: boolean
}

export type Deploy = {
  eid: string
  version: number
  commit: string | null
  appCommit: string | null
  tree: string | null
  at: string
  files: Record<string, string>
  worker: string
  script: string
  source: string | null
  reload: import('./versions.ts').Reload | null
  message: string | null
  screenshot: string | null
  lenses: Record<string, number> | undefined
  speaks: Record<string, number> | undefined
  by: string | null
  reviewed: boolean
}

export type PublicFile = {
  eid: string
  app: string
  path: string
  sha: string
  mime: string
  size: number
}

export type Page = {
  space: Space | null
  app: App | null
  home: App | null
  roster: App[] | null
  role?: Role | null
  administrative?: boolean
  grants?: Map<string, string[]>
}
export type PageRead = { files?: boolean; caller?: 'member' }
export type RoutePage = Page & {
  browsers?: string[]
  title?: string | null
  skin?: string
  sidecar?: SidecarFold
  releaseViews?: NonNullable<Row['release_view']>[]
}

/** A directory client; its storage and transport are supplied by the host. */
export type Directory = {
  readonly stale: boolean
  reread: () => void
  git: GitLoan | undefined
  apply: (mutation: {
    entities: Bundle[]
  }, headers?: Record<string, string>) => Promise<Bundle[]>
  trash: (eids?: string[], page?: TrashPage) => Promise<Trash[]>
  restoreTrash: (
    id: string,
    eids: string[],
    headers?: Record<string, string>,
  ) => Promise<Restored>
  purgeTrash: (id: string, eids: string[]) => Promise<void>
  purgeTrashEntities: (eids: string[]) => Promise<void>
  read: <Q extends string>(asked: Q & Asked<Q>) => Promise<Bundle[]>
  count: (asked: Built) => Promise<number>
  whereabouts: (people: string[]) => Promise<WhereaboutsRow[]>
  credential: (eid: string, person: string) => Promise<{
    owner: Row | null
    present: boolean
    row: Row | null
  }>
  browserSession: (eid: string, person: string) => Promise<{
    ended: boolean
    present: boolean
    cancelled: boolean
    session: {
      until: string
      agent: string
      eid: string
      person: string
      via: string
    } | null
  }>
  ownConnections: (person: string) => Promise<Bundle[]>
  browserSessions: (person: string) => Promise<BrowserSession[]>
  hasPerson: (eid: string) => Promise<boolean>
  stamp: (mutation: {
    entities: Bundle[]
  }, headers?: Record<string, string>) => Promise<Bundle[]>
  space: (slug: string) => Promise<Space | null>
  platform: () => Promise<Space | null>
  freeBudget: () => Promise<number | null>
  withBudget: (space: Space) => Promise<Space>
  seat: (
    at: string | {
      slug: string
    },
    person: string,
    over?: boolean,
    { caller }?: {
      caller?: boolean
    },
  ) => Promise<{
    space: Space | null
    app: App | null
    home: App | null
    roster: App[] | null
    role?: Role | null | undefined
    administrative?: boolean | undefined
    grants?: Map<string, string[]> | undefined
    title?: string | null | undefined
    email?: string | null | undefined
    own?: boolean | undefined
  }>
  holding: (
    app: string,
    person: string,
    over?: boolean,
    every?: boolean,
  ) => Promise<
    {
      holding: Space[]
      page: Page | null
    } | null
  >
  listing: (person: string) => Promise<Listing>
  listingIn: (seats: Seat[], viewer: string) => Promise<Listing>
  formerly: (slug: string) => Promise<Space | null>
  answering: (slug: string) => Promise<Space | null>
  answeringApp: (space: Space, slug: string) => Promise<App | null>
  claimed: (slug: string, by?: string) => Promise<Bundle[]>
  mint: (
    person: string,
    slug: string,
    title: string,
    headers: Record<string, string>,
    as?: {
      own?: boolean
      operator?: string
    },
  ) => Promise<string>
  minting: (person: string, slug: string, title: string, as?: {
    own?: boolean
    operator?: string
  }) => Promise<{
    eid: string
    entities: Bundle[]
  }>
  rename: (space: Space, change: {
    slug?: string | null
    title?: string | null
    forget?: string | null
  }, headers: Record<string, string>) => Promise<Space>
  welcome: (space: Space, share: {
    percent?: number | null
    calls?: number | null
  }, headers: Record<string, string>) => Promise<Space>
  storesMore: (
    space: Space,
    gb: number,
    headers: Record<string, string>,
  ) => Promise<Space>
  badge: (
    space: Space,
    logo: {
      sha: string
      type: string
    } | null,
    headers: Record<string, string>,
  ) => Promise<Space>
  byline: (
    space: Space,
    on: boolean,
    headers: Record<string, string>,
  ) => Promise<Space>
  showSpaceName: (
    space: Space,
    on: boolean,
    headers: Record<string, string>,
  ) => Promise<Space>
  hideBadge: (
    space: Space,
    hidden: boolean,
    headers: Record<string, string>,
  ) => Promise<Space>
  /** turns face recognition on as `by`, the owner who accepted its terms, or
   * off with null */
  recognize: (
    space: Space,
    by: string | null,
    headers: Record<string, string>,
  ) => Promise<Space>
  app: (space: Space, slug: string) => Promise<App | null>
  appId: (name: string, space?: Space) => Promise<App | null>
  findApp: (
    space: Space,
    name: string,
    retained?: boolean,
  ) => Promise<App | null>
  binned: (space: Space, name: string) => Promise<App | null>
  claimApp: (
    space: Space,
    slug: string,
    by?: string,
    apps?: App[],
  ) => Promise<Bundle[]>
  routing: (space: Space, slug?: string | null) => Promise<{
    app: App | null
    home: App | null
  }>
  former: (space: Space, slug: string) => Promise<App | null>
  departedApps: (space: Space) => Promise<App[]>
  given: (app: Pick<App, 'eid'>) => Promise<string | null>
  transferredApp: (space: Space, slug: string) => Promise<
    {
      space: Space
      app: App
    } | null
  >
  apps: (
    space: Pick<Space, 'eid'> | Pick<Space, 'eid'>[] | {
      path: Built
    },
  ) => Promise<App[]>
  live: (
    space: Pick<Space, 'eid'> | Pick<Space, 'eid'>[] | {
      path: Built
    },
  ) => Promise<App[]>
  appCount: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
  ) => Promise<number>
  payer: (customer: string) => Promise<Space | null>
  seller: (via: string, account: string) => Promise<Space | null>
  at: (eid: string) => Promise<Space | null>
  recognition: (eid: string) => Promise<Space['faceRecognition']>
  stored: (name: string) => Promise<
    {
      sample: boolean
      space: Space
      app: App
    } | null
  >
  sampleRuns: (apps: string[]) => Promise<
    Map<
      string,
      {
        handler: string
        target: Id
      } & import('@yaks/fp/progress').Run
    >
  >
  appAt: (eid: string) => Promise<
    {
      space: Space
      app: App
    } | null
  >
  target: (space: string, person: string, app?: string | null) => Promise<{
    space: Space | null
    app: App | null
    role: Role | null
    grants: string[] | undefined
  }>
  hostname: (host: string) => Promise<Host | null>
  domain: (name: string) => Promise<
    {
      host: Host
      target: {
        space: {
          eid: string
          slug: string
        }
        app: {
          eid: string
          slug: string
        } | null
      } | null
    } | null
  >
  serves: (host: string) => Promise<
    {
      host: Host
      space: Space
      app: App | null
    } | null
  >
  domainTransfersTo: (walk: Walk) => Promise<ReadRow[]>
  domainTransferAt: (eid: string) => Promise<ReadRow>
  renewalPaid: (eid: string) => Promise<boolean>
  renewalRefused: (eid: string) => Promise<boolean>
  domainName: (eid: string) => Promise<string | undefined>
  unmeasured: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
    month: string,
  ) => Promise<Map<string, Unmeasured>>
  domainOrders: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
  ) => Promise<{
    eid: string
    at: string | undefined
    order: import('@yaks/domains').Placed
    renewal: import('@yaks/domains').Renewal | undefined
    courtesy: {
      expires: string
      space: string
    } | undefined
    failing: import('@yaks/domains').Stuck | undefined
    registered: {
      at: string
      expires?: string
    } | undefined
    refused: string | undefined
    refunded: boolean
  }[]>
  zones: (
    space: Pick<Space, 'eid'>,
  ) => Promise<{ name: string; theirs: boolean }[]>
  zoned: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
  ) => Promise<string[]>
  hosts: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
  ) => Promise<Host[]>
  sendingMail: (space: string, app?: string) => Promise<{
    slug: string | undefined
    domains: string[]
  }>
  offered: (name: string) => Promise<
    {
      space: Space
      app: App
    } | null
  >
  skillOffered: (
    at: {
      name: string
    } | {
      eid: string
    },
  ) => Promise<
    {
      space: Space
      skill: SkillOffer
    } | null
  >
  skillOffers: (scope?: 'published' | 'listed') => Promise<{
    space: Space
    skill: SkillOffer
  }[]>
  uptake: (of: string, maker: string) => Promise<Uptake>
  uptakes: (made: {
    of: string
    maker: string
  }[]) => Promise<Map<string, Uptake>>
  installers: (made: {
    of: string
    maker: string
  }[]) => Promise<Map<string, Set<string>>>
  counting: (eids: string[]) => Promise<Set<string>>
  integrationUptakes: (all: {
    name: string
    owner?: string | null
  }[]) => Promise<Map<string, Uptake>>
  integrationInstallers: (all: {
    name: string
    owner?: string | null
  }[]) => Promise<Map<string, Set<string>>>
  uptaken: <K extends string>(
    installed: Map<string, Set<string>>,
    eid: (key: K) => string,
    keys: K[],
  ) => Promise<Map<K, Uptake>>
  rated: (installed: Map<string, Set<string>>) => Promise<Map<string, Rated>>
  rate: (
    of: string,
    space: string,
    stars: number,
    why: string | undefined,
    headers?: Record<string, string>,
  ) => Promise<Bundle[]>
  install: (
    of: string,
    space: string,
    headers?: Record<string, string>,
  ) => Promise<Bundle[]>
  offers: () => Promise<OnOffer[]>
  galleryListings: () => Promise<Listings>
  offer: (eid: string) => Promise<OnOffer | null>
  switches: (
    app: Pick<App, 'eid'>,
  ) => Promise<
    (Omit<ReadRow, 'switched'> & {
      switched:
        | (Omit<NonNullable<Row['switched']>, 'by' | 'via'> & {
          by: string | null
          via: string | null
        })
        | undefined
    })[]
  >
  pins: (app: Pick<App, 'eid'>) => Promise<{
    sources: string[]
    shas: Set<string>
    deploys: number
    drafts: {
      eid: string
      base: number | null
      commit: string | null
      message: string | null
      by: string | null
      via: string | null
      at: string | null
      previewed: string | null
      branch: number | null
    }[]
  }>
  written: (app: App, draft?: string) => Promise<Written[]>
  fileAuthors: (app: App, shas: string[]) => Promise<Written[]>
  draftHead: (app: App, draft: string) => Promise<string | null>
  marks: (app: Pick<App, 'eid'>) => Promise<Written[]>
  drafts: (app: Pick<App, 'eid'>) => Promise<AppDraft[]>
  draftsOf: (apps: Pick<App, 'eid'>[]) => Promise<
    Map<string, {
      eid: string
      base: number | null
      commit: string | null
      message: string | null
      by: string | null
      via: string | null
      at: string | null
      previewed: string | null
      branch: number | null
    }[]>
  >
  openDraftsOf: (apps: App[]) => Promise<Map<string, string[]>>
  draftRows: (app: App, draft: string) => Promise<
    {
      eid: string
      draft: string
      branch: number
      version: number | null
      rows: number | null
      by: string | null
      at: string | null
    } | null
  >
  newestWrite: (app: App) => Promise<string>
  previewLink: (code: string) => Promise<PreviewLink | null>
  previewLinkAt: (eid: string) => Promise<PreviewLink | null>
  previewLinks: (
    shows: string | {
      app: string
      version?: number
    },
  ) => Promise<PreviewLink[]>
  draftAt: (eid: string) => Promise<
    {
      app: string
      draft: {
        eid: string
        base: number | null
        commit: string | null
        message: string | null
        by: string | null
        via: string | null
        at: string | null
        previewed: string | null
        branch: number | null
      }
    } | null
  >
  publicFile: (app: App, path: string) => Promise<
    {
      eid: string
      app: string
      path: string
      sha: string
      mime: string
      size: number
    } | null
  >
  publicFiles: (app: App) => Promise<{
    eid: string
    app: string
    path: string
    sha: string
    mime: string
    size: number
  }[]>
  deploys: (app: Pick<App, 'eid'>, through?: number) => Promise<{
    eid: string
    version: number
    commit: string | null
    appCommit: string | null
    tree: string | null
    at: string
    files: Record<string, string>
    worker: string
    script: string
    source: string | null
    reload: import('./versions.ts').Reload | null
    message: string | null
    screenshot: string | null
    lenses: Record<string, number> | undefined
    speaks: Record<string, number> | undefined
    by: string | null
    reviewed: boolean
  }[]>
  deployIndex: (app: Pick<App, 'eid'>) => Promise<{
    eid: string
    version: number
    source: string | null
    commit: string | null
  }[]>
  deploysAt: (of: {
    eid: string
    commit: string | null
  }[]) => Promise<
    Map<string, {
      eid: string
      version: number
      commit: string | null
      appCommit: string | null
      tree: string | null
      at: string
      files: Record<string, string>
      worker: string
      script: string
      source: string | null
      reload: import('./versions.ts').Reload | null
      message: string | null
      screenshot: string | null
      lenses: Record<string, number> | undefined
      speaks: Record<string, number> | undefined
      by: string | null
      reviewed: boolean
    }>
  >
  deployNotes: (app: Pick<App, 'eid'>) => Promise<{
    eid: string
    version: number
    commit: string | null
    appCommit: string | null
    tree: string | null
    at: string
    files: Record<string, string>
    worker: string
    script: string
    source: string | null
    reload: import('./versions.ts').Reload | null
    message: string | null
    screenshot: string | null
    lenses: Record<string, number> | undefined
    speaks: Record<string, number> | undefined
    by: string | null
    reviewed: boolean
  }[]>
  deployHead: (
    app: Pick<App, 'eid' | 'version'>,
    withDraft?: boolean,
  ) => Promise<{
    newest: number
    live: string | null
    commit: string | null
    tree: string | null
    draft: string | null | undefined
    files: Record<string, string> | undefined
    speaks: Record<string, number> | undefined
  }>
  picked: (app: Pick<App, 'eid'>) => Promise<string | null>
  draftRelease: (app: App, draft: string) => Promise<number | null>
  provenance: (space: Walk) => Promise<{
    of: Map<string, {
      made: Stamp | null
      deployed: Stamp | null
    }>
    writers: Map<string, string>
  }>
  agentWork: (
    walk: Walk,
    operator: Space['operator'],
    count?: number,
  ) => Promise<Release[]>
  suggesting: (
    walk: Walk,
    apps: Pick<App, 'eid' | 'phone'>[],
    person: string,
  ) => Promise<{
    uses: Omit<Uses, 'selling'>
    dismissed: string[]
  }>
  dismiss: (person: string, space: string, name: string) => Promise<void>
  writers: (eids: string[]) => Promise<Map<string, string>>
  authors: (eids: string[]) => Promise<Map<string, string>>
  deployReceipt: (app: Pick<App, 'eid'>, release: string) => Promise<
    {
      version: number
      draft: string | undefined
      /** what its tests found, once they were recorded */
      tested: Tested | undefined
    } | undefined
  >
  deployAt: (app: App, version: number) => Promise<Deploy | null>
  released: (app: App, source: string) => Promise<boolean>
  restores: (of: App | Space, operator?: boolean) => Promise<{
    eid: string
    at: string
    to: string
    by: string
    from: string
  }[]>
  all: () => Promise<Space[]>
  meteredSpaces: () => Promise<MeteredSpace[]>
  meteredSpace: (eid: string) => Promise<MeteredSpace | null>
  allApps: (spaces: Pick<Space, 'eid'>[]) => Promise<App[]>
  meteredApps: (spaces: Pick<Space, 'eid'>[]) => Promise<MeteredApp[]>
  census: (fields: CensusFields) => Promise<Record<CensusKind, Row[]>>
  trials: () => Promise<ReadRow[]>
  letters: (trial: string) => Promise<ReadRow[]>
  home: (space: Space) => Promise<App | null>
  member: (space: Pick<Space, 'eid'>, person: string) => Promise<
    {
      eid: string
      role: Role
    } | null
  >
  role: (space: Pick<Space, 'eid'>, person: string) => Promise<Role | null>
  changeMember: (
    seat: {
      eid: string
      role: Role
    },
    role: Role | null,
    headers: Record<string, string>,
  ) => Promise<void>
  appGrants: (app: App, person: string) => Promise<{
    eid: string
    access: string
    build: boolean
  }[]>
  spaceAppGrants: (
    space: Space,
    person: string,
  ) => Promise<Map<string, string[]>>
  grant: (app: App, person: string) => Promise<
    {
      eid: string
      access: 'editor' | 'owner' | 'viewer'
      build?: boolean | undefined
    } | null
  >
  appInvites: (to: string, person: string) => Promise<{
    eid: string
    role: string
  }[]>
  invite: (to: string, person: string) => Promise<
    {
      eid: string
      role: string
    } | null
  >
  invitation: (eid: string) => Promise<
    {
      eid: string
      to: string
      person: string
      role: string
      by: string | null
    } | null
  >
  inviteLink: (
    by: {
      code: string
    } | {
      eid: string
    },
  ) => Promise<InviteLink | null>
  people: (
    spaces: string[] | {
      path: Built
    },
    viewer?: string,
  ) => Promise<
    Pick<Listing, 'held' | 'persons'> & {
      reviewers: Map<string, Map<string, string>>
    }
  >
  inviteRoster: (
    person: string,
    destination: string | Promise<string>,
  ) => Promise<Map<string, Known> | null>
  personHandles: (people: string[]) => Promise<Map<string, string>>
  inviting: (person: string) => Promise<
    {
      hour?: string | null
      sent?: number | null
    } | null
  >
  referralCodes: (person: string) => Promise<{
    code?: string
    share?: string
  }>
  referrer: (code: string) => Promise<string>
  shareReferrer: (code: string) => Promise<string>
  referrals: (inviter?: string) => Promise<Referral[]>
  referral: (invitee: string) => Promise<Referral | null>
  built: (person: string) => Promise<boolean>
  members: (space: Pick<Space, 'eid'>) => Promise<string[]>
  roles: (space: Pick<Space, 'eid'>) => Promise<{
    person: string
    role: Role
  }[]>
  friendOfOwner: (space: string, person: string) => boolean | Promise<boolean>
  planPayments: (space: Pick<Space, 'eid'>) => Promise<Payment[]>
  owners: (space: Pick<Space, 'eid'>) => Promise<string[]>
  asked: (space: Pick<Space, 'eid'>) => Promise<string | undefined>
  granting: (space: Space, on: {
    subscribed: boolean
    pro: boolean
  }, now?: Date) => Promise<Bundle[]>
  personAt: (email: string) => Promise<string>
  /** the email addresses a person took off their account */
  removedAddresses: (person: string) => Promise<string[]>
  phoned: (number: string) => Promise<string>
  textSpace: (number: string) => Promise<Space | null>
  lines: (
    space: Pick<Space, 'eid'> | {
      path: Built
    },
  ) => Promise<PhoneLine[]>
  heldLine: (number: string) => Promise<
    {
      space: Space
      line: PhoneLine
    } | null
  >
  pool: () => Promise<PhoneLine[]>
  pairs: (to: string) => Promise<{
    number: string
    app: string
  }[]>
  lined: (number: string) => Promise<
    {
      space: Space
      app: App
    } | null
  >
  emailAt: (person: string) => Promise<string | null>
  phoneAt: (person: string) => Promise<string | null>
  texting: (person: string) => Promise<Texting | null>
  alerts: (person: string) => Promise<Alerting | null>
  alertsDeclined: (person: string) => Promise<string | null>
  freeSpaces: (person: string) => Promise<number>
  spaceRoom: (person: string) => Promise<{
    held: Space[]
    allowed: number
    canCreate: boolean
  }>
  roleSpaces: () => Promise<Partial<Record<Role, Allowance>>>
  panes: (person: string) => Promise<Panes>
  pushes: (person: string) => Promise<(Target & {
    since?: string
  })[]>
  pushLosses: (person: string, limit?: number) => Promise<{
    browser: string
    at: string
    status: Gone
  }[]>
  mentionServers: (person: string) => Promise<Bundle[]>
  listings: (person: string) => Promise<{
    servers: Bundle[]
    lists: Bundle[]
  }>
  grants: (person: string) => Promise<{
    listed: boolean
    held: boolean
    rows: {
      id: string
      client: string
      created: number
      redirect?: string
      name?: string
      scope?: string
      expires?: number
      until?: number
      person: string
    }[]
  }>
  presenceHidden: (person: string) => Promise<boolean>
  nameAt: (person: string) => Promise<string | null>
  newcomer: (person: string) => Promise<boolean>
  signingUp: (person: string) => Promise<boolean>
  tested: (person: string) => Promise<boolean>
  bots: (people: string[]) => Promise<Set<string>>
  stepper: (person: string) => Promise<Stepper>
  known: (person: string) => Promise<Known | null>
  persons: (persons: string[]) => Promise<Map<string, Known>>
  browserOwners: (vias: string[]) => Promise<Map<string, string>>
  spaces: (person: string, role?: Role) => Promise<Space[]>
  seats: (person: string, role?: Role) => Promise<Seat[]>
  standing: (people: string[]) => Promise<Map<string, Space[]>>
  seated: (person: string, role?: Role) => Promise<Seat[]>
  seatedIn: (person: string, spaces: string[], role?: Role) => Promise<Seat[]>
  sitting: (person: string) => Promise<Map<string, Role>>
  reachable: (person: string, withGrants?: boolean) => Promise<{
    space: Space
    app: App
    role: Role
    roles?: string[]
    guest?: true
  }[]>
  customers: (person: string) => Promise<{
    space: Space
    app: App
  }[]>
  granted: (person: string) => Promise<Granted[]>
  reaches: (operator: string | Walk) => Promise<Reach[]>
  admits: (space: string | Walk) => Promise<Reach[]>
  free: (base: string) => Promise<string>
  owned: (person: string) => Promise<Space | null>
  own: (person: string, want?: string) => Promise<Space>
  owning: (person: string, want?: string, as?: Row) => Promise<Bundle[]>
  narrowedTo: () => Promise<Space | null>
  memberless: (space?: Pick<Space, 'eid'>) => Promise<boolean>
  page: (
    slug: string,
    app?: string | null,
    person?: string | null,
    over?: boolean,
    every?: Roster,
    detail?: boolean | PageRead,
    admits?: (page: RoutePage) => boolean,
  ) => Promise<
    RoutePage & {
      remembered?: number
    }
  >
}
