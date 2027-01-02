import type { Kind } from '@yaks/dashboard/confirm-kind'
import {
  type Audit,
  dnsApply,
  dnsAudit,
  dnsLines,
  dnsWarnings,
} from '@yaks/domains/dns'
import { dnsZone } from '@yaks/domains/dns-tool'
import { managePath } from '@yaks/platform/routes'
// A domain connected by its nameservers (@yaks/domains/zone), wired to this
// platform: new customer zones are isolated in Cloudflare tenant accounts,
// with the account recorded on the directory claim. The platform account
// still serves its own zones, registered domains, and existing claims.
// A name whose DNS is ours is attached the way a bought one is, since the
// platform writes every record either one needs.
import { sentOnce } from '@yaks/outside/http'
import { afresh, type Recall } from '@yaks/api/recall'
import type { Bundle } from '@yaks/graph'
import { type Line, line, sub } from '@yaks/query'
import { pause } from '@yaks/fp'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { provider } from '@yaks/cloudflare/zones'
import { provider as bunny } from '@yaks/bunny/zones'
import {
  atPorkbun,
  NAMESERVERS,
  type Porkbun,
  provider as porkbun,
  Refused,
  remedy,
} from '@yaks/porkbun/zones'
import { type Ledger, theirs } from '@yaks/domains/theirs'
import type { Their } from '@yaks/domains/attach'
import type { DomainAccount } from '@yaks/domains/pages'
import { caught, observer } from '@yaks/workerd/defects'
import { provisionAccount, type Tenant } from '@yaks/cloudflare/tenant'
import { derivedEid } from '@yaks/graph/identity'
import type { Rec } from '@yaks/domains'
import type { Mail } from '@yaks/domains/attach'
import { published, recOf } from '@yaks/domains/mail'
import { rdap, type Registry } from '@yaks/domains/rdap'
import { withPolicy } from '@yaks/mail/domains'
import type { DomainRecord } from '@yaks/host/senders'
import { platformSpace } from '@yaks/platform/names'
import {
  type Glanced,
  glanced,
  said,
  sentence,
  type SettlePorts,
  type Unzoned,
  unzoned,
  zoneAt,
  type Zones,
} from '@yaks/domains/zone'
import { apex as hostApex } from '@yaks/platform/host'
import type { MailDomain, Space } from '@yaks/platform/directory-types'
import type { DomainsHost } from './domains-host.ts'
import type { Directory, Host } from '@yaks/platform/directory-client'
import { walkTo } from '@yaks/platform/platform-helpers'
import { hostsAt } from './directory.ts'
import { unveiled } from './preview-lift.ts'
import { certificateRecords, certified } from '@yaks/cloudflare/hostnames'
import {
  byTxt,
  customOf,
  lookup,
  provision,
  records,
  redirectsOf,
  unsetSetting,
} from './domains.ts'

type Graph = SettlePorts['graph']

// How a bare name's certificate stands at the host that sends it on.
type Certificate = { record?: Rec | null; ready?: string | null }

export let NEEDS_ZONES: RefusalText = refusalWords(
  'Connecting a domain by its nameservers is not available on this platform ' +
    'yet. ',
  commandRef('domain_attach'),
  ' still serves a name below a domain, such as its www, ' +
    'for an owner who adds its records.',
)

let tenantOf = (env: DomainsHost): Tenant | undefined =>
  env.CF_TENANT_UNIT && env.CF_TENANT_TOKEN
    ? {
      unit: env.CF_TENANT_UNIT,
      token: env.CF_TENANT_TOKEN,
      api: env.HOSTNAMES_API,
    }
    : undefined

let listOf = (setting?: string): string[] =>
  (setting ?? '').split(',').map((s) => s.trim()).filter(Boolean)

// What a domain's registry says of it. One that does not answer leaves DNS to
// say whether the domain has switched.
let registryAt = (env: DomainsHost): Registry => {
  let ask = rdap((url, init) => globalThis.fetch(url, init), env.RDAP_LIST, {
    observe: observer(),
    clock: env.CLOCK,
  })
  return (domain) =>
    ask(domain).catch((e) => {
      caught(e, { request: 'ask a registry which nameservers a domain has' })
      return undefined
    })
}

/** The zones at Bunny, whose bare names are sent on by a host of ours, since
 * Cloudflare refuses a hostname another provider flattens. */
