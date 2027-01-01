// A person's own domain on yaks.app (T-33038). The `hostname` component says
// which place a domain serves (a space, or one app of it, T-34596) and
// the gateway routes by it; this file wires the custom hostname at Cloudflare
// (@yaks/cloudflare/hostnames, which also reads how far provisioning has come)
// and the domains a space buys (@yaks/domains) to the directory.
//
// The token is the platform's own (CF_HOSTNAMES_TOKEN, `wrangler secret put`):
// Zone → SSL and Certificates → Edit on the yaks.app zone, and nothing else.
// Unset, every door here refuses saying so: a domain half-attached would
// leave a billable hostname at Cloudflare with nothing pointing at it.
import type { HostStage, Rec } from '@yaks/platform/directory-row'
import { line } from '@yaks/query'
import {
  certificateRecords,
  certified,
  type Custom,
  type Hostnames,
  hostnames,
  prepared,
  stageOf,
  type Step,
  steps,
  stuck,
  type Zone,
} from '@yaks/cloudflare/hostnames'
import type { DomainsHost, Resolving } from './domains-host.ts'
import { linksOf } from './domain-links.ts'
import {
  apex,
  attaching,
  bareOf,
  established,
  others,
  ready,
} from '@yaks/domains/attach'
import { type Glanced, nextStep } from '@yaks/domains/zone'
import { apex as hostApex, type Host } from '@yaks/platform/host'
import type {
  Directory,
  Host as Hostname,
} from '@yaks/platform/directory-client'
import { walkTo } from '@yaks/platform/platform-helpers'
import type { App, Space } from '@yaks/platform/directory-types'
import { unveiled } from './preview-lift.ts'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { current, registry, renewalQuote } from '@yaks/cloudflare/registrar'
import {
  covered,
  dollars,
  find,
  type Offer,
  type Registry,
  remaining,
  suggest,
  unavailable,
} from '@yaks/domains'
import type { Domain, DomainApp, DomainOffer } from '@yaks/domains/pages'
import { CURRENCY } from '@yaks/platform/plans'
import { domainsFull, domainsIncluded } from '@yaks/billing/standing'
import { sentence } from '@yaks/dashboard/page-parts'
import {
  domainDetails,
  listings,
  pendingRecords,
  pointed,
  renewal,
  unopened,
  unswitched,
} from '@yaks/domains/settings'
import { background, caught, observer } from '@yaks/workerd/defects'
import { platformSpace } from '@yaks/platform/names'
import { running } from './running.ts'
import { pause, within } from '@yaks/fp'
import { afresh, type Recall } from '@yaks/api/recall'
import { choiceOf } from '@yaks/domains/renewing'
import type { Crediting, Renewing } from '@yaks/domains/renewing'
import { planCredit, renewalHost } from '@yaks/platform/domain-host'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { type DnsHost, dnsHostOf } from '@yaks/domains/dns-hosts'
import {
  elsewhere,
  type MailUse,
  mailUses,
  toAdd,
  usesOf,
} from '@yaks/domains/setup'
import type { Mail } from '@yaks/domains/attach'
import {
  answered,
  doh,
  nearestZone,
  type Reply,
  type Type,
} from '@yaks/domains/doh'
import type { Pointing } from '@yaks/connections/blockers'

// What a door says where this platform lacks a setting, named as the README
// names it.
export let needsHostnames = (env: Host = {}): string =>
  'Custom domains are not available on this platform yet. Every space still ' +
  `answers at <space>.${hostApex(env)}.`

export let NEEDS_ZONE: string =
  'Custom domains are not available on this platform yet.'

// A platform missing one of its own settings is ours to fix: the tracker hears
// which variable is unset, and the person reads the plain line.
// Each variable is reported once per process: every request that asks again
// finds it unset, and the tracker needs one bug for it, not one per request.
let reported = new Set<string>()
export let unsetSetting = (
  variable: string,
  plain: string | RefusalText,
): CallError => {
  if (!reported.has(variable)) {
    reported.add(variable)
    caught(new Error(`${variable} is not set on this platform`), {
      request: 'domain setup',
    })
  }
  return new CallError('unavailable', plain)
}

// The DNS a person adds: the hostname aimed at the fallback origin (@yaks/platform/routes
// origin), and this attachment's ownership TXT challenge at its separate name,
// each `found` once it has arrived (`refresh`).
export let records = (
  host: string,
  env: Host = {},
  verification?: Partial<Rec> | null,
): Rec[] => [
  { type: 'CNAME', name: host, value: `origin.saas.${hostApex(env)}` },
  ...txt(verification) ? [{ ...verification as Rec, type: 'TXT' }] : [],
]

let txt = (r?: Partial<Rec> | null): r is Rec =>
  r?.type?.toLowerCase() == 'txt' && !!r.name && !!r.value

// The zone custom hostnames attach to (@yaks/cloudflare/hostnames), once
// `reachable` has said the platform has one.
let zone = (env: DomainsHost): Zone => {
  reachable(env)
  return {
    zone: env.CF_ZONE!,
    token: env.CF_HOSTNAMES_TOKEN!,
    api: env.HOSTNAMES_API,
    wait: (ms) => pause(ms, env.CLOCK),
  }
}

