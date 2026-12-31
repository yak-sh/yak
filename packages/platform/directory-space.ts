import { type Built, joined, line } from '@yaks/query'
// Read a directory space, including the rows it shares with an app.
import { calledOf } from './names.ts'
import { caught } from '@yaks/workerd/defects'
import type { Tunnel } from '@yaks/host/tunnels'
import type {
  MailDomain,
  Metered,
  Plan,
  Preview,
  Seller,
  Space,
  Trashed,
} from './directory-types.ts'
import type { Row } from './directory-row.ts'
import { slugsOf } from './directory-names.ts'
import { meteredOf } from './space-row.ts'
import { idOf } from './listing.ts'

export let previewOf = (r: Row): Preview | null =>
  r.preview?.site ? { site: r.preview.site, at: r.preview.at ?? '' } : null

export let LAST_OWNER: string =
  'Add or promote another owner on the People page first. ' +
  'If you invite someone new, wait for them to accept.'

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
export let trashedOf = (r: Row): Trashed | null =>
  r.trashed
    ? {
      at: r.trashed.at ?? '',
      by: r.trashed.by ? idOf(r.trashed.by) : '',
      ...r.trashed.until ? { until: r.trashed.until } : {},
      ...r.trashed.erasing ? { erasing: r.trashed.erasing } : {},
    }
    : null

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

export let meteredSpaceOf = (r: Row): MeteredSpace => ({
  ...meteredOf(r),
  eid: r.entity.eid,
  store: r.space!.store ?? unrooted(r.entity.eid, r.space!.slug),
  operator: calledOf(r),
  trashed: trashedOf(r),
})

export let spaceOf = (r: Row): Space => ({
  ...meteredSpaceOf(r),
  title: r.doc?.title || r.space!.slug,
  ...(r.space_name_public ? { publicName: true } : {}),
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

// Where a hostname's or a space's mail is, or null where it has none.
export let mailOf = (r: Row): MailDomain | null => {
  let m = r.mail_domain
  return m?.name
    ? {
      name: m.name,
      via: m.via,
      ...m.sends == null ? {} : { sends: m.sends },
      ...m.receives == null ? {} : { receives: m.receives },
      ...m.dmarc == null ? {} : { dmarc: m.dmarc },
    }
    : null
}

// And what every read of a space asks for, for the same reason.
export let SPACE_PARTS: string[] = [
  'doc',
  'plan',
  'domain_choice',
  'domain_credit_used',
  'overage',
  'meter',
  'notified',
  'trashed',
  'seller',
  'fee',
  'budget',
  'starter',
  'visitor_share',
  'files_extra',
  'compute_allowance',
  'limits_told',
  'former',
  'tunnel',
  'tunnel_trashed',
  'operator',
  'sender',
  'phone',
  'comped',
  'plan_trial',
  'comp',
  'space_logo',
  'preview',
  'featured',
  'byline',
  'space_name_public',
  'badge_hidden',
  'face_recognition',
  'mail_domain',
  'platform_news',
]
export let SPACE_ABOUT: Built = joined(
  SPACE_PARTS.map((part) => line`?${part}`),
  '&',
)