let bunnyZones = async (env: DomainsHost): Promise<Zones> => {
  let key = await env.bunnyKey()
  let [first, second] = listOf(env.DNS_NAMESERVERS)
  let redirects = redirectsOf(env)
  if (!key) throw unsetSetting('BUNNY_DNS_KEY', NEEDS_ZONES)
  if (!first || !second) throw unsetSetting('DNS_NAMESERVERS', NEEDS_ZONES)
  if (!redirects.length) throw unsetSetting('REDIRECT_ADDRESSES', NEEDS_ZONES)
  return {
    ...bunny({
      key,
      nameservers: [first, second],
      resolve: (name, type) => lookup(env, name, type),
      registry: registryAt(env),
      soa: env.DNS_CONTACT,
      api: env.BUNNY_API,
      observe: observer(),
      clock: env.CLOCK,
    }),
    redirects: () => Promise.resolve(redirects),
  }
}

// A person's Porkbun account, through the connection `space` holds to it. What
// it refuses that a person can settle is said in words they can follow.
let porkbunAt = (
  env: DomainsHost,
  space: string,
  connection: string,
  domain: string,
): Porkbun => {
  let account = porkbun({
    send: (req) => env.through(space, connection, req),
    resolve: (name, type) => lookup(env, name, type),
    note: `Added by ${hostApex(env)}`,
    observe: observer(),
    clock: env.CLOCK,
  })
  let plainly = (e: unknown): never => {
    let words = e instanceof Refused && remedy(e, domain)
    if (words) throw new CallError('access', words)
    if (
      e instanceof Refused && /^INVALID_API_KEY/.test(e.code) ||
      e instanceof CallError && ['access', 'missing'].includes(e.code)
    ) {
      throw new CallError(
        'access',
        'The connected Porkbun account no longer answers. Connect it again.',
      )
    }
    throw e
  }
  return Object.fromEntries(
    Object.entries(account).map(([name, act]) => [
      name,
      (...args: unknown[]) =>
        (act as (...args: unknown[]) => Promise<unknown>)(...args)
          .catch(plainly),
    ]),
  ) as unknown as Porkbun
}

/** A domain's zone in its owner's own Porkbun account, held to what they agree
 * to (@yaks/domains/theirs). */
let theirZones = (
  env: DomainsHost,
  graph: Graph,
  domain: string,
  account: Porkbun,
): Zones => {
  let redirects = redirectsOf(env)
  if (!redirects.length) throw unsetSetting('REDIRECT_ADDRESSES', NEEDS_ZONES)
  let row = async () =>
    (await graph.read(line`.domain_zone.name=${domain}&?trashed`))[0]
  return {
    ...theirs(account, {
      read: async () => ((await row())?.domain_zone ?? {}) as Ledger,
      keep: async (next) => {
        let at = await row()
        if (at) {
          await graph.apply([{ entity: at.entity, domain_zone: next }])
        }
      },
    }),
    // Where DNS says a claimed domain is still there, a page draws it without
    // asking Porkbun, and one still serving outlives the key. DNS can answer
    // the nameservers from before a move for a day, so any other answer is
    // checked with the registry.
    standing: async (name) => {
      let reply = await lookup(env, name, 'NS')
      return {
        id: name,
        active: atPorkbun(
          (reply.Answer ?? []).filter((r) => r.type == 2).map((r) => r.data),
        ) || await account.delegated(name).catch((e) => {
          // One not registered there, or whose key is gone, has only DNS.
          if (!(e instanceof CallError || e instanceof Refused)) {
            caught(e, { request: 'ask which nameservers a domain has' })
          }
          return false
        }),
        nameservers: NAMESERVERS,
        theirs: true,
      }
    },
    editor: account,
    redirects: () => Promise.resolve(redirects),
  }
}

/** The account of a domain's owner that yaks.app can set it up in: whether its
 * DNS is there, and through which of `space`'s connections it is reached. Null
 * for a domain that neither uses Porkbun's DNS nor is in a connected account. */