// Whether this platform can reach Cloudflare at all. Every door asks first,
// because the alternative to refusing is a half-attached domain. A missing
// zone or token is a refusal the caller reads, not a defect: the platform is
// working as configured.
export let reachable = (
  env: Pick<DomainsHost, 'APEX' | 'CF_ZONE' | 'CF_HOSTNAMES_TOKEN'>,
): void => {
  if (!env.CF_ZONE) throw unsetSetting('CF_ZONE', NEEDS_ZONE)
  if (!env.CF_HOSTNAMES_TOKEN) {
    throw unsetSetting('CF_HOSTNAMES_TOKEN', needsHostnames(env))
  }
}

let custom: Hostnames<DomainsHost> = hostnames(zone)
let { refreshed } = custom
export let customOf: Hostnames<DomainsHost>['customOf'] = custom.customOf
export let byTxt: Hostnames<DomainsHost>['byTxt'] = custom.byTxt
export let provision: Hostnames<DomainsHost>['provision'] = custom.provision
export let release: Hostnames<DomainsHost>['release'] = custom.release

// A TXT answer consists of quoted strings; join its fragments before comparing
// the whole token. A different name, a CNAME or an unsuccessful lookup proves
// nothing. DNS is consulted only until this attachment has a durable receipt.
export let ownership = async (
  env: Resolving,
  record: Partial<Rec> | null,
): Promise<boolean> => {
  if (!txt(record)) return false
  let reply = await lookup(env, record.name, 'TXT')
  if (reply.Status != 0) return false
  let name = (s: string) => s.toLowerCase().replace(/\.$/, '')
  return (reply.Answer ?? []).some((a) => {
    if (a.type != 16 || name(a.name) != name(record.name)) return false
    let parts = a.data.match(/"(?:[^"\\]|\\.)*"/g) ?? []
    if (!parts.length || parts.join(' ') != a.data) return false
    return parts.map((s) => JSON.parse(s)).join('') == record.value
  })
}

// What DNS answers for one name and type: `doh` in @yaks/domains asks the server
// `env.DNS_API` names. `fetch` is read at the call, so a stub of it is heard.
export let lookup = (
  env: Resolving,
  name: string,
  type: Type,
): Promise<Reply> =>
  doh(globalThis.fetch, env.DNS_API, {
    observe: observer(),
    clock: env.CLOCK,
  })(name, type)

/** Where `host`'s DNS is managed: the zone holding it and that zone's
 * nameservers, found by asking for the NS records of the name and of each
 * name above it at once and keeping the nearest that answers. Undefined
 * when DNS names none; rejects when DNS did not say. */
export let zoneOf = async (
  env: Resolving,
  host: string,
): Promise<ReturnType<typeof nearestZone>> => {
  let labels = host.split('.')
  let names = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
  let replies = await Promise.all(names.map((n) => lookup(env, n, 'NS')))
  return nearestZone(names, replies)
}

// Whether a record a person adds has arrived: the ownership TXT once that
// stands, the CNAME once the name resolves here.
let hasArrived = (how: Step[], r: Rec) =>
  how.find((s) => s.step == (r.type == 'TXT' ? 'ownership' : 'dns'))
    ?.state == 'done'

// What `host` points at now when that is somewhere else
// (@yaks/domains/setup `elsewhere`).
let awayAt = async (env: DomainsHost, host: string) => {
  let origin = `origin.saas.${hostApex(env)}`
  let asked = async (name: string, type: Type) =>
    answered(await lookup(env, name, type), name, type).Answer ?? []
  // The origin is our own name, so DNS failing at it is ours to fix.
  let ours = () =>
    asked(origin, 'A').catch((cause) => {
      throw new Error(`our origin ${origin} did not resolve`, { cause })
    })
  let answers = (await Promise.all([asked(host, 'CNAME'), asked(host, 'A')]))
    .flat()
  return elsewhere(host, origin, answers) &&
    elsewhere(host, origin, answers, await ours())
}

/** How `host`'s certificate is validated when it is first asked for: by TXT
 * while the name shows a site elsewhere, else over HTTP, as `refresh` would
 * have it. */
export let methodFor = async (
  env: DomainsHost,
  host: string,
): Promise<'txt' | 'http'> =>
  await awayAt(env, host)
      .catch((e) => report(e, 'look up where a domain points', host))
    ? 'txt' as const
    : 'http' as const

/** The type of record the DNS provider of the bare name `name` takes at it
 * (@yaks/domains/dns-hosts `bare`), or undefined where it takes none, is not
 * known, or DNS cannot say who it is. One sent on to its own www (`to`) takes
 * the address of the host that sends it (`A`), which every provider has.
 * Cloudflare's own DNS keeps its record: it is the one provider whose flattened
 * names Cloudflare serves. */
export let bareType = async (
  env: DomainsHost,
  name: string,
  to?: string | null,
): Promise<DnsHost['bare'] | undefined> => {
  let where = await zoneOf(env, name)
    .catch((e) => report(e, 'look up nameservers', name))
  if (!where) return undefined
  let host = dnsHostOf(where.ns)
  return to == `www.${name}` && redirectsOf(env).length &&
      host?.name != 'cloudflare'
    ? 'A'
    : host?.bare
}

/** How a hostname stands: its stage, the records to set now, whether its site
 * record is `held` back while the name shows a site elsewhere, and whether it
 * would serve (`ready`) once the name points here. */
export type Look = {
  stage: HostStage
  records: Rec[]
  /** The ownership challenge the hostname is held to after this look. */
  verification?: Partial<Rec> | null
  held?: boolean
  /** Whether another record is still being prepared. */
  coming?: boolean
  ready?: boolean
  /** The attachment was gone by the time this look was kept. */
  gone?: boolean
}

