// A person's own domain, on Cloudflare's side (T-33038). The `hostname`
// component says which place a domain serves — a space, or one app of it
// (platform.rs, T-33037, T-34596) — and index.ts already routes by it; this
// file is the other half: the custom hostname at Cloudflare, and a plain
// reading of how far provisioning has come. Nothing here knows or cares which
// of the two a hostname carries.
//
// The three tools over it live in tools.ts. What is here is the account API
// and the mapping, because the mapping is the part that has to be right: an
// agent walking a person through their registrar can only say "your CNAME
// hasn't arrived yet" instead of "it's still pending" if we hand it the
// difference. So `steps()` joins the ownership check to Cloudflare's verdicts:
// the records they added, the hostname Cloudflare accepted and the certificate
// it issued. A word we have never seen falls
// through as `waiting` carrying that word, which is the truth: we do not know
// it, and pretending it is fine would be worse.
//
// The custom hostname is keyed by the hostname on both sides, so Cloudflare's
// own id is never stored (platform.rs): one copy of the fact, and it cannot
// drift. Every call here looks the hostname up by name.
//
// The token is the platform's own (CF_HOSTNAMES_TOKEN, `wrangler secret put`):
// Zone → SSL and Certificates → Edit on the yaks.app zone, and nothing else.
// Unset, every door here refuses saying so — a domain half-attached would
// leave a billable hostname at Cloudflare with nothing pointing at it.
import { answered } from './dispatch.ts'
import { resent } from '@yaks/cloudflare/api'
import type { Env } from './env.ts'
import { apex as hostApex, type Host } from '@yaks/platform/host'
import {
  type Directory,
  type Host as Hostname,
  type Space,
  stamp,
} from './directory.ts'
import { unveiled } from './newcomer.ts'
import { token } from '@yaks/graph/sha256'
import { CallError } from '@yaks/tools/errors'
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
import type {
  Domain,
  DomainApp,
  DomainOffer,
} from '@yaks/platform/domain-pages'
import { ceilings, CURRENCY, paid } from '@yaks/platform/plans'
import { sentence } from './html.ts'
import {
  domainDetails,
  listings,
  pointed,
  renewal,
} from '@yaks/platform/domain-settings'
import { background, caught } from './defects.ts'
import { running } from './running.ts'
import { within } from '@yaks/fp'
import { plans } from './payments.ts'
import { choiceOf } from './domain-renewal.ts'
import { vouched, type Who } from './session.ts'
import { readMail, ready } from './domain-mail.ts'
import { dnsHostOf, pointAt } from '@yaks/domains/dns-hosts'
import type { Pointing } from '@yaks/platform/blockers'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

export let needsHostnames = (env: Host = {}) =>
  'the platform has no Cloudflare token to attach custom hostnames with ' +
  `(CF_HOSTNAMES_TOKEN, Zone → SSL and Certificates → Edit on ${
    hostApex(env)
  }) — ` +
  'a domain cannot be provisioned until it is set. Every space still ' +
  `answers at <space>.${hostApex(env)}`

export let NEEDS_HOSTNAMES = needsHostnames()

export let NEEDS_ZONE =
  'the platform does not know which Cloudflare zone to attach a custom ' +
  'hostname to (CF_ZONE) — a domain cannot be provisioned until it is set'

// A hostname's shape, and nothing about who owns it: labels of letters,
// digits and dashes, at least two of them, 253 bytes at most.
export let HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

// A registry's own second level, for the apex hint below. Not a public
// suffix list — a list is a thing to forget — just the handful that make
// `herbusiness.co.uk` three labels and still an apex.
let SECOND = /^(?:co|com|net|org|edu|gov|ac|or|ne|nom|sch|ltd|plc|firm|gen)$/

// Whether this looks like a domain's apex — the bare name with nothing in
// front — which is the one place DNS forbids a CNAME, and the step where a
// person gives up. A hint, and said as one wherever it is printed: the agent
// reading the answer already knows whether the person's domain has a label
// in front of it, and this only saves it having to say so.
/** What to do at an apex, which DNS lets hold no CNAME, best first: the
 * page says it as it is, and domain_attach adds where the guide walks
 * through each. */
