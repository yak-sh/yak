/**
 * Bunny DNS as a provider of zones (@yaks/domains/zone `Zones`): a domain's
 * zone found, made under nameserver names of the host's own and removed, and
 * its records listed, written and removed.
 *
 * A zone is named by its domain and a record by its type, name and content, as
 * DNS has them. Bunny's ids for records are looked up at each call, so writing
 * a record that is there does nothing, and so does removing one that is not.
 *
 * bunny.net/docs/api-reference/core/dns-zone
 *
 * @module
 */

import type { Rec } from '@yaks/domains'
import { plain, quoted, type Resolve, unquoted } from '@yaks/domains/doh'
import type { Registry } from '@yaks/domains/rdap'
import { Full, type Held, type Standing, type Zones } from '@yaks/domains/zone'
import type { Options } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'

/** The account zones are made in, and what every zone of it is given. */
export type Account =
  & {
    /** an API key with every DNS zone permission */
    key: string
    /** the two names a domain is pointed at, which lead to Bunny's nameservers */
    nameservers: [string, string]
    /** what DNS answers, which says whether a domain names them */
    resolve: Resolve
    /** what its registry says, asked where DNS does not name them: DNS can answer
     * the nameservers from before a switch for two days */
    registry?: Registry
    /** the contact address each zone gives */
    soa?: string
    api?: string
    fetch?: typeof fetch
  }
  & Pick<Options, 'observe' | 'clock'>

/** A record as Bunny holds it, its `Name` relative to the zone. */
export type Row = {
  Id: number
  Ttl?: number
  Type: number
  Name: string
  Value: string
  Priority?: number
  Weight?: number
  Port?: number
  Flags?: number
  Tag?: string
}

type ZoneRow = {
  Id: number
  Domain: string
  DateCreated: string
  CustomNameserversEnabled: boolean
  Nameserver1: string
  Nameserver2: string
  Records?: Row[] | null
}

/** Bunny's own nameservers, whose addresses a host's own names lead to. */
export let NAMESERVERS: [string, string] = ['kiki.bunny.net', 'coco.bunny.net']

/** What Bunny refused, with its status and its name for the reason. */
export class Refused extends Error {
  override name = 'Refused'
  constructor(message: string, public status: number, public key: string) {
    super(message)
  }
}

// Bunny's number for each type of record a domain is given here.
let TYPES: Record<string, number> = {
  A: 0,
  AAAA: 1,
  CNAME: 2,
  TXT: 3,
  MX: 4,
  ALIAS: 6,
  SRV: 8,
  CAA: 9,
  PTR: 10,
  NS: 12,
  SVCB: 13,
  HTTPS: 14,
  TLSA: 15,
}
let NAMES = new Map(Object.entries(TYPES).map(([name, n]) => [n, name]))

let TTL = 300

/** A record as Bunny takes it, in the zone of `domain`. */
export let rowOf = (r: Rec, domain: string): Omit<Row, 'Id'> => {
  let name = plain(r.name)
  let base = {
    Type: TYPES[r.type],
    ...r.ttl != null ? { Ttl: r.ttl } : {},
    Name: name == domain ? '' : name.slice(0, -domain.length - 1),
  }
  if (base.Type == null || name != domain && !name.endsWith(`.${domain}`)) {
    throw new Error(`bunny: no ${r.type} record at ${name} in ${domain}`)
  }
  if (r.type == 'TXT') return { ...base, Value: unquoted(r.content) }
  if (r.type == 'MX') {
    return { ...base, Value: plain(r.content), Priority: r.priority ?? 0 }
  }
  if (r.type == 'SRV') {
    let [priority, weight, port, target] = r.content.trim().split(/\s+/)
    return {
      ...base,
      Value: plain(target),
      Priority: Number(priority),
      Weight: Number(weight),
      Port: Number(port),
    }
  }
  if (r.type == 'CAA') {
    let [, flags, tag, value] = /^(\d+)\s+(\S+)\s+"?(.*?)"?$/.exec(
      r.content.trim(),
    ) ?? []
    if (!tag) throw new Error(`bunny: not a CAA record: ${r.content}`)
    return { ...base, Value: value, Flags: Number(flags), Tag: tag }
  }
  return {
    ...base,
    Value: ['SVCB', 'HTTPS', 'TLSA'].includes(r.type)
      ? r.content
      : plain(r.content),
  }
}