/** How `row` stands (`refresh`). Used by the pages, visitors and sweeps. */
export let look = async (env: DomainsHost, row: Hostname): Promise<Look> =>
  await refresh(env, row, await customOf(env, row.name))

// How `row` stands (`look`), or null when that could
// not be read, which the tracker hears.
let standing = async (
  env: DomainsHost,
  row: Hostname,
  recall: Recall = afresh,
): Promise<Look | null> => {
  // What a look is about: the row's stage and the challenge it is held to.
  let about = (stage: string | null, held?: Partial<Rec> | null) =>
    `${stage} ${held?.value}`
  let is = about(row.stage, row.verification)
  let [was, now] = await recall(`look:${row.eid}`, async () =>
    [
      is,
      await look(env, row)
        .catch((e) => report(e, 'read domain provisioning', row.name)),
    ] as const)
  if (is == was || now && is == about(now.stage, now.verification)) return now
  // The sweep, a visitor or an agent has moved the row since that look, which
  // says nothing of it now: it is drawn from what the row says.
  return row.stage == 'active' ? { stage: row.stage, records: [] } : null
}

// The records a person adds for `row`: as it stands, or as the row keeps them
// when that could not be read, less the one that would move the name.
let sought = (
  env: DomainsHost,
  row: Hostname,
  now: Pick<Look, 'records' | 'coming'> | null,
) =>
  now?.coming || now?.records.length
    ? now.records
    : records(row.name, env, row.verification).filter((r) => r.type == 'TXT')

// The domain a hostname is of: the bare name for its `www`, else itself.
let domainOf = (name: string) => bareOf(name) ?? name

/** How each of `space`'s domains stands live for its setup step
 * (@yaks/connections/blockers `Pointing`), from its attachments `eids`, those not
 * live yet: a domain's bare name and its `www` that open one place are one
 * step, and two that open two places a step each. It goes by the bare name's
 * eid and name while either waits, so the bare name turning live first swaps
 * it for no other step. One connected by its nameservers (`zoned`,
 * ./domain-zone.ts `zonedOf`) is one step, says the one thing left to do and is
 * asked nothing of Cloudflare's hostnames until its DNS is ours. Any other is
 * advanced by the look, as domain_status does, so its step turns done the
 * moment it serves. One in the trash, gone or serving nothing is left out. */
export let pointings = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
  eids: string[],
  zoned: Map<string, Glanced> = new Map(),
  recall: Recall = afresh,
): Promise<Map<string, Pointing>> => {
  let rows = (await dir.hosts(space)).filter((h) => !h.trashed && h.serves)
  let waiting = rows.filter((h) => eids.includes(h.eid))
  let groups = Map.groupBy(waiting, (h) => {
    let domain = domainOf(h.name)
    return zoned.has(domain) ? domain : `${domain} ${h.serves}`
  })
  return new Map(
    (await Promise.all([...groups.values()].map(async (of) => {
      let domain = domainOf(of[0].name)
      let first = of.find((h) => h.name == domain) ?? of[0]
      let glance = zoned.get(domain)
      let serving = of.find((h) => !h.to) ?? first
      // The bare name, live or waiting, where it opens the same place.
      let named = rows.find((h) =>
        h.name == domain && h.serves == serving.serves
      ) ?? first
      // A connected domain is named whole, whichever of its names still waits.
      let name = glance ? domain : named.name
      let base = {
        name,
        ...serving.serves == space.eid ? {} : { app: serving.serves! },
      }
      let stood = await Promise.all(
        of.map(async (h) =>
          glance && !h.verified ? null : await standing(env, h, recall)
        ),
      )
      let shut = of.filter((_, i) => stood[i]?.stage != 'active')
        .map((h) => h.name)
      let live = !shut.length
      // Where the step's own name already opens, what is left is named.
      let waits = glance || shut.includes(name) ? undefined : shut[0]
      // While a bare name is not serving, the step says what to ask the
      // Operator; its Domains row counts the records left to add.
      let own = of.find((h) => h.name == domain && apex(h.name))
      let said = live
        ? 'Live.'
        : waits
        ? unopened(waits)
        : own && shut.includes(domain)
        ? (platformSpace(space) ? unswitched : pendingRecords)(own.to)
        : 'Not live yet.'
      let pointing: Pointing = glance
        ? {
          ...base,
          live,
          connected: true,
          said: live ? 'Live.' : glance.said,
          ...live ? {} : { directions: nextStep(glance, domain) },
        }
        : { ...base, live, said }
      return [named.eid, pointing] as const
    }))).filter((p) => !!p),
  )
}

// The ownership TXT challenge a hostname is held to: the one Cloudflare answers
// with, so a hostname set up again is held to its new one, and the row's own
// where an answer omits it, as Cloudflare's do once a hostname is active.
let challenge = (row: Hostname, custom: Custom | null) => {
  let given = custom?.ownership_verification
  return txt(given) && given.value != row.verification?.value
    ? given
    : row.verification
}

// Whether the hostname's ownership already stands: verified, or active from
// before ownership was asked of anyone.
let vouchedFor = (row: Hostname) =>
  !!row.verified || (row.stage == 'active' && row.verification == null)

/** The addresses of the host that sends a bare name on (@yaks/redirect). */
export let redirectsOf = (env: DomainsHost): string[] =>
  (env.REDIRECT_ADDRESSES ?? '').split(',').map((s) => s.trim()).filter(Boolean)