export let APEX_WAYS =
  'This is the apex — the bare domain, with nothing in front of it — and ' +
  'DNS does not allow a CNAME there. Three ways through, best first: move ' +
  "the domain's DNS to Cloudflare (free, and its CNAME flattening makes the " +
  "apex work), or use the registrar's own ALIAS/ANAME record type with the " +
  'same value (Porkbun has one; GoDaddy, Namecheap, Squarespace and Hover ' +
  'do not), or attach www.<domain> instead and redirect the apex to it.'

export let apex = (host: string) => {
  let l = host.split('.')
  return l.length == 2 ||
    (l.length == 3 && SECOND.test(l[1]) && l[2].length == 2)
}

// The DNS a person adds: the hostname aimed at the fallback origin (@yaks/platform/routes
// origin), and this attachment's ownership TXT challenge at its separate name.
export type Rec = { type: string; name: string; value: string }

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

// The custom hostname as Cloudflare answers it — the fields read here, and
// no more. `verification_errors` is what it says about the hostname pointing
// at us; `ssl` is the certificate's own half.
export type Custom = {
  id: string
  hostname: string
  status?: string
  verification_errors?: string[]
  ownership_verification?: { type: string; name: string; value: string }
  ssl?: {
    status?: string
    validation_errors?: { message?: string }[]
  }
}

let api = (env: Env, path: string) =>
  `${env.HOSTNAMES_API ?? 'https://api.cloudflare.com/client/v4'}` +
  `/zones/${env.CF_ZONE}/custom_hostnames${path}`

let sent = (env: Env, path: string, init: RequestInit = {}) =>
  resent(api(env, path), {
    ...init,
    headers: {
      authorization: `Bearer ${env.CF_HOSTNAMES_TOKEN}`,
      ...(init.headers as Record<string, string> ?? {}),
    },
  })

// Whether this platform can reach Cloudflare at all. Every door asks first,
// because the alternative to refusing is a half-attached domain. A missing
// zone or token is a refusal the caller reads, not a defect: the platform is
// working as configured.
export let reachable = (env: Env) => {
  if (!env.CF_ZONE) throw new CallError('unavailable', NEEDS_ZONE)
  if (!env.CF_HOSTNAMES_TOKEN) {
    throw new CallError('unavailable', needsHostnames(env))
  }
}

// The custom hostname for this name, or null. The hostname is the key on
// Cloudflare's side too, so this is the lookup every door starts from.
export let customOf = async (env: Env, host: string) => {
  reachable(env)
  let found = await answered(
    await sent(env, `?hostname=${encodeURIComponent(host)}`),
  ) as Custom[]
  return found.find((c) => c.hostname == host) ?? null
}

// Certificate HTTP validation is separate from ownership. Cloudflare can
// activate a hostname from a leftover CNAME; only the ownership TXT challenge
// below proves the person making this attachment controls its DNS.
export let provision = async (env: Env, host: string) => {
  reachable(env)
  return await answered(
    await sent(env, '', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hostname: host,
        ssl: {
          method: 'http',
          type: 'dv',
          settings: { min_tls_version: '1.2' },
        },
      }),
    }),
  ) as Custom
}

// Give the hostname back. Answers whether there was one: a hostname
// Cloudflare has already dropped is not a failure to detach, it is a detach
// with nothing left to do.
export let release = async (env: Env, host: string) => {
  let custom = await customOf(env, host)
  if (!custom) return false
  await answered(await sent(env, `/${custom.id}`, { method: 'DELETE' }))
  return true
}

// ── Reading ownership, routing and certificate readiness ──────────────────

export type State = 'done' | 'waiting' | 'error'
export type Step = {
  step: 'ownership' | 'dns' | 'validation' | 'certificate'
  state: State
  said: string
}