export let theirAccount = async (
  env: DomainsHost,
  graph: Graph,
  space: Space,
  domain: string,
): Promise<Their | null> => {
  // Until a host of ours can send a bare name on, there is nothing to offer.
  if (!redirectsOf(env).length) return null
  let [reply, connections] = await Promise.all([
    lookup(env, domain, 'NS'),
    env.accounts(space.eid, 'porkbun'),
  ])
  let seen = atPorkbun(
    (reply.Answer ?? []).filter((r) => r.type == 2).map((r) => r.data),
  )
  let none = seen
    ? { title: 'Porkbun', here: seen, connect: env.connectAt(space, 'porkbun') }
    : null
  let problem: string | undefined
  for (let connection of connections) {
    let account = porkbunAt(env, space.eid, connection, domain)
    try {
      let owned = await account.owned(domain)
      if (!owned) continue
      // Nameservers changed there lately may not be what DNS answers yet.
      let here = seen ||
        owned.open && owned.registered && await account.delegated(domain)
      let who = await account.who()
      let may = (scope: string) =>
        who.scopes.includes('full') || who.scopes.includes(scope)
      let shut = (code: string) => remedy(new Refused('', 0, code), domain)
      return {
        title: 'Porkbun',
        here,
        connect: env.connectAt(space, 'porkbun'),
        account: who.account,
        where: { provider: 'porkbun', connection },
        ...!owned.open
          ? { problem: shut('API_ACCESS_DISABLED') }
          : !may(here ? 'dns' : 'domains')
          ? { problem: shut('INSUFFICIENT_SCOPE') }
          : {
            ...here ? { zones: theirZones(env, graph, domain, account) } : {},
            ...here && listOf(env.DNS_NAMESERVERS).length
              ? { ours: { provider: 'bunny', zones: () => bunnyZones(env) } }
              : {},
            // A key for DNS alone sets the domain up here, and cannot change
            // its nameservers: that is said where they are asked for.
            ...!owned.registered
              ? {}
              : may('domains')
              ? { point: (ns: string[]) => account.point(domain, ns) }
              : { problem: shut('INSUFFICIENT_SCOPE') },
          },
      }
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      problem = e.message
    }
  }
  return none && { ...none, ...problem ? { problem } : {} }
}

/** The accounts at a registrar `space` connected, and the domains in each. One
 * that no longer answers is left out: its connection says why. */
export let accountDomains = async (
  env: DomainsHost,
  space: Pick<Space, 'eid'>,
): Promise<DomainAccount[]> => {
  if (!redirectsOf(env).length) return []
  let held = await env.accounts(space.eid, 'porkbun')
  return (await Promise.all(held.map(async (connection) => {
    try {
      let at = porkbunAt(env, space.eid, connection, 'the domain')
      let [{ account }, domains] = await Promise.all([at.who(), at.domains()])
      return [{
        title: 'Porkbun',
        account,
        domains: domains.sort((a, b) => a.localeCompare(b))
          .map((name) => ({ name })),
      }]
    } catch (e) {
      if (!(e instanceof CallError)) {
        caught(e, { request: 'list a connected account’s domains' })
      }
      return []
    }
  }))).flat()
}

let platformZones = (env: DomainsHost) =>
  env.CF_ACCOUNT && env.CF_REGISTRAR_TOKEN
    ? zonesIn(env, env.CF_ACCOUNT, env.CF_REGISTRAR_TOKEN)
    : undefined

let zonesIn = (env: DomainsHost, account: string, token: string): Zones =>
  provider(
    { account, token, api: env.HOSTNAMES_API },
    (ms) => pause(ms, env.CLOCK),
  )

let platformZone = (env: DomainsHost) => {
  let zones = platformZones(env)
  if (!zones) throw unsetSetting('CF_REGISTRAR_TOKEN', NEEDS_ZONES)
  return zones
}

let boughtHere = async (graph: Graph, name: string, space: string) =>
  (await graph.read(
    line`.domain_order.name=${name}&.domain_order.space=${space}&.domain_registered&!domain_refused`,
  )).length > 0

/** Choose a domain's provider from its claim, not its current space: a transfer
 * moves the claim, not the Cloudflare zone or its nameservers. New customer
 * domains get their own managed account, never the platform's account. */