// How a bare name stands that a host of ours sends on, or null for any other:
// it serves once DNS answers that host's address, and Cloudflare is never asked
// for it. One not there yet waits where its zone's provider has such a host, and
// one whose owner keeps its DNS is given the records to add (`handed`).
let onward = async (env: DomainsHost, row: Hostname): Promise<Look | null> => {
  let addresses = redirectsOf(env)
  if (!row.to || !apex(row.name) || !addresses.length) return null
  let reply = await lookup(env, row.name, 'A')
  let there = (reply.Answer ?? []).some((a) =>
    a.type == 1 && addresses.includes(a.data)
  )
  let stage: HostStage = 'active'
  if (!there || !row.verified) {
    let [claim] = await env.read(line`.domain_zone.name=${row.name}&!trashed`)
    if (!claim) return await handed(env, row, addresses, reply)
    let { provider } = claim.domain_zone as { provider?: string }
    if (!provider) return null
    // A lookup that failed says nothing of where the name points.
    stage = [0, 3].includes(reply.Status) || !row.stage ? 'pending' : row.stage
  }
  await staged(env, row, stage)
  return { stage, records: [] }
}

// Keep the stage a look found, unless the row moved meanwhile.
let staged = async (env: DomainsHost, row: Hostname, stage: HostStage) => {
  if (stage == row.stage) return
  await env.stamp({
    entities: [{
      entity: { eid: row.eid },
      hostname: { stage, at: new Date().toISOString() },
      $was: {
        hostname: { name: token(row.name), stage: token(row.stage) },
      },
    }],
  }).catch((e) => {
    if (!(e instanceof Stale)) throw e
  })
}

// How a bare name sent on to its own www stands where its owner adds the
// records: the one its certificate needs, then the redirect host's addresses. A
// name that shows a site keeps it until the certificate is ready, as in
// `refresh`. Null for a name that keeps a custom hostname instead. It never
// counts as `verified`: these records are the same whichever space asks for
// them, and its www proves whose the site is.
let handed = async (
  env: DomainsHost,
  row: Hostname,
  addresses: string[],
  a: Reply,
): Promise<Look | null> => {
  if (row.to != `www.${row.name}`) return null
  let [kept] = await env.read(
    line`.entity.eid=${row.eid}&?redirect_certificate`,
  )
  let certificate = kept?.redirect_certificate as
    | {
      record?: { type: string; name: string; content: string } | null
      ready?: string | null
    }
    | undefined
  if (!certificate) {
    if (vouchedFor(row) || await bareType(env, row.name, row.to) != 'A') {
      return null
    }
    // This puts it on that host's list (./redirects.ts), which answers with the
    // certificate's record.
    await env.stamp({
      entities: [{ entity: { eid: row.eid }, redirect_certificate: {} }],
    })
  }
  let { record, ready } = certificate ?? {}
  let [aaaa, proof] = await Promise.all([
    lookup(env, row.name, 'AAAA'),
    record ? lookup(env, record.name, 'CNAME') : null,
  ])
  let at = (reply: Reply, type: number) =>
    (reply.Answer ?? []).filter((r) => r.type == type).map((r) => r.data)
  let v4 = at(a, 1), v6 = at(aaaa, 28)
  let foreign = (all: string[]) => all.find((ip) => !addresses.includes(ip))
  // An old address left beside ours still takes some of the visitors. A
  // provider that takes no AAAA record is no reason to wait.
  let here = v4.length > 0 && !foreign(v4) && !foreign(v6)
  let known = [a, aaaa].every((r) => [0, 3].includes(r.Status))
  let stage: HostStage = here && ready
    ? 'active'
    : known || !row.stage
    ? 'pending'
    : row.stage as HostStage
  await staged(env, row, stage)
  if (stage == 'active') {
    return { stage, records: [], verification: row.verification }
  }
  let held = !ready && !!(foreign(v4) ?? foreign(v6))
  let bare = (s: string) => s.toLowerCase().replace(/[.]$/, '')
  return {
    stage,
    verification: row.verification,
    held,
    coming: !record && !ready,
    records: [
      ...record
        ? [{
          type: record.type,
          name: record.name,
          value: record.content,
          found: at(proof!, 5).some((n) => bare(n) == bare(record.content)),
        }]
        : [],
      ...held ? [] : addresses.map((value) => {
        let [type, all] = value.includes(':')
          ? ['AAAA', v6] as const
          : ['A', v4] as const
        let now = foreign(all)
        return {
          type,
          name: row.name,
          value,
          found: all.includes(value) && !now,
          ...now ? { now } : {},
        }
      }),
    ],
  }
}