// Cloudflare's hostname `status`, which is the validation step: whether it
// has accepted this hostname as one we may serve.
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/validation-status/
let VALID: Record<string, [State, string]> = {
  active: ['done', 'Cloudflare serves this hostname'],
  active_redeploying: ['done', 'serving, with a change going out'],
  pending: ['waiting', 'Cloudflare has not seen the record point here yet'],
  provisioning: ['waiting', 'Cloudflare is setting the hostname up'],
  moved: [
    'error',
    'the record stopped pointing here, so Cloudflare gave up on it — put ' +
    'the CNAME back and detach and attach the domain again',
  ],
  blocked: ['error', 'Cloudflare will not serve this hostname'],
  deleted: [
    'error',
    'Cloudflare dropped the hostname after a week of it pointing nowhere — ' +
    'detach the domain and attach it again',
  ],
}

// And `ssl.status`, which is the certificate step.
// developers.cloudflare.com/ssl/reference/certificate-statuses/
let CERT: Record<string, [State, string]> = {
  active: ['done', 'the certificate is issued and serving'],
  initializing: ['waiting', 'the certificate has not been asked for yet'],
  pending_validation: [
    'waiting',
    'the certificate authority is waiting for the hostname to resolve here',
  ],
  pending_issuance: ['waiting', 'the certificate authority is issuing it'],
  pending_deployment: ['waiting', 'the certificate is going out to the edge'],
  pending_deletion: ['waiting', 'the certificate is being withdrawn'],
  expired: ['error', 'the certificate expired'],
  deleted: ['error', 'the certificate is gone'],
}

// A word neither table knows: `waiting`, carrying the word itself. A timeout
// is the one shape worth recognising by pattern, because every one of them
// says the same thing and the list of them grows.
let read = (
  table: Record<string, [State, string]>,
  status: string | undefined,
): [State, string] =>
  !status ? ['waiting', 'Cloudflare has not said yet'] : table[status] ??
    (/_timed_out$/.test(status)
      ? ['error', `Cloudflare gave up: ${status.replace(/_/g, ' ')}`]
      : ['waiting', `Cloudflare says ${status.replace(/_/g, ' ')}`])

// The DNS step. Cloudflare is the one that can see whether the name resolves
// here, and it says so in `verification_errors` — "custom hostname does not
// CNAME to this zone." while the record is missing or not propagated yet. Its
// own words are handed on, because they are more specific than ours would be.
// CNAME flattening at an apex is why we ask Cloudflare rather than resolving
// the name ourselves: a flattened apex has no CNAME to find, and it works.
let dns = (c: Custom): [State, string] => {
  let errs = c.verification_errors ?? []
  let missing = errs.find((e) => /cname/i.test(e))
  if (missing) {
    return [
      'waiting',
      `${missing.replace(/\.$/, '')} — it is not added, or ` +
      'not propagated yet',
    ]
  }
  if (errs.length) return ['error', errs.join('; ')]
  if (c.status == 'moved' || c.status == 'deleted') {
    return ['error', 'the hostname stopped pointing here']
  }
  if (c.status == 'pending' && !c.ssl?.status) {
    return ['waiting', 'Cloudflare has not looked for the record yet']
  }
  return c.status == 'pending'
    ? ['waiting', 'Cloudflare is still checking where the name points']
    : ['done', 'the name resolves here']
}

let pair = ([state, said]: [State, string]) => ({ state, said })

export let steps = (c: Custom, owned = false): Step[] => {
  let bad = (c.ssl?.validation_errors ?? [])
    .map((e) => e.message).filter(Boolean).join('; ')
  let cert = read(CERT, c.ssl?.status)
  return [
    {
      step: 'ownership',
      state: owned ? 'done' : 'waiting',
      said: owned
        ? 'hostname ownership is verified'
        : 'add the ownership TXT record to verify control of this hostname',
    },
    { step: 'dns', ...pair(dns(c)) },
    { step: 'validation', ...pair(read(VALID, c.status)) },
    {
      step: 'certificate',
      ...pair(bad && cert[0] != 'done' ? ['error', bad] : cert),
    },
  ]
}