/** A record of the zone of `domain` as DNS answers it, or undefined for a type
 * only Bunny has. */
export let recOf = (row: Row, domain: string): Rec | undefined => {
  let type = NAMES.get(row.Type)
  if (!type) return undefined
  let name = row.Name ? `${plain(row.Name)}.${domain}` : domain
  let content = type == 'TXT'
    ? quoted(row.Value)
    : type == 'SRV'
    ? `${row.Priority} ${row.Weight} ${row.Port} ${plain(row.Value)}`
    : type == 'CAA'
    ? `${row.Flags} ${row.Tag} "${row.Value}"`
    : ['SVCB', 'HTTPS', 'TLSA'].includes(type)
    ? row.Value
    : plain(row.Value)
  return {
    type,
    name,
    content,
    ...type == 'MX' ? { priority: row.Priority ?? 0 } : {},
    ...row.Ttl != null ? { ttl: row.Ttl } : {},
  }
}

// TTL is metadata, but SRV and MX priorities are DNS record data.
let same = (a: Omit<Row, 'Id'>, b: Omit<Row, 'Id'>): boolean => {
  let of = (r: Omit<Row, 'Id'>) =>
    [
      r.Type,
      plain(r.Name),
      r.Type == TYPES.TXT || r.Type == TYPES.CAA ? r.Value : plain(r.Value),
      ...r.Type == TYPES.SRV ? [r.Priority, r.Weight, r.Port] : [],
      ...r.Type == TYPES.MX ? [r.Priority ?? 0] : [],
      ...r.Type == TYPES.CAA ? [r.Flags, r.Tag] : [],
    ].join(' ')
  return of(a) == of(b)
}