// Every look at a domain that is not serving advances it: a visitor's, the
// connector's, and its owners' on the Domains page and in Finish setting up. A
// hostname Cloudflare dropped is set up again first, once for each drop, since
// it then waits there until it is dropped again. When that fails the tracker
// hears why, the domain reads as waiting, and the next look asks again.
// Previously active hostnames keep their standing; pending old rows still have
// to prove ownership. Receipt, challenge and stage commit together, guarded
// against another refresh or a detach/re-attach while the DNS lookup was away.
// A name that shows a site elsewhere is brought up beside it: its certificate is
// validated by TXT, and the record that moves the name is held back until the
// hostname would serve at once. A name DNS cannot say this of is held too.
// The answer is its stage and its records, each `found` once it has arrived,
// or `gone` where the attachment was by then. It may have no records to set yet:
// the site record held back, and no challenge from Cloudflare.
export let refresh = async (
  env: DomainsHost,
  row: Hostname,
  found: Custom | null,
): Promise<Look> => {
  let sent = await onward(env, row)
  if (sent) return sent
  // A nameserver-only reservation is not a dropped custom hostname. Never
  // create one on a look unless its owner can add records or it has served
  // before. An existing provider attachment is always safe to check.
  if (
    !found && apex(row.name) && !established(row) &&
    !await bareType(env, row.name)
  ) {
    return { stage: 'pending', records: [] }
  }
  let serves = row.stage == 'active' && found?.status == 'active'
  let away = serves ? undefined : await awayAt(env, row.name)
    .catch((e) => report(e, 'look up where a domain points', row.name))
  // Where the name's own DNS is at Cloudflare, its TXT cannot prove the hostname
  // ahead of the move. So one Cloudflare accepts is taken to point here, and
  // only the certificate is waited for before the move.
  // developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/pre-validation/
  let where = away === undefined ? undefined : await zoneOf(env, row.name)
    .catch((e) => report(e, 'look up nameservers', row.name))
  let atCloudflare = !!where && dnsHostOf(where.ns)?.name == 'cloudflare'
  let method = away ? 'txt' as const : 'http' as const
  let now = !found && attaching(row, env.CLOCK?.now() ?? Date.now())
    ? null
    : await refreshed(
      env,
      row.name,
      found,
      serves || away === null ? undefined : method,
    )
      .catch((e) => report(e, 'set a dropped domain up again', row.name))
  let verification = challenge(row, now)
  let owned = vouchedFor(row) || !!await ownership(env, verification)
    .catch((e) => report(e, 'look up domain ownership', row.name))
  // One set up again just now has to come up anew. Any other that is live goes on
  // serving while its certificate is replaced.
  let how = steps(
    now,
    owned,
    row.stage == 'active' && now == found,
    away !== undefined && !atCloudflare,
  )
  let stage = stageOf(how)
  if (
    stage != row.stage || token(verification) != token(row.verification) ||
    (owned && !row.verified)
  ) {
    let at = new Date().toISOString()
    // Verified, it shows the site a preview here was rebuilt from is theirs
    // (./newcomer.ts `unveiled`), and the preview lifts in the same write.
    let lifted = owned && !row.verified ? await unveiled(env.read, row) : []
    let applied = await env.stamp({
      entities: [...lifted, {
        entity: { eid: row.eid },
        hostname: { verification, stage, at },
        ...owned && !row.verified ? { verified: { at } } : {},
        $was: {
          hostname: {
            name: token(row.name),
            serves: token(row.serves),
            stage: token(row.stage),
            verification: token(row.verification),
          },
          verified: { at: token(row.verified) },
        },
      }],
    }).catch((e) => {
      // Somebody who looked at the same moment kept their answer first. This
      // one came from Cloudflare just as lately, so it is answered all the same.
      if (e instanceof Stale) return null
      throw e
    })
    if (
      applied && !applied.some((b) => b.entity.eid == row.eid && b.hostname)
    ) {
      return { stage: 'pending', records: [], gone: true }
    }
  }
  // What Cloudflare is stuck on goes to the tracker in its own words, and the
  // people it belongs to see it waiting. One coming up is told of as it gets
  // stuck, since it is looked at again and again; one that is live at every
  // look, since the certificate it serves with runs out while the next is
  // refused.
  let why = now && (stage == 'active' || stage != row.stage)
    ? stuck(now)
    : undefined
  if (why) report(new Error(why), 'bring a domain up', row.name)
  let ready = owned && prepared(now)
  let unmoved = stage != 'active' && away !== undefined &&
    how.find((s) => s.step == 'dns')?.state != 'done'
  let movable = ready || (atCloudflare && owned && certified(now))
  let held = unmoved && !(movable && away)
  let certificate = await Promise.all(
    certificateRecords(now).map(async (r) => ({
      ...r,
      found: !!await ownership(env, r)
        .catch((e) => report(e, 'look up a certificate record', row.name)),
    })),
  )
  return {
    stage,
    verification,
    ready,
    held,
    records: [
      ...records(row.name, env, verification)
        .filter((r) => r.type == 'TXT' || !held)
        .map((r) => ({
          ...r,
          found: hasArrived(how, r),
          ...unmoved && away && r.type != 'TXT' ? { now: away } : {},
        })),
      ...certificate,
    ],
  }
}

// ── Domains a person buys (@yaks/domains) ─────────────────────────────────

export let NEEDS_REGISTRAR: RefusalText = refusalWords(
  'Buying a domain is not available on this platform yet. ',
  commandRef('domain_attach'),
  ' still serves a domain the person already owns.',
)

/** The platform's registry: Cloudflare Registrar on its account, or one
 * whose every call refuses, saying which credential is missing. */
let registrar = (env: DomainsHost) =>
  env.CF_ACCOUNT && env.CF_REGISTRAR_TOKEN
    ? {
      CF_ACCOUNT: env.CF_ACCOUNT,
      WORKERS_API: env.WORKERS_API,
      token: env.CF_REGISTRAR_TOKEN,
    }
    : null

export let registrationOf = (
  env: DomainsHost,
  name: string,
): ReturnType<typeof current> => {
  let r = registrar(env)
  return r ? current(r, name) : Promise.resolve(null)
}