// A TXT answer consists of quoted strings; join its fragments before comparing
// the whole token. A different name, a CNAME or an unsuccessful lookup proves
// nothing. DNS is consulted only until this attachment has a durable receipt.
export let ownership = async (env: Env, record: Partial<Rec> | null) => {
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

// What DNS answers for one name and type, through DNS over HTTPS. `Status` is
// the DNS response code: 0 an answer (perhaps empty), 3 no such name.
type Reply = {
  Status: number
  Answer?: { name: string; type: number; data: string }[]
}

let lookup = async (env: Env, name: string, type: 'TXT' | 'MX' | 'NS') => {
  let at = new URL(env.DNS_API ?? 'https://cloudflare-dns.com/dns-query')
  at.searchParams.set('name', name)
  at.searchParams.set('type', type)
  let r = await fetch(at, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(5000),
  })
  if (!r.ok) {
    await r.body?.cancel()
    throw new Error(`${type} lookup for ${name} answered ${r.status}`)
  }
  return await r.json() as Reply
}

/**
 * Where a hostname's mail goes (D-415): the hostname itself when it is an
 * apex that takes no mail yet, and `mail.<hostname>` otherwise. Beside mail
 * the domain already takes, so its mailboxes keep working and nothing is
 * forwarded; and below an apex, because the CNAME that serves the web there
 * is the only record DNS lets a name have, which leaves no room for an MX.
 * Rejects when DNS cannot say whether it takes mail.
 */
export let mailHost = async (env: Env, host: string) => {
  if (!apex(host)) return `mail.${host}`
  let reply = await lookup(env, host, 'MX')
  if (reply.Status != 0 && reply.Status != 3) {
    throw new Error(`MX lookup for ${host} answered DNS status ${reply.Status}`)
  }
  let mx = (reply.Answer ?? []).some((a) => a.type == 15)
  return mx ? `mail.${host}` : host
}

let bare = (name: string) => name.toLowerCase().replace(/\.$/, '')

/** Where `host`'s DNS is managed: the zone holding it and that zone's
 * nameservers, found by asking for the NS records of the name and of each
 * name above it at once and keeping the nearest that answers. Undefined
 * when DNS names none. */
export let zoneOf = async (env: Env, host: string) => {
  let labels = host.split('.')
  let names = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
  let replies = await Promise.all(names.map((n) => lookup(env, n, 'NS')))
  for (let [i, reply] of replies.entries()) {
    let ns = (reply.Answer ?? [])
      .filter((a) => a.type == 2 && bare(a.name) == names[i])
      .map((a) => bare(a.data))
    if (ns.length) return { zone: names[i], ns }
  }
}

// The domain a person registered, when DNS cannot say: `host` itself at an
// apex, else the name below it that is one.
let registered = (host: string) => {
  let l = host.split('.')
  while (l.length > 2 && !apex(l.join('.'))) l.shift()
  return l.join('.')
}

// What each step still waiting on means to the person adding the records;
// a step gone wrong says what Cloudflare said instead.
let WAITING: Record<Step['step'], string> = {
  ownership: 'The TXT record has not been found yet.',
  dns: 'The CNAME record has not been found yet.',
  validation: 'Cloudflare is checking where the domain points.',
  certificate:
    'The HTTPS certificate is being issued, which follows within minutes of the records being found.',
}

/**
 * How the domain attachment `row` stands live, for its setup step
 * (@yaks/platform/blockers `Pointing`): live once its ownership is verified
 * and its certificate active, else what it still waits on in plain words,
 * with its records and directions written for the DNS provider its
 * nameservers name (@yaks/domains/dns-hosts). Asking Cloudflare also keeps
 * the row's stage, as domain_status does, so the step turns done on its own
 * the moment the domain serves.
 */
