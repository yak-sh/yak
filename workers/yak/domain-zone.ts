// A domain connected by its nameservers (@yaks/domains/zone), wired to this
// platform: its zones are Cloudflare's on the platform's account
// (@yaks/cloudflare/zones, CF_REGISTRAR_TOKEN), its graph the directory, and
// a name whose DNS is ours is attached the way a bought one is, since the
// platform writes every record either one needs.
import { afresh, type Recall } from '@yaks/api/recall'
import type { Bundle } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { pause } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import { provider } from '@yaks/cloudflare/zones'
import type { Rec } from '@yaks/domains'
import type { Mail } from '@yaks/domains/attach'
import {
  type Glanced,
  glanced,
  said,
  sentence,
  type SettlePorts,
  unzoned,
  zoneAt,
  type Zones,
} from '@yaks/domains/zone'
import { caught } from '@yaks/workerd/defects'
import { apex as hostApex } from '@yaks/platform/host'
import type { MailDomain } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { type Host, hostsAt, stamp } from './directory.ts'
import { meta } from './speaks.ts'
import { unveiled } from './newcomer.ts'
import { certificateRecords, certified } from '@yaks/cloudflare/hostnames'
import {
  byTxt,
  customOf,
  lookup,
  provision,
  records,
  unsetSetting,
} from './domains.ts'
import { placed, readMail, setUp } from './domain-mail.ts'

type Graph = SettlePorts['graph']

export let NEEDS_ZONES =
  'Connecting a domain by its nameservers is not available on this platform ' +
  'yet. domain_attach still serves a name below a domain, such as its www, ' +
  'for an owner who adds its records.'

/** The platform's zones, or ones whose every call refuses, saying which
 * credential is missing. */
export let zonesOf = (env: Env): Zones => {
  if (env.CF_ACCOUNT && env.CF_REGISTRAR_TOKEN) {
    return provider({
      account: env.CF_ACCOUNT,
      token: env.CF_REGISTRAR_TOKEN,
      api: env.HOSTNAMES_API,
    }, (ms) => pause(ms, env.CLOCK))
  }
  let refuse = () =>
    Promise.reject(unsetSetting('CF_REGISTRAR_TOKEN', NEEDS_ZONES))
  return {
    standing: refuse,
    make: refuse,
    remove: refuse,
    scan: refuse,
    list: refuse,
    write: refuse,
    unwrite: refuse,
  }
}

/** The directory, read and written as the platform. */
export let graphOf = (env: Env): Graph => ({
  read: (q) => meta(env).query(q as never),
  apply: (entities) => stamp(env, { entities }),
})

let idOf = (v: unknown): string | undefined =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid ?? undefined

// The records a zone holds for a hostname of ours: its site, its proof of
// ownership and its mail.
let given = (
  env: Env,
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
  ...mail.records.map((r): Rec => ({
    type: r.type,
    name: r.name,
    content: r.value,
    ...r.priority == null ? {} : { priority: r.priority },
  })),
]

/** A name whose DNS is ours attached to its place, and every record that
 * takes: a `hostname` row and its custom hostname, marked verified since we
 * hold its DNS, and its mail. A `www` name takes no mail. */
export let attachOwned =
  (env: Env, graph: Graph) =>
  async (name: string, serves: string | undefined, space: string) => {
    let at = new Date().toISOString()
    let [held] = await graph.read(line`.hostname.name=${name}`)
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
    let had = held?.mail_domain as MailDomain | undefined
    let mail = had ??
      (name.startsWith('www.') ? undefined : await placed(env, name))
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
        ...mail ? { mail_domain: mail } : {},
      }])
    }
    let custom = await customOf(env, name) ?? await provision(env, name)
    let verification = custom.ownership_verification ?? {}
    // Holding its DNS shows the domain is theirs, as a record does, so a
    // preview rebuilt from its site lifts in the same write.
    let lifted = await unveiled(
      env,
      { name, serves: serves ?? null },
      graph.read,
    )
    await graph.apply([...lifted, {
      entity: { eid },
      hostname: { verification, at },
      verified: { at },
      ...held && mail && !had ? { mail_domain: mail } : {},
    }])
    let m = mail ? await setUp(env, mail) : { records: [] }
    return given(env, name, verification, m)
  }

// While a name of a connected domain still shows its old site, it is pointed
// here only once its certificate is issued (@yaks/domains/zone `settled`), so
// it is validated by TXT. One that shows nothing is pointed here at once, and
// validated over HTTP, as `refresh` (./domains.ts) would ask for it too.
let attachMoving = (env: Env, graph: Graph) =>
async (
  name: string,
  serves: string | undefined,
  space: string,
  showing: boolean,
) => {
  let needed = await attachOwned(env, graph)(name, serves, space)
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

// What one look at a URL gets, its redirect unfollowed, or null for none.
let got = async (env: Env, url: string) => {
  try {
    let r = await (env.SITE_FETCH ?? fetch)(url, {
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
  env: Env,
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
  answers: async (url) => ((await got(env, url))?.status ?? 500) < 500,
  sends: async (url) => {
    let r = await got(env, url)
    return r && r.status >= 300 && r.status < 400
      ? r.headers.get('location')
      : null
  },
})

/** Everything a connected domain is prepared, looked at and kept through. */
export let zonePorts = (env: Env, graph?: Graph): SettlePorts => ({
  ...connecting(env, graph),
  zones: zonesOf(env),
  resolve: (name, type) => lookup(env, name, type),
})

/** The zone made for `space` that `name` is in, and whether another name still
 * uses it (@yaks/domains/zone `zoneAt`), or null where there is none. */
export let zoneHeld = async (env: Env, space: string, name: string) => {
  if (!env.CF_REGISTRAR_TOKEN) return null
  return await zoneAt(graphOf(env), { name, space })
}

/** Take a hostname out of the zone made for `space`, as it is released for
 * good, and the zone too once no other name uses it (@yaks/domains/zone
 * `unzoned`). It reads the mail domain's records, so it runs before the mail
 * domain is removed. A platform with no zones has none. */
export let releaseZone = async (env: Env, space: string, h: Host) => {
  if (!env.CF_REGISTRAR_TOKEN) return null
  let mail = h.mail ? await readMail(env, h.mail) : { records: [] }
  return await unzoned({ zones: zonesOf(env), graph: graphOf(env) }, {
    name: h.name,
    space,
    records: given(env, h.name, h.verification, mail),
  })
}

/** Remove the zone made for `space` for the domain `name`, whichever names use
 * it, as the space is erased. */
export let dropZone = async (env: Env, space: string, name: string) => {
  if (!env.CF_REGISTRAR_TOKEN) return
  await unzoned({ zones: zonesOf(env), graph: graphOf(env) }, {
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
  env: Env,
  space: string,
  recall: Recall = afresh,
): Promise<Map<string, Glanced>> => {
  let rows = await graphOf(env).read(
    line`.domain_zone.space=${space}&!trashed`,
  )
  let ports = {
    zones: zonesOf(env),
    resolve: (name: string, type: Parameters<SettlePorts['resolve']>[1]) =>
      lookup(env, name, type),
  }
  return new Map(
    await Promise.all(rows.map(async (b) => {
      let domain = (b.domain_zone as { name: string }).name
      let glance = await recall(
        `glance:${domain}`,
        () =>
          glanced(ports, domain).catch((e): Glanced => {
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