/** The account's zones as @yaks/domains asks for them. */
export let provider = (a: Account): Zones => {
  let ours = a.nameservers.map(plain)
  let ask = async <T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> => {
    let again = method == 'GET' || method == 'DELETE'
    let r = await http(
      {
        service: 'bunny',
        name: `${method} ${path.split(/[/?]/)[1]}`,
        replay: { kind: again ? 'idempotent' : 'never' },
        ...backoff([500, 2_000]),
      },
      (signal) =>
        (a.fetch ?? fetch)(`${a.api ?? 'https://api.bunny.net'}${path}`, {
          method,
          headers: {
            AccessKey: a.key,
            accept: 'application/json',
            ...body ? { 'content-type': 'application/json' } : {},
          },
          ...body ? { body: JSON.stringify(body) } : {},
          signal,
        }),
      { timeout: 15_000, observe: a.observe, clock: a.clock },
    )
    let text = await r.text()
    let read = (() => {
      try {
        return text ? JSON.parse(text) : undefined
      } catch {
        return undefined
      }
    })()
    if (r.ok) return read as T
    throw new Refused(
      `bunny: ${read?.Message || r.status}`,
      r.status,
      read?.ErrorKey ?? '',
    )
  }

  // `search` finds the text anywhere in a name, so nevada.com answers ada.com.
  let find = async (name: string): Promise<ZoneRow | undefined> => {
    for (let page = 1;; page++) {
      let { Items, HasMoreItems } = await ask<
        { Items: ZoneRow[]; HasMoreItems: boolean }
      >(
        'GET',
        `/dnszone?search=${
          encodeURIComponent(name)
        }&view=1&perPage=100&page=${page}`,
      )
      let zone = Items.find((z) => plain(z.Domain) == name)
      if (zone || !HasMoreItems) return zone
    }
  }
  let stood = async (zone: ZoneRow): Promise<Standing> => {
    // One not given our names yet was cut off as it was made.
    let nameservers = zone.CustomNameserversEnabled
      ? [zone.Nameserver1, zone.Nameserver2]
      : []
    let set = nameservers.map(plain)
    let reply = await a.resolve(plain(zone.Domain), 'NS')
    let live = (reply.Answer ?? []).filter((r) => r.type == 2)
      .map((r) => plain(r.data))
    // Bunny's own names lead to the same zone as ours do.
    let here = (ns: string[]) =>
      ns.length > 0 &&
      ns.every((n) => set.includes(n) || NAMESERVERS.includes(n))
    let seen = here(live)
    let said = seen ? undefined : await a.registry?.(plain(zone.Domain))
    return {
      id: String(zone.Id),
      active: seen || here(said?.nameservers ?? []),
      nameservers,
      ...said?.registrar ? { registrar: said.registrar } : {},
      made: /Z$/.test(zone.DateCreated)
        ? zone.DateCreated
        : `${zone.DateCreated}Z`,
    }
  }
  let whole = async (id: string) => {
    let zone = await ask<ZoneRow>('GET', `/dnszone/${id}`)
    return { domain: plain(zone.Domain), rows: zone.Records ?? [] }
  }

  return {
    standing: async (name) => {
      let zone = await find(plain(name))
      return zone && await stood(zone)
    },
    make: async (name): Promise<Standing | Held> => {
      let domain = plain(name)
      let zone = await find(domain)
      if (!zone) {
        try {
          await ask('POST', '/dnszone', { Domain: domain })
        } catch (e) {
          zone = await find(domain)
          if (!zone && e instanceof Refused) {
            if (e.key == 'dnszone.name_taken') return { held: true }
            // Guessed: Bunny documents the limit and not how it refuses.
            if (/limit/i.test(`${e.key} ${e.message}`)) {
              throw new Full(e.message, { cause: e })
            }
          }
          if (!zone) throw e
        }
        zone ??= await find(domain)
      }
      if (!zone) throw new Error(`bunny: no zone for ${domain} once made`)
      return await stood(
        await ask<ZoneRow>('POST', `/dnszone/${zone.Id}`, {
          CustomNameserversEnabled: true,
          Nameserver1: ours[0],
          Nameserver2: ours[1],
          ...a.soa ? { SoaEmail: a.soa } : {},
        }),
      )
    },
    remove: async (id) => {
      try {
        await ask('DELETE', `/dnszone/${id}`)
      } catch (e) {
        if (!(e instanceof Refused) || e.status != 404) throw e
      }
    },
    // What the domain answers now is read by `surveyed`, whoever holds it.
    scan: () => Promise.resolve(),
    list: async (id) => {
      let { domain, rows } = await whole(id)
      return rows.map((r) => recOf(r, domain)).filter((r) => !!r)
    },
    write: async (id, records) => {
      let { domain, rows } = await whole(id)
      let held: Omit<Row, 'Id'>[] = rows
      for (let r of records) {
        let row = rowOf(r, domain)
        if (held.some((h) => same(h, row))) continue
        try {
          await ask('PUT', `/dnszone/${id}/records`, { Ttl: TTL, ...row })
        } catch (e) {
          // One that failed on the way back is there all the same.
          held = (await whole(id)).rows
          if (!held.some((h) => same(h, row))) throw e
        }
        held = [...held, row]
      }
    },
    unwrite: async (id, records) => {
      let { domain, rows } = await whole(id)
      let gone = records.map((r) => rowOf(r, domain))
      for (let row of rows) {
        if (!gone.some((g) => same(g, row))) continue
        try {
          await ask('DELETE', `/dnszone/${id}/records/${row.Id}`)
        } catch (e) {
          if (!(e instanceof Refused) || e.status != 404) throw e
        }
      }
    },
  }
}