export let pointingOf = async (
  env: Env,
  row: Hostname,
  app?: string,
): Promise<Pointing> => {
  let base = { name: row.name, ...app ? { app } : {} }
  if (row.stage == 'active' && vouchedFor(row)) {
    return { ...base, live: true, pending: [], records: [], directions: '' }
  }
  let [now, where] = await Promise.all([
    customOf(env, row.name).then((c) => refresh(env, row, c))
      .catch((e) => report(e, 'read domain provisioning', row.name)),
    zoneOf(env, row.name).catch((e) =>
      report(e, 'look up nameservers', row.name)
    ),
  ])
  let how = now?.how
  let pending = !now
    ? ['Its status is unavailable right now.']
    : !how
    ? ['Cloudflare no longer has this domain; attach it again from Domains.']
    : how.filter((s) => s.state != 'done').map((s) =>
      s.state == 'error' ? sentence(s.said) : WAITING[s.step]
    )
  let zone = where?.zone ?? registered(row.name)
  let host = where ? dnsHostOf(where.ns) : undefined
  let to = pointAt(
    now?.records.length
      ? now.records
      : records(row.name, env, row.verification),
    zone,
    host,
  )
  return {
    ...base,
    live: now?.stage == 'active',
    pending: [...new Set(pending)],
    records: to.records,
    directions: to.directions + '\n\nRecords are usually found within ' +
      'minutes and sometimes take a day. This step checks itself off once ' +
      `${row.name} is live.`,
    ...host ? { dns: { title: host.title, page: host.page(zone) } } : {},
  }
}

/** How each of `space`'s domain attachments `eids` stands live, by eid;
 * one in the trash, gone or serving nothing left out. */
export let pointings = async (
  env: Env,
  dir: Directory,
  space: Space,
  eids: string[],
): Promise<Map<string, Pointing>> => {
  let rows = (await dir.hosts(space))
    .filter((h) => eids.includes(h.eid) && !h.trashed && h.serves)
  return new Map(
    await Promise.all(rows.map(async (h) =>
      [
        h.eid,
        await pointingOf(env, h, h.serves == space.eid ? undefined : h.serves!),
      ] as const
    )),
  )
}

/** The need a domain attachment `hostname` of `space` files (@yaks/platform
 * /blockers): one per attachment, found again by every later attach. */
export let domainNeed = (space: string, hostname: string): Bundle => ({
  entity: { eid: derivedEid(`need|domain|${hostname}`) },
  need: { space, of: 'domain', hostname },
})

// The ownership TXT challenge a hostname is held to: the one it was given,
// kept even if a later Cloudflare answer omits it.
let challenge = (row: Hostname, custom: Custom | null) =>
  txt(row.verification)
    ? row.verification
    : custom?.ownership_verification ?? row.verification

// Whether the hostname's ownership already stands: verified, or active from
// before ownership was asked of anyone.
let vouchedFor = (row: Hostname) =>
  !!row.verified || (row.stage == 'active' && row.verification == null)

// Both the connector and a visitor can advance provisioning. They use this
// same gate, retaining Cloudflare's challenge even if a later API answer omits
// it. Previously active hostnames keep their standing; pending old rows still
// have to prove ownership. Receipt, challenge and stage commit together, guarded
// against another refresh or a detach/re-attach while the DNS lookup was away.
export let refresh = async (env: Env, row: Hostname, custom: Custom | null) => {
  let verification = challenge(row, custom)
  let owned = vouchedFor(row)
  let unavailable = false
  if (!owned) {
    try {
      owned = await ownership(env, verification)
    } catch {
      unavailable = true
    }
  }
  let how = custom ? steps(custom, owned) : null
  if (how && unavailable) {
    how[0].said = 'ownership TXT lookup is unavailable — check again shortly'
  } else if (how && !owned && !txt(verification)) {
    how[0].said = 'Cloudflare has not supplied an ownership TXT record yet'
  }
  let stage = how ? stageOf(how) : 'error' as const
  if (
    stage != row.stage || token(verification) != token(row.verification) ||
    (owned && !row.verified)
  ) {
    let at = new Date().toISOString()
    // Verified, it shows the site a preview here was rebuilt from is theirs
    // (newcomer.ts `unveiled`), and the preview lifts in the same write.
    let lifted = owned && !row.verified ? await unveiled(env, row) : []
    let applied = await stamp(env, {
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
    })
    if (!applied.some((b) => b.entity.eid == row.eid && b.hostname)) {
      return { how: null, stage: 'pending' as const, records: [] }
    }
  }
  return { how, stage, records: records(row.name, env, verification) }
}

// What the entity's `stage` becomes: active once all four are done, error
// the moment any of them is, pending otherwise.
export let stageOf = (steps: Step[]) =>
  steps.some((s) => s.state == 'error')
    ? 'error' as const
    : steps.every((s) => s.state == 'done')
    ? 'active' as const
    : 'pending' as const