export let zonesOf = (
  env: DomainsHost,
  space: string,
  name: string,
  graph: Graph = graphOf(env),
  owned = false,
): Zones => {
  let claim = async () => {
    let [row] = await graph.read(line`.domain_zone.name=${name}&?trashed`)
    return row?.domain_zone as
      | {
        space: unknown
        account?: string
        provider?: string
        connection?: unknown
      }
      | undefined
  }
  let account: string | undefined
  let legacy = false
  let found: Promise<Zones | undefined> | undefined
  let find = () =>
    found ??= (async () => {
      let row = await claim()
      if (row && idOf(row.space) != space) {
        throw new CallError(
          'conflict',
          `${name} is already connected in another space`,
        )
      }
      if (row?.provider == 'bunny') return await bunnyZones(env)
      if (row?.provider == 'porkbun') {
        let account = porkbunAt(env, space, idOf(row.connection) ?? '', name)
        return theirZones(env, graph, name, account)
      }
      if (row?.provider) {
        throw new Error(`no DNS provider here is called ${row.provider}`)
      }
      account = row?.account
      if (account) return managed(account)
      if (owned || await boughtHere(graph, name, space)) {
        return platformZone(env)
      }
      if (row) {
        legacy = true
        return platformZone(env)
      }
      // A new claim's provider is settled by `prepare`; one that lacks its
      // settings refuses here, before anything is written.
      if (env.DOMAIN_DNS == 'bunny') await bunnyZones(env)
      else if (!tenantOf(env)) throw new CallError('unavailable', NEEDS_ZONES)
    })()
  let managed = (id: string) => {
    if (id == env.CF_ACCOUNT) {
      throw new Error('cloudflare: tenant account is the platform account')
    }
    if (!env.CF_TENANT_TOKEN) throw unsetSetting('CF_TENANT_TOKEN', NEEDS_ZONES)
    return zonesIn(env, id, env.CF_TENANT_TOKEN)
  }
  let ready = async (): Promise<Zones> => {
    let zones = await find()
    if (!zones) throw new Error('cloudflare: domain has no zone account')
    return zones
  }
  return {
    // With no claim, the zones already held are read only to detect conflicts:
    // one no claim names, as our own domains' are, is nobody's to connect.
    standing: async (name) => {
      let zones = await find()
      if (zones) return await zones.standing(name)
      let had = await platformZones(env)?.standing(name)
      return had || env.DOMAIN_DNS != 'bunny'
        ? had
        : await (await bunnyZones(env)).standing(name)
    },
    prepare: async () => {
      if (await find()) return account ? { account } : undefined
      if (env.DOMAIN_DNS == 'bunny') {
        found = bunnyZones(env)
        return { provider: 'bunny' }
      }
      let t = tenantOf(env)!
      // A separate account per domain keeps it isolated even after transfer.
      let key = derivedEid(`cloudflare tenant ${t.unit} ${space} ${name}`)
      let label = `yaks.app domain ${key}`
      account = await provisionAccount(t, label, key)
      found = Promise.resolve(managed(account))
      return { account }
    },
    redirects: async () => await (await find())?.redirects?.(),
    make: async (name) => {
      let zones = await ready()
      if (legacy) {
        throw new CallError(
          'unavailable',
          'The original Cloudflare zone is missing. Retry to connect this domain again.',
        )
      }
      return await zones.make(name)
    },
    remove: async (id) => (await ready()).remove(id),
    editor: {
      list: async (id) => (await ready()).list(id),
      write: async (id, records) => {
        let z = await ready()
        await (z.editor ?? z).write(id, records)
      },
      unwrite: async (id, records) => {
        let z = await ready()
        await (z.editor ?? z).unwrite(id, records)
      },
    },
    scan: async (id) => (await ready()).scan(id),
    list: async (id) => (await ready()).list(id),
    write: async (id, records) => (await ready()).write(id, records),
    unwrite: async (id, records) => (await ready()).unwrite(id, records),
    leave: async (id, name) => await (await ready()).leave?.(id, name),
  }
}

/** The directory, read and written as the platform. */
export let graphOf = (env: DomainsHost): Graph => ({
  read: (q) => env.read(q as Line),
  apply: (entities) => env.stamp({ entities }),
})

let idOf = (v: unknown): string | undefined =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid ?? undefined

let mailRecords = (mail: Pick<Mail, 'records'>): Rec[] =>
  mail.records.map(recOf)