export let renewalPrice = (
  env: DomainsHost,
  name: string,
): ReturnType<typeof renewalQuote> => {
  let r = registrar(env)
  if (!r) throw unsetSetting('CF_REGISTRAR_TOKEN', NEEDS_REGISTRAR)
  return renewalQuote(r, name)
}

/** What a plan covers of a renewal, over the host's payments. */
export let creditingAt = (env: DomainsHost): Crediting => ({
  CLOCK: env.CLOCK,
  plans: env.plans,
  credit: planCredit,
})

/** What renewing a domain takes of its host. */
export let renewingAt = (env: DomainsHost): Renewing => ({
  ...creditingAt(env),
  ...renewalHost,
  registration: (name) => registrationOf(env, name),
  renewalPrice: (name) => renewalPrice(env, name),
  recordEvent: env.recordEvent,
})

export let registryOf = (env: DomainsHost): Registry => {
  let r = registrar(env)
  if (r) return registry(r)
  let refuse = () =>
    Promise.reject(unsetSetting('CF_REGISTRAR_TOKEN', NEEDS_REGISTRAR))
  return {
    search: refuse,
    check: refuse,
    register: refuse,
    registration: refuse,
    renewing: refuse,
    zone: refuse,
  }
}

// A registrar's offer as the Domains page lists it.
let offered = (o: Offer): DomainOffer =>
  o.registrable && o.cents != null && o.renews != null
    ? {
      name: o.name,
      first: dollars(o.cents),
      renewal: dollars(o.renews),
      cents: o.cents,
      renews: o.renews,
    }
    : { name: o.name, unavailable: sentence(unavailable(o)) }

/** Search from either the owner's page or the connector, using live quotes. */
export let domainOffers = async (
  env: DomainsHost,
  query: string,
): Promise<DomainOffer[]> => (await find(registryOf(env), query)).map(offered)

/** Available domains made from the space's name and its main apps' names
 * (its front page first), priced live in one registrar check. */
export let domainSuggestions = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
): Promise<DomainOffer[]> => {
  let apps = (await dir.apps(space)).filter((a) => !a.trashed)
    .sort((a, b) => Number(!!b.home) - Number(!!a.home)).slice(0, 2)
  let words = [space.title, space.slug, ...apps.map((a) => a.title || a.slug)]
  return (await suggest(registryOf(env), words)).map(offered)
}

/** The domain suggestions a page shows while fresh ones are read. */
export type KeptSuggestions = {
  get: (space: string) => Promise<DomainOffer[] | undefined>
  put: (space: string, offers: DomainOffer[]) => void
}

/** The suggestions last read for each space, kept in this place's cache so
 * a page shows them at once while fresh ones are read. None where no deploy
 * is named, as in a test kernel, or no cache is. */
export let keptSuggestions = (): KeptSuggestions | undefined => {
  if (!running()?.id || typeof caches == 'undefined') return
  let key = (space: string) =>
    new Request(`https://yaks.app/_domain-suggestions/1/${space}`)
  let shelf = () => caches.open('DomainSuggestions')
  return {
    get: async (space: string) => {
      let found = await within(shelf().then((c) => c.match(key(space))), 300)
      return found ? await found.json() as DomainOffer[] : undefined
    },
    put: (space: string, offers: DomainOffer[]) =>
      background(
        shelf().then((c) =>
          c.put(
            key(space),
            Response.json(offers, {
              headers: { 'cache-control': 'private, max-age=604800' },
            }),
          )
        ).catch((error) =>
          caught(error, { request: 'domain suggestions kept' })
        ),
      ),
  }
}

type Purchase = Awaited<ReturnType<Directory['domainOrders']>>[number]

let report = (error: unknown, request: string, name: string) => {
  if (!(error instanceof CallError)) caught(error, { request, hostname: name })
  return null
}

type RenewalTerms = Awaited<ReturnType<typeof choiceOf>>

let renewalOf = async (
  env: DomainsHost,
  purchase: Purchase,
  terms: RenewalTerms,
  recall: Recall = afresh,
) => {
  let { name } = purchase.order
  let was = purchase.registered?.expires
  let [of, kept] = await recall(`registration:${name}`, async () =>
    [
      was,
      await registrationOf(env, name)
        .catch((e) => report(e, 'read domain registration', name)),
    ] as const)
  // One read before the row's own expiry moved (a renewal) is out of date.
  let current = of == was ? kept : null
  let expires = current?.expires_at ?? purchase.registered?.expires
  let credit = terms.for(purchase, expires)
  let quote = purchase.renewal?.expires == expires
    ? purchase.renewal
    : undefined
  let cents = quote?.cents ?? purchase.order.renews
  let paid = !!quote?.checkout || covered(purchase, expires)
  let due = cents == null
    ? undefined
    : remaining(purchase, cents, credit, expires)
  let now = env.CLOCK?.now() ?? Date.now()
  let minimum = quote && due ? (await env.plans()).minimum?.(CURRENCY) ?? 0 : 0
  return {
    renewal: renewal(expires, due, credit, paid, now),
    payment: quote && due && Date.parse(quote.expires) > now
      ? {
        expires: quote.expires,
        cents: due,
        extra: Math.max(0, minimum - due),
      }
      : undefined,
  }
}

/** The email of a domain: its mail domain as its provider has it, and the
 * ways it is on (@yaks/domains/setup `mailUses`), as its Domains row says
 * them. A `www` name has none, nor has one that opens nothing
 * with none on. */
