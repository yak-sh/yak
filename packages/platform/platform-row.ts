// A directory row as a read hands it back, in every component yaks.app's
// kernel reads of one, and the small types those components hold.
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import type { Alerting } from '@yaks/notify/alerts'
import type { ByDay } from '@yaks/ui/chart'
import type { Gone } from '@yaks/push'
import type { Placed, Renewal, Stuck } from '@yaks/domains'
import type {
  Answer as TransferAnswer,
  Offer as TransferOffer,
} from './transfer-types.ts'
import type {
  Access,
  App,
  MailDomain,
  Payment,
  Role,
  Upstream,
} from './directory-types.ts'
import type {
  Answer as DomainTransferAnswer,
  Offer as DomainTransferOffer,
} from '@yaks/domains/transfer'
import type { Id } from './listing.ts'
import type { Join } from './directory-types.ts'
import type { MeteredRow } from './space-row.ts'
import type { Allowance } from './plans.ts'
import type { Reload } from './versions.ts'

/** How far a hostname's provisioning has come. */
export type HostStage = 'pending' | 'active' | 'error'

/** A DNS record a person adds for a hostname of theirs. */
export type Rec = {
  type: string
  name: string
  value: string
  found?: boolean
  /** What its name points at now, which this one changes. */
  now?: string
}

/** An `oauth_grant` row: what a listing shows of one grant. Times are unix
 * seconds, as the provider keeps them; `until` is when KV lets the grant go
 * on its own (a consent's code not yet exchanged). */
export type GrantRow = {
  person: string
  id: string
  client: string
  created: number
  redirect?: string
  name?: string
  scope?: string
  expires?: number
  until?: number
}

/** A directory row as a read hands it back: the components the kernel reads,
 * each optional, since a row is whichever of them it wears, a space's plan
 * and meter among them (@yaks/billing/meter `MeteredRow`). */
export type Row = MeteredRow & {
  // What a read names of the directory's computed words, which no row stores
  // (@yaks/platform/directory-derived).
  space?: { test?: boolean | null; active?: string | null }
  directory_order?: { kind: string; visible_kind?: string; at?: string | null }
  /** what the directory index keeps of a space's apps */
  holds?: { apps?: number | null }
  release_view?: import('./release-index.ts').ReleaseView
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
  code_review?: {
    version?: number | null
    verdict?: string | null
    findings?: string | null
  }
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
  trashed?: {
    at?: string | null
    by?: Id | null
    until?: string | null
    erasing?: string | null
  }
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
  domain_zone?: { name: string; connection?: unknown }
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
  tested?: import('./directory-client.ts').Tested
  restored?: {
    app: Id
    at?: string | null
    to?: string | null
    by?: Id | null
    from_bookmark?: string | null
  }
  fee?: { bps?: number | null }
  space_logo?: { sha?: string | null; type?: string | null }
  space_name_public?: Record<string, never>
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
    door: Door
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
    calls?: 'operator' | 'greeting' | null
  }
  pool_pair?: { number: string; to: string; app: Id }
  sms_consent?: { person: Id; consent: string; at: string; space?: Id }
  operator_alerts?: { channel?: Alerting | null; declined?: string | null }
  desk_skin?: { name?: string | null }
  desk_sidebar?: { collapsed?: boolean | null }
  desk_sidecar?: SidecarFold
  desk_aside?: { shut?: boolean | null; width?: number | null }
  dismissed_suggestions?: { keys?: string[] | null }
  profile_picture?: { version?: string }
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
  owner_network?: { digest: string; until: string }
  browser_session?: { person: Id; via: Id; until: string; agent: string }
  cli_grant?: {
    person: Id
    id: string
    until: string
    space?: string | null
    space_eid?: string | null
  }
  signin_removed?: { person: Id; email?: string }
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

/** Whether a person's row is a newcomer's (@yaks/directory/newcomer): the home page's box
 * signed their browser in, and they have no address and no number yet. */
export let newcomerIs = (
  r?: Pick<Row, 'newcomer' | 'email' | 'phone'>,
): boolean => !!r?.newcomer && !r.email && !r.phone

/** The way somebody first came in: the home page's box, the sign-in page, an
 * assistant's connector, an invitation's link, a letter or a text to the
 * platform, or an app's own sign-in. */
export type Door =
  | 'box'
  | 'login'
  | 'connector'
  | 'invitation'
  | 'email'
  | 'text'
  | 'app'

/** Where a person came from when they first came in, as the directory keeps
 * it (`arrived`), from the door, the arrival their browser carried, if any,
 * and the assistant, inviter or app the door names. `agent` is their browser's
 * user agent, kept when an ad's click brought them, for what the ad network
 * is told if they sign up (`joinedBy`): for a day at most (arrivals.ts
 * `forgotten`). */
export type Arrived = {
  at: string
  door: Door
  page?: string
  campaign?: string
  said?: Record<string, string>
  app?: string
  assistant?: string
  inviter?: string
  client?: string
  agent?: string
  clicked?: string
}