// The records a zone holds for a hostname of ours: its site, its proof of
// ownership and its mail.
let given = (
  env: DomainsHost,
  name: string,
  verification: Host['verification'],
  mail: Pick<Mail, 'records'>,
): Rec[] => [
  ...records(name, env, verification).map((r): Rec => ({
    type: r.type,
    name: r.name,
    content: r.value,
    ...r.type == 'CNAME' ? { proxied: false } : {},
  })),
  ...mailRecords(mail),
]

/** Attaches a name whose DNS is ours, answering the records it takes. */
export type AttachOwned = (
  name: string,
  serves: string | undefined,
  space: string,
  method?: 'http' | 'txt',
) => Promise<Rec[]>

/** A name whose DNS is ours attached to its place, and every record that
 * takes: a `hostname` row and its custom hostname, marked verified since we
 * hold its DNS, and the records of the email turned on for it. */
export let attachOwned =
  (env: DomainsHost, graph: Graph): AttachOwned =>
  async (
    name: string,
    serves: string | undefined,
    space: string,
    method: 'http' | 'txt' = 'http',
  ) => {
    let at = new Date().toISOString()
    let [held] = await graph.read(line`.hostname.name=${name}&?mail_domain`)
    let row = held?.hostname as
      | { serves?: unknown; space?: unknown }
      | undefined
    if (
      row &&
      (row.space ? idOf(row.space) != space : idOf(row.serves) != serves)
    ) {
      throw new Error(`${name} is already held by another space`)
    }
    let eid = held?.entity.eid ?? crypto.randomUUID()
    let mail = held?.mail_domain as MailDomain | undefined
    if (!held) {
      await graph.apply([{
        entity: { eid },
        hostname: {
          name,
          space,
          ...serves ? { serves } : {},
          stage: 'pending',
          verification: {},
          at,
        },
      }])
    }
    let custom = await customOf(env, name) ?? await provision(env, name, method)
    let verification = custom.ownership_verification ?? {}
    // Holding its DNS shows the domain is theirs, as a record does, so a
    // preview rebuilt from its site lifts in the same write.
    let lifted = await unveiled(
      graph.read,
      { name, serves: serves ?? null },
    )
    await graph.apply([...lifted, {
      entity: { eid },
      hostname: { verification, at },
      verified: { at },
    }])
    let m = mail ? await env.mail.setUp(mail) : { records: [] }
    return given(env, name, verification, m)
  }

// A name of a connected domain that a host of ours sends on: shown to be its
// owner's, since we hold its DNS, which puts it on that host's list
// (./redirects.ts), with the record its certificate there needs and those of
// the email turned on for it. Cloudflare is asked for no hostname, since the
// name never reaches it.
let holding =
  (env: DomainsHost, graph: Graph) =>
  async (name: string, serves: string | undefined, space: string) => {
    let [held] = await graph.read(
      line`.hostname.name=${name}&?mail_domain&?redirect_certificate`,
    )
    let row = held?.hostname as
      | { space?: unknown; serves?: unknown }
      | undefined
    if (
      !row ||
      (row.space ? idOf(row.space) != space : idOf(row.serves) != serves)
    ) {
      throw new Error(`${name} is not held by the space its zone was made for`)
    }
    let mail = held.mail_domain as MailDomain | undefined
    let at = new Date().toISOString()
    let lifted = await unveiled(graph.read, { name, serves: serves ?? null })
    await graph.apply([...lifted, {
      entity: { eid: held.entity.eid },
      verified: { at },
    }])
    let certificate = (held.redirect_certificate ?? {}) as Certificate
    return {
      records: [
        ...certificate.record ? [certificate.record] : [],
        ...mail ? mailRecords(await env.mail.setUp(mail)) : [],
      ],
      ready: !!certificate.ready,
    }
  }

// While a name of a connected domain still shows its old site, it is pointed
// here only once its certificate is issued (@yaks/domains/zone `settled`), so
// it is validated by TXT. One that shows nothing is pointed here at once, and
// validated over HTTP, as `refresh` (./domains.ts) would ask for it too.
let attachMoving = (env: DomainsHost, graph: Graph) =>
async (
  name: string,
  serves: string | undefined,
  space: string,
  showing: boolean,
) => {
  let needed = await attachOwned(env, graph)(
    name,
    serves,
    space,
    showing ? 'txt' : 'http',
  )
  if (!showing) return needed
  let custom = await byTxt(env, name)
  return [
    ...needed.filter((r) =>
      r.type != 'CNAME' || r.name != name || certified(custom)
    ),
    // A type in capitals, as a zone lists it.
    ...certificateRecords(custom).map((r): Rec => ({
      type: r.type.toUpperCase(),
      name: r.name,
      content: r.value,
    })),
  ]
}