let emailOf = async (
  env: DomainsHost,
  host: Hostname,
  recall: Recall = afresh,
): Promise<{ mail: Mail | null; email?: MailUse[] }> => {
  if (host.name.startsWith('www.') || (!host.serves && !host.mail)) {
    return { mail: null }
  }
  let held = host.mail
  let { sends, receives } = usesOf(held)
  let [mail, at] = await Promise.all([
    held
      ? recall(
        `mail:${held.name}:${sends}:${receives}`,
        () => env.mail.read(held),
      )
      : null,
    held ?? recall(`mail at:${host.name}`, () => env.mail.place(host.name)),
  ])
  return {
    mail,
    email: mailUses({
      at: at.name,
      mail: held,
      records: mail?.records,
      waiting: !!mail && !!(mail.waiting || mail.failed || mail.absent),
    }),
  }
}

// Where a domain's setup stands, as its row on the Domains page says it:
// whether it serves, and until it does, the records to add where its DNS is
// managed (@yaks/domains/setup `toAdd`), each marked once it has arrived; its
// mail's too, until every one has. A bare name says the one thing its owner
// does, and lists records only where its DNS provider takes one there, for an
// owner who keeps that DNS. It is what domain_status reads out. Reading it is a
// look that advances it (`refresh`); a waiting one nobody reads is looked at
// by the sweep (@yaks/domains/sweep). One stuck on our side is still setting
// up to the people it belongs to: the tracker has why.
let statusOf = async (
  env: DomainsHost,
  host: Hostname,
  glance: Glanced | undefined,
  bought: boolean,
  nameservers: boolean,
  recall: Recall = afresh,
): Promise<Partial<Domain>> => {
  if (host.trashed) return {}
  // One connected by its nameservers asks for no record, and nothing of
  // Cloudflare's hostnames until its DNS is ours (`verified`, ./domain-zone.ts
  // `attachOwned`): it says where the switch stands.
  if (glance) {
    let [now, { email }] = await Promise.all([
      host.verified ? standing(env, host, recall) : null,
      emailOf(env, host, recall),
    ])
    return now?.stage == 'active'
      ? { stage: 'active', email }
      : { stage: 'pending', status: glance.said, email }
  }
  let bare = apex(host.name)
  // Its mail is read for a bare name that lists no record too: the read is what
  // asks its mail provider to check them.
  let [now, { mail, email }] = await Promise.all([
    standing(env, host, recall),
    emailOf(env, host, recall),
  ])
  let live = (now?.stage ?? host.stage) == 'active'
  // DNS is asked who a bare name's provider is only while its site may have a
  // record left to add. The records of its email go at any provider.
  let type = bare && !bought && !live
    ? await recall(
      `bare:${host.name}:${host.to}`,
      () => bareType(env, host.name, host.to),
    )
    : undefined
  return {
    stage: live ? 'active' : 'pending',
    // One bought here is ours to finish.
    ...bare && !live && !bought && host.serves
      ? { status: (nameservers ? unswitched : pendingRecords)(host.to) }
      : {},
    email,
    ...bought ? {} : toAdd(hostApex(env), host.name, {
      web: live || (bare && !type) ? [] : sought(env, host, now),
      mail: mail && !ready(mail)
        ? { name: host.mail!.name, records: mail.records }
        : null,
      held: !live && (!bare || !!type) && (!now || !!now.held),
      coming: !live && !!now?.coming,
      bare: type,
    }),
  }
}

// The row of the name `host` sends its visitors to, out of the trash. Nobody is
// sent on until it serves, so while `host` does and that row still says it
// waits, it is looked at, as a visitor's request looks
// (@yaks/serving/hostnames `domainRoute`).
let nextOf = async (
  env: DomainsHost,
  hosts: Hostname[],
  host: Hostname | undefined,
  recall: Recall,
) => {
  let next = hosts.find((h) =>
    !host?.trashed && !h.trashed && h.name == host?.to
  )
  if (!next || next.stage == 'active' || host?.stage != 'active') return next
  let now = await standing(env, next, recall)
  return { ...next, stage: now?.stage ?? next.stage }
}

let asDomain = async (
  env: DomainsHost,
  space: Space,
  apps: DomainApp[],
  hosts: Hostname[],
  host: Hostname | undefined,
  purchase: Purchase | undefined,
  terms: RenewalTerms,
  glance?: Glanced,
  recall: Recall = afresh,
): Promise<Domain> => {
  // `stage` as a look just read it (`statusOf`), which may be newer than the
  // row's.
  let view = (stage = host?.stage, next?: Hostname) =>
    domainDetails(
      host?.name ?? purchase!.order.name,
      host && { ...host, stage },
      purchase,
      space.eid,
      apps,
      domainsIncluded(space),
      next,
    )
  if (!host && !purchase?.registered) return view()
  let [how, when] = await Promise.all([
    host
      ? statusOf(
        env,
        host,
        glance,
        !!purchase && !purchase.refused,
        platformSpace(space),
        recall,
      )
      : {} as Partial<Domain>,
    purchase?.registered
      ? renewalOf(env, purchase, terms, recall)
      : { renewal: 'Renewal managed by your registrar.' },
  ])
  let next = await nextOf(
    env,
    hosts,
    host && { ...host, stage: how.stage ?? host.stage },
    recall,
  )
  // A connected domain is one row for both its names, so it waits, as its step
  // does, while the name it sends to does.
  let waits = next && next.stage != 'active' ? glance : undefined
  return {
    ...view(how.stage, next),
    ...how,
    ...waits ? { stage: 'pending' as const, status: waits.said } : {},
    ...when,
    chosen: terms.credit > 0 && !!purchase?.registered &&
      purchase.eid == terms.choice?.eid,
    canChoose: terms.credit > 0 && !!purchase?.registered &&
      purchase.eid != terms.choice?.eid,
  }
}