// The steps as lines an agent reads out, in the order they happen: what is
// left to wait for is always the tail of the list.
export let reading = (steps: Step[]) =>
  steps.map((s) =>
    `${
      s.state == 'done' ? '✓' : s.state == 'error' ? '✗' : '…'
    } ${s.step}: ${s.said}`
  ).join('\n')

// ── Domains a person buys (@yaks/domains) ─────────────────────────────────

export let NEEDS_REGISTRAR =
  'the platform has no Cloudflare token to register domains with ' +
  '(CF_REGISTRAR_TOKEN: Registrar, and Zone and DNS edit on the account) — ' +
  'domain_attach still serves a domain the person already owns'

/** The platform's registry: Cloudflare Registrar on its account, or one
 * whose every call refuses, saying which credential is missing. */
let registrar = (env: Env) =>
  env.CF_ACCOUNT && env.CF_REGISTRAR_TOKEN
    ? {
      CF_ACCOUNT: env.CF_ACCOUNT,
      WORKERS_API: env.WORKERS_API,
      token: env.CF_REGISTRAR_TOKEN,
    }
    : null

export let registrationOf = (env: Env, name: string) => {
  let r = registrar(env)
  return r ? current(r, name) : Promise.resolve(null)
}

export let renewalPrice = (env: Env, name: string) => {
  let r = registrar(env)
  if (!r) throw new CallError('unavailable', NEEDS_REGISTRAR)
  return renewalQuote(r, name)
}

export let registryOf = (env: Env): Registry => {
  let r = registrar(env)
  if (r) return registry(r)
  let refuse = () =>
    Promise.reject(new CallError('unavailable', NEEDS_REGISTRAR))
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
  env: Env,
  query: string,
): Promise<DomainOffer[]> => (await find(registryOf(env), query)).map(offered)

/** Available domains made from the space's name and its main apps' names
 * (its front page first), priced live in one registrar check. */
export let domainSuggestions = async (
  env: Env,
  dir: Directory,
  space: Space,
): Promise<DomainOffer[]> => {
  let apps = (await dir.apps(space)).filter((a) => !a.trashed)
    .sort((a, b) => Number(!!b.home) - Number(!!a.home)).slice(0, 2)
  let words = [space.title, space.slug, ...apps.map((a) => a.title || a.slug)]
  return (await suggest(registryOf(env), words)).map(offered)
}

/** The suggestions last read for each space, kept in this place's cache so
 * a page shows them at once while fresh ones are read. None where no deploy
 * is named, as in a test kernel, or no cache is. */