// What one look at a URL gets, its redirect unfollowed, or null for none. The
// address is a customer's, so how it fares is no outage of ours to observe.
let got = async (env: DomainsHost, url: string) => {
  try {
    let r = await sentOnce('site check', env.SITE_FETCH ?? fetch)(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    })
    await r.body?.cancel()
    return r
  } catch {
    return null
  }
}

/** What looking after a connected domain reaches here, beside its zones and
 * DNS: the graph, the origin a site record points at, the hostnames at a
 * domain, attaching one, and whether a site answers. */
export let connecting = (
  env: DomainsHost,
  graph: Graph = graphOf(env),
): Omit<SettlePorts, 'zones' | 'resolve'> => ({
  graph,
  origin: `origin.saas.${hostApex(env)}`,
  // Only the names `space` holds: its zone is not written for whoever has
  // attached a name of the domain since.
  hosts: async (domain, space) =>
    (await graph.read(
      line`.hostname.name=${[domain, `www.${domain}`]}&${
        sub(hostsAt(line`=${space}`))
      }&?verified&?trashed`,
    ))
      .filter((b: Bundle) => b.hostname && !b.trashed)
      .map((b) => {
        let h = b.hostname as {
          name: string
          serves?: unknown
          to?: string | null
          stage?: string | null
          verification?: { value?: string } | null
        }
        return {
          eid: b.entity.eid,
          name: h.name,
          serves: idOf(h.serves) ?? null,
          to: h.to ?? null,
          stage: h.stage,
          verification: h.verification,
          verified: b.verified,
        }
      })
      // The bare name first.
      .sort((a, b) => a.name.length - b.name.length),
  attach: attachMoving(env, graph),
  hold: holding(env, graph),
  answers: async (url) => ((await got(env, url))?.status ?? 500) < 500,
  sends: async (url) => {
    let r = await got(env, url)
    return r && r.status >= 300 && r.status < 400
      ? r.headers.get('location')
      : null
  },
})

/** Everything a connected domain is prepared, looked at and kept through. */
export let zonePorts = (
  env: DomainsHost,
  graph: Graph,
  space: string,
  name: string,
): SettlePorts => ({
  ...connecting(env, graph),
  zones: zonesOf(env, space, name, graph),
  resolve: (name, type) => lookup(env, name, type),
})

/** Write the records the mail provider answered late for the mail domain `name`,
 * where the hostname it is of has its DNS here. */
export let publishMail = async (
  env: DomainsHost,
  name: string,
  records: DomainRecord[],
): Promise<void> => {
  let dir = env.directory()
  let at = await dir.serves(name) ??
    (name.startsWith('mail.') ? await dir.serves(name.slice(5)) : null)
  let mail = at?.host.mail
  if (!at || mail?.name != name || at.space.trashed) return
  let graph = graphOf(env), space = at.space
  await published(
    {
      graph,
      zones: (domain) =>
        zonesOf(env, space.eid, domain, graph, platformSpace(space)),
    },
    { host: at.host.name, space: space.eid, mail },
    withPolicy(mail, records),
  )
}

/** The zone made for `space` that `name` is in, and whether another name still
 * uses it (@yaks/domains/zone `zoneAt`), or null where there is none. */
export let zoneHeld = async (
  env: DomainsHost,
  space: string,
  name: string,
): Promise<Awaited<ReturnType<typeof zoneAt>>> => {
  return await zoneAt(graphOf(env), { name, space })
}

/** Take a hostname out of the zone made for `space`, as it is released for
 * good, and the zone too once no other name uses it (@yaks/domains/zone
 * `unzoned`). It reads the mail domain's records, so it runs before the mail
 * domain is removed. A platform with no zones has none. */