export let ownedDomains = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
  apps: DomainApp[],
  zoned: Map<string, Glanced> = new Map(),
  recall: Recall = afresh,
): Promise<Domain[]> => {
  let [hosts, orders] = await Promise.all([
    dir.hosts(walkTo(space.slug, space.eid)),
    dir.domainOrders(walkTo(space.slug, space.eid)),
  ])
  let terms = await choiceOf(creditingAt(env), space, orders)
  let domains = await Promise.all(
    listings(hosts, orders)
      // A connected domain is one row: its `www` says nothing its bare name
      // does not.
      .filter(({ hostname: h }) =>
        !h || !bareOf(h.name) ||
        !zoned.has(bareOf(h.name)!) ||
        !hosts.some((o) => o.name == bareOf(h.name) && !o.trashed)
      )
      .map(({ hostname, purchase }) =>
        asDomain(
          env,
          space,
          apps,
          hosts,
          hostname,
          purchase,
          terms,
          hostname && zoned.get(domainOf(hostname.name)),
          recall,
        )
      ),
  )
  return await approvable(env, hosts, domains, recall)
}

// Who manages the DNS of `domain`, by name, and the page its records are edited
// on; null where its nameservers name nobody known.
let whereOf = async (
  env: DomainsHost,
  domain: string,
): Promise<Domain['where'] | null> => {
  let at = await zoneOf(env, domain)
    .catch((e) => report(e, 'look up nameservers', domain))
  let host = at && dnsHostOf(at.ns)
  return host ? { title: host.title, page: host.page(at!.zone) } : null
}

// `domains`, each that lists records with who manages its DNS and where its
// owner approves them there. A bare name and its `www` are two rows, and
// either's link adds both their records.
let approvable = async (
  env: DomainsHost,
  hosts: Hostname[],
  domains: Domain[],
  recall: Recall,
): Promise<Domain[]> => {
  let groups = Map.groupBy(
    domains.filter((d) => d.records?.length),
    (d) => domainOf(d.name),
  )
  let found = new Map(
    await Promise.all([...groups].map(async ([domain, of]) => {
      let [connect, where] = await Promise.all([
        linksOf(env, domain, {
          records: of.flatMap((d) => d.records!),
          mail: hosts.find((h) => h.name == domain && !h.trashed)?.mail,
        }, recall),
        recall(`dns host:${domain}`, () => whereOf(env, domain)),
      ])
      return [domain, { connect, where }] as const
    })),
  )
  return domains.map((d) => {
    let { connect, where } = d.records?.length
      ? found.get(domainOf(d.name))!
      : {}
    if (where) d = { ...d, where }
    if (!connect) return d
    let to = hosts.find((h) => h.name == d.name)?.to
    let { website: _, ...mail } = connect.urls
    return {
      ...d,
      connect: d.records!.some((r) => !r.mail)
        ? connect
        : { ...connect, urls: mail },
      ...connect.urls.website && d.status == pendingRecords(to)
        ? { status: pendingRecords(to, connect.title) }
        : {},
    }
  })
}

export let billedDomains = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
  at: Parameters<Directory['domainOrders']>[0] = space,
): Promise<Domain[]> => {
  let orders = await dir.domainOrders(at)
  let terms = await choiceOf(creditingAt(env), space, orders)
  return await Promise.all(
    orders.filter((r) => r.registered).map(async (r) => ({
      name: r.order.name,
      destination: '',
      ...await renewalOf(env, r, terms),
    })),
  )
}

/** Changing a domain's destination keeps its registration, web DNS, certificate and mail setup. */
export let pointDomain = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
  who: Who,
  name: string,
  destination: string,
): Promise<{ domain: Domain; apps: App[] }> => {
  let [hosts, apps] = await Promise.all([dir.hosts(space), dir.apps(space)])
  let available = apps.filter((a) => !a.trashed)
  let host = hosts.find((h) => h.name == name && !h.trashed)
  if (!host) {
    throw new CallError(
      'missing',
      'The domain does not belong to the selected space.',
    )
  }
  let aim = destination == 'space' && host.serves == space.eid
    ? space.eid
    : available.find((a) => a.eid == destination)?.eid ?? null
  if (destination && !aim) {
    throw new CallError(
      'missing',
      'The requested app does not belong to the selected space.',
    )
  }
  let full = aim && aim != host.serves
    ? domainsFull(space, others(hosts, name), env)
    : null
  if (full) throw new CallError('not_included', full)
  if (aim != host.serves) {
    let at = { ...host, serves: aim }
    await dir.apply({
      entities: [
        ...await unveiled(env.read, at),
        ...pointed(space.eid, host, aim, hosts),
      ],
    }, vouched(who))
    host = { ...at, to: null }
  }
  let orders = await dir.domainOrders(space)
  let purchase = orders.find((r) => r.order.name == name && r.registered)
  let terms = await choiceOf(creditingAt(env), space, orders)
  return {
    domain: await asDomain(
      env,
      space,
      available,
      hosts,
      host,
      purchase,
      terms,
    ),
    apps: available,
  }
}