export let keptSuggestions = () => {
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
  env: Env,
  purchase: Purchase,
  terms: RenewalTerms,
) => {
  let current = await registrationOf(env, purchase.order.name)
    .catch((e) => report(e, 'read domain registration', purchase.order.name))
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
  let minimum = quote && due ? (await plans(env)).minimum?.(CURRENCY) ?? 0 : 0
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

export let included = (space: Space) =>
  paid(space.tier) || !ceilings(space.tier ?? null, space)

// Where a domain's setup stands, as its row on the Domains page says it:
// each step, and until it serves, the records to add where its DNS is
// managed, each marked once it has arrived; its mail's too, until every one
// has. What domain_status reads out to an agent, as fields.
let statusOf = async (
  env: Env,
  host: Hostname,
): Promise<Partial<Domain>> => {
  if (host.trashed) return {}
  let [custom, mail] = await Promise.all([
    customOf(env, host.name)
      .catch((e) => report(e, 'read domain provisioning', host.name)),
    host.mail ? readMail(env, host.mail) : null,
  ])
  if (!custom) {
    return { dns: 'Status unavailable', certificate: 'Status unavailable' }
  }
  let how = steps(custom, vouchedFor(host))
  let said = (step: Step['step']) =>
    sentence(how.find((s) => s.step == step)!.said)
  let done = (step: Step['step']) =>
    how.find((s) => s.step == step)!.state == 'done'
  let stage = stageOf(how)
  let wrong = how.find((s) => s.state == 'error')
  let web = stage == 'active'
    ? []
    : records(host.name, env, challenge(host, custom)).map((r) => ({
      ...r,
      arrived: done(r.type == 'TXT' ? 'ownership' : 'dns'),
    }))
  let mailed = mail && !ready(mail)
    ? mail.records.map((r) => ({ ...r, mail: true }))
    : []
  let unmailed = mail && !ready(mail) && !mail.records.length && host.mail
    ? mail.failed
      ? `Mail at ${host.mail.name} could not be set up yet: ${
        sentence(mail.failed)
      }`
      : `Mail at ${host.mail.name} is being set up; the records it needs appear here when they are ready.`
    : null
  return {
    stage,
    ownership: said('ownership'),
    dns: said('dns'),
    certificate: said('certificate'),
    ...web.length || mailed.length ? { records: [...web, ...mailed] } : {},
    ...wrong ? { problem: sentence(wrong.said) } : {},
    ...stage != 'active' && apex(host.name) ? { hint: APEX_WAYS } : {},
    ...unmailed ? { mail: unmailed } : {},
  }
}

/** Advance the setup of each domain of `space` that is not serving yet, as
 * domain_status does: ownership checked against its TXT record, and the
 * stage Cloudflare is at kept. What the Domains page asks while one waits. */
export let checkDomains = async (env: Env, dir: Directory, space: Space) => {
  let waiting = (await dir.hosts(space))
    .filter((h) => !h.trashed && h.serves && h.stage != 'active')
  await Promise.all(waiting.map(async (row) => {
    let custom = await customOf(env, row.name)
    await refresh(env, row, custom)
  }))
}

let asDomain = async (
  env: Env,
  space: Space,
  apps: DomainApp[],
  host: Hostname | undefined,
  purchase: Purchase | undefined,
  terms: RenewalTerms,
): Promise<Domain> => {
  let view = domainDetails(
    host?.name ?? purchase!.order.name,
    host,
    purchase,
    space.eid,
    apps,
    included(space),
  )
  if (!host && !purchase?.registered) return view
  let [how, when] = await Promise.all([
    host ? statusOf(env, host) : {},
    purchase?.registered
      ? renewalOf(env, purchase, terms)
      : { renewal: 'Renewal managed by your registrar.' },
  ])
  return {
    ...view,
    ...how,
    ...when,
    chosen: terms.credit > 0 && !!purchase?.registered &&
      purchase.eid == terms.choice?.eid,
    canChoose: terms.credit > 0 && !!purchase?.registered &&
      purchase.eid != terms.choice?.eid,
  }
}

export let ownedDomains = async (
  env: Env,
  dir: Directory,
  space: Space,
  apps: DomainApp[],
) => {
  let [hosts, orders] = await Promise.all([
    dir.hosts(space),
    dir.domainOrders(space),
  ])
  let terms = await choiceOf(env, space, orders)
  return await Promise.all(
    listings(hosts, orders)
      .map(({ hostname, purchase }) =>
        asDomain(env, space, apps, hostname, purchase, terms)
      ),
  )
}

export let billedDomains = async (
  env: Env,
  dir: Directory,
  space: Space,
  at: Parameters<Directory['domainOrders']>[0] = space,
): Promise<Domain[]> => {
  let orders = await dir.domainOrders(at)
  let terms = await choiceOf(env, space, orders)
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
  env: Env,
  dir: Directory,
  space: Space,
  who: Who,
  name: string,
  destination: string,
) => {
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
  if (aim && aim != host.serves && !included(space)) {
    throw new CallError(
      'not_included',
      'Attaching a domain comes with the Plus plan.',
    )
  }
  if (aim != host.serves) {
    let at = { ...host, serves: aim }
    await dir.apply({
      entities: [
        ...await unveiled(env, at),
        ...pointed(space.eid, host, aim, hosts),
      ],
    }, vouched(who))
    host = { ...at, to: null }
  }
  let orders = await dir.domainOrders(space)
  let purchase = orders.find((r) => r.order.name == name && r.registered)
  let terms = await choiceOf(env, space, orders)
  return {
    domain: await asDomain(
      env,
      space,
      available,
      host,
      purchase,
      terms,
    ),
    apps: available,
  }
}