export let releaseZone = async (
  env: DomainsHost,
  space: string,
  h: Host,
  released?: (eid: string) => void,
): Promise<Unzoned | null> => {
  let at = await zoneHeld(env, space, h.name)
  if (!at) return null
  let mail = h.mail ? await env.mail.read(h.mail) : { records: [] }
  let [sent] = await env.read(
    line`.hostname.name=${h.name}&.redirect_certificate&?trashed`,
  )
  let { record } = (sent?.redirect_certificate ?? {}) as Certificate
  let ports = zonePorts(env, graphOf(env), space, at.domain)
  // A standalone release can commit the zone removal alongside its hostname.
  if (released) {
    ports.graph = {
      ...ports.graph,
      apply: (rows) =>
        Promise.resolve(rows.forEach((row) => released(row.entity.eid))),
    }
  }
  return await unzoned(ports, {
    name: h.name,
    space,
    records: [
      ...given(env, h.name, h.verification, mail),
      ...record ? [record] : [],
      ...redirectsOf(env).map((content): Rec => ({
        type: content.includes(':') ? 'AAAA' : 'A',
        name: h.name,
        content,
      })),
    ],
  })
}

/** Remove the zone made for `space` for the domain `name`, whichever names use
 * it, as the space is erased. */
export let dropZone = async (
  env: DomainsHost,
  space: string,
  name: string,
): Promise<void> => {
  await unzoned(zonePorts(env, graphOf(env), space, name), {
    name,
    space,
    records: [],
    closing: true,
  })
}

/** Each domain `space` connected by its nameservers, at a glance
 * (@yaks/domains/zone `glanced`), by name. One that cannot be read just now
 * is getting ready, and the tracker hears why. */
export let zonedOf = async (
  env: DomainsHost,
  dir: Directory,
  space: Space,
  recall: Recall = afresh,
): Promise<Map<string, Glanced>> => {
  let names = await dir.zoned(walkTo(space.slug, space.eid))
  let ports = {
    graph: graphOf(env),
    resolve: (name: string, type: Parameters<SettlePorts['resolve']>[1]) =>
      lookup(env, name, type),
  }
  return new Map(
    await Promise.all(names.map(async (domain) => {
      let glance = await recall(
        `glance:${space.eid}:${domain}`,
        () =>
          glanced({ ...ports, zones: zonesOf(env, space.eid, domain) }, domain)
            .catch((e): Glanced => {
              if (!(e instanceof CallError)) {
                caught(e, { request: 'glance at a connected domain', domain })
              }
              return {
                stands: 'prepare',
                said: sentence(said('prepare', { domain })),
                nameservers: [],
                email: false,
              }
            }),
      )
      return [domain, glance] as const
    })),
  )
}

/** An exact DNS preview on the owner-only confirmation page. */
export let reviewedDns: Kind<ReviewedDns, DomainsHost> = {
  kind: 'dns',
  change: true,
  find: async (_dir, space, target, env) => {
    if (space.trashed) return null
    let graph = graphOf(env)
    let [row] = await graph.read(line`.entity.eid=${target}&.domain_dns_change`)
    let zone = idOf(
      (row?.domain_dns_change as { zone?: unknown } | undefined)?.zone,
    )
    if (!zone) return null
    let [kept] = await graph.read(
      line`.entity.eid=${zone}&?domain_zone&?domain_order`,
    )
    let name = ((kept?.domain_zone ?? kept?.domain_order) as
      | { name?: string }
      | undefined)?.name
    if (typeof name != 'string') return null
    let at = await dnsZone(
      graph,
      (d) => zonesOf(env, space.eid, d, graph),
      space.eid,
      name,
    )
    if (!at || at.zone != zone) return null
    let entry = await dnsAudit(graph, zone, target)
    return entry && { at, entry } || null
  },
  typed: ({ at }) => at.domain,
  title: ({ at }) => `Apply DNS changes for ${at.domain}?`,
  until: () => 'The records shown below will be changed.',
  stop: ({ entry }) => entry.done ? 'This DNS change was already applied.' : '',
  lines: (
    _space,
    { entry },
  ) => [...dnsLines(entry.change), ...dnsWarnings(entry.change)],
  press: () => 'Apply DNS changes',
  act: async (env, _dir, space, { at, entry }, who) => {
    await dnsApply({
      ...at,
      apply: (rows) =>
        env.stamp({ entities: rows }, { actor: { by: who.person! } }),
    }, entry.id)
    return `DNS changes applied to ${at.domain}. [Return to Domains](${
      managePath('domains', space.slug)
    }).`
  },
}

type ReviewedDns = {
  at: NonNullable<Awaited<ReturnType<typeof dnsZone>>>
  entry: Audit
}
