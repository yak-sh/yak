/**
 * Porkbun as a provider of zones (@yaks/domains/zone `Zones`), in the account
 * of the person whose domain it is: its records listed, written and removed,
 * the account's domains, and a domain's nameservers changed.
 *
 * The zone is its owner's, so none is made or removed here. A zone is named by
 * its domain and a record by its type, name and content, as DNS has them.
 * Porkbun's ids are looked up at each call, so writing a record that is there
 * does nothing, and so does removing one that is not.
 *
 * Nothing here holds a key: `send` adds the account's credential.
 *
 * porkbun.com/api/json/v3/documentation
 *
 * @module
 */

import type { Rec } from '@yaks/domains'
import { dnsHostOf } from '@yaks/domains/dns-hosts'
import { plain, quoted, type Resolve, unquoted } from '@yaks/domains/doh'
import type { Standing, Zones } from '@yaks/domains/zone'
import type { Options } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'

/** The account reached, and how. */
export type Account =
  & {
    /** sends a request with the account's credential on it */
    send: (req: Request) => Promise<Response>
    /** what DNS answers, which says whether a domain uses Porkbun's nameservers */
    resolve: Resolve
    /** what each record written says of itself in Porkbun's own list */
    note?: string
    api?: string
  }
  & Pick<Options, 'observe' | 'clock'>

/** A record as Porkbun lists it, `name` in full. */
export type Row = {
  id: string
  name: string
  type: string
  content: string
  ttl?: string | number | null
  prio?: string | null
}

/** A record as Porkbun takes it, `name` relative to the domain. */
export type Made = {
  name: string
  type: string
  content: string
  prio?: number
  ttl?: number
}

/** A domain of the account: whether the API may change it, and whether it is
 * registered at Porkbun rather than only managed there. */
export type Owned = { name: string; open: boolean; registered: boolean }

/** Whose key it is and what it may do, as Porkbun says. */
export type Who = { account: string; scopes: string[]; domains: string[] }

/** What Porkbun refused, with its status, its code for the reason, and what it
 * says to do about it. */
export class Refused extends Error {
  override name = 'Refused'
  constructor(
    message: string,
    public status: number,
    public code: string,
    public hint?: string,
  ) {
    super(message)
  }
}

/** What a person does about a refusal of theirs to settle, or undefined for
 * any other. */
export let remedy = (e: Refused, domain: string): string | undefined =>
  ({
    API_ACCESS_DISABLED: `Porkbun has API Access switched off for ${domain}. ` +
      'Sign in at porkbun.com, open Domain Management, click Details beside ' +
      `${domain} and turn on API Access.`,
    INSUFFICIENT_SCOPE: 'The Porkbun key is not allowed to do this. On ' +
      'porkbun.com/account/api, click the gear beside the key and allow DNS, ' +
      'and Domains too for changing nameservers.',
    DOMAIN_NOT_ALLOWED: `The Porkbun key is limited to other domains. On ` +
      `porkbun.com/account/api, click the gear beside the key and add ${domain}.`,
    LOGIN_EMAIL_PROTECTED: `Porkbun lets only a person signed in there make ` +
      `this change, because the email its account signs in with is at ${domain}.`,
  } as Record<string, string>)[e.code]

/** Porkbun's nameservers, as its API names them (read 2026-12-30). */
export let NAMESERVERS: string[] = [
  'maceio.ns.porkbun.com',
  'curitiba.ns.porkbun.com',
  'salvador.ns.porkbun.com',
  'fortaleza.ns.porkbun.com',
]

/// madeOf({ type: 'MX', name: 'ada.com', content: 'mx.b.net', priority: 5 }, 'ada.com') -> { name: '', type: 'MX', content: 'mx.b.net', prio: 5 }
/// madeOf({ type: 'SRV', name: '_sip._tls.ada.com', content: '1 5 443 sip.b.net' }, 'ada.com') -> { name: '_sip._tls', type: 'SRV', content: '5 443 sip.b.net', prio: 1 }
/** A record as Porkbun takes it, in the zone of `domain`. */
export let madeOf = (r: Rec, domain: string): Made => {
  let full = plain(r.name)
  if (full != domain && !full.endsWith(`.${domain}`)) {
    throw new Error(`porkbun: ${full} is not in ${domain}`)
  }
  let at = {
    name: full == domain ? '' : full.slice(0, -domain.length - 1),
    type: r.type,
    ...r.ttl != null ? { ttl: r.ttl } : {},
  }
  if (r.type == 'TXT') return { ...at, content: unquoted(r.content) }
  if (r.type == 'CAA') return { ...at, content: r.content.trim() }
  if (r.type == 'MX') {
    return { ...at, content: plain(r.content), prio: r.priority ?? 0 }
  }
  if (r.type == 'SRV') {
    let [prio, ...rest] = r.content.trim().split(/\s+/)
    return { ...at, content: plain(rest.join(' ')), prio: Number(prio) }
  }
  return { ...at, content: plain(r.content) }
}

/// recOf({ id: '1', name: 'ada.com', type: 'TXT', content: 'hi' }) -> { type: 'TXT', name: 'ada.com', content: '"hi"' }
/** A record Porkbun lists, as DNS answers it. */
export let recOf = (row: Row): Rec => {
  let { type } = row
  let name = plain(row.name)
  let prio = Number(row.prio ?? 0)
  let ttl = row.ttl == null ? {} : { ttl: Number(row.ttl) }
  return type == 'TXT'
    ? { ...ttl, type, name, content: quoted(unquoted(row.content)) }
    : type == 'CAA'
    ? { ...ttl, type, name, content: row.content }
    : type == 'SRV'
    ? { ...ttl, type, name, content: `${prio} ${plain(row.content)}` }
    : {
      ...ttl,
      type,
      name,
      content: plain(row.content),
      ...type == 'MX' ? { priority: prio } : {},
    }
}

// TTL is metadata, but an MX priority is part of its DNS value.
let key = (r: Rec): string =>
  [
    r.type,
    plain(r.name),
    r.type == 'TXT'
      ? unquoted(r.content)
      : r.type == 'CAA'
      ? r.content.trim()
      : plain(r.content),
    ...r.type == 'MX' ? [r.priority ?? 0] : [],
  ].join(' ')

/** Whether every nameserver in `ns` is Porkbun's. */
export let atPorkbun = (ns: string[]): boolean =>
  ns.length > 0 && ns.every((n) => dnsHostOf([n])?.name == 'porkbun')

/** A person's Porkbun account: its zones as @yaks/domains asks for them, and
 * what only a registrar answers. */
export type Porkbun = Zones & {
  /** whose key this is and what it may do */
  who: () => Promise<Who>
  /** one domain of the account, or undefined where the key sees none */
  owned: (domain: string) => Promise<Owned | undefined>
  /** the names of the account's domains the key may see */
  domains: () => Promise<string[]>
  /** whether the registry names Porkbun's nameservers for a domain registered
   * here. It says so at once, where DNS can answer the old ones for a day. */
  delegated: (domain: string) => Promise<boolean>
  /** replace every nameserver of a domain registered here */
  point: (domain: string, nameservers: string[]) => Promise<void>
}

/** How many domains Porkbun lists at once. */
let PAGE = 1000

/** The account behind `a.send`. */
export let provider = (a: Account): Porkbun => {
  let base = a.api ?? 'https://api.porkbun.com/api/json/v3'
  let ask = async <T>(path: string, body?: unknown): Promise<T> => {
    let r = await http(
      {
        service: 'porkbun',
        name: path.split(/[/?]/).slice(1, 3).join(' '),
        replay: { kind: body ? 'never' : 'idempotent' },
        ...backoff([500, 2_000]),
      },
      (signal) =>
        a.send(
          new Request(`${base}${path}`, {
            method: body ? 'POST' : 'GET',
            headers: {
              accept: 'application/json',
              ...body ? { 'content-type': 'application/json' } : {},
            },
            ...body ? { body: JSON.stringify(body) } : {},
            signal,
          }),
        ),
      { timeout: 15_000, observe: a.observe, clock: a.clock },
    )
    let text = await r.text()
    let read = (() => {
      try {
        return JSON.parse(text)
      } catch {
        return undefined
      }
    })()
    if (r.ok && read?.status == 'SUCCESS') return read as T
    throw new Refused(
      `porkbun: ${read?.message || r.status}`,
      r.status,
      read?.code ?? '',
      read?.next_action?.hint,
    )
  }
  let at = (path: string, domain: string, rest = '') =>
    `${path}/${encodeURIComponent(domain)}${rest}`

  type Listed = { domain: string; apiAccess?: number; notLocal?: number }
  let owned = (d: Listed): Owned => ({
    name: plain(d.domain),
    open: Number(d.apiAccess) == 1,
    registered: Number(d.notLocal ?? 0) == 0,
  })
  let rowsOf = async (domain: string): Promise<Row[]> =>
    (await ask<{ records: Row[] }>(at('/dns/retrieve', domain))).records
      // Its own nameservers, which are not the owner's to keep or change.
      .filter((r) =>
        r.type != 'NS' || plain(r.name) != domain || !atPorkbun([r.content])
      )
  let find = async (name: string): Promise<Owned | undefined> => {
    // Asked for alone: the list says `apiAccess: 0` of a domain that only the
    // account's Opt In All Domains setting opens (seen 2026-12-31).
    try {
      let { domain } = await ask<{ domain: Listed }>(
        at('/domain/get', plain(name)),
      )
      return owned(domain)
    } catch (e) {
      if (e instanceof Refused && e.code == 'DOMAIN_NOT_FOUND') return
      throw e
    }
  }
  let delegated = async (domain: string): Promise<boolean> =>
    atPorkbun(
      (await ask<{ ns?: string[] }>(at('/domain/getNs', plain(domain)))).ns ??
        [],
    )
  let standing = async (name: string): Promise<Standing | undefined> => {
    let domain = plain(name)
    let [row, reply] = await Promise.all([
      find(domain),
      a.resolve(domain, 'NS'),
    ])
    return row && {
      id: domain,
      active: atPorkbun(
        (reply.Answer ?? []).filter((r) => r.type == 2).map((r) => r.data),
      ) || row.open && row.registered && await delegated(domain),
      nameservers: NAMESERVERS,
      ...row.registered ? { registrar: 'Porkbun' } : {},
    }
  }

  return {
    who: async () => {
      let { account, scopes, domains } = await ask<Who>('/ping')
      return { account, scopes, domains }
    },
    owned: find,
    domains: async () => {
      let all: string[] = []
      for (let start = 0;; start += PAGE) {
        let { domains } = await ask<{ domains: Listed[] }>(
          `/domain/listAll?start=${start}`,
        )
        all.push(...domains.map((d) => plain(d.domain)))
        if (domains.length < PAGE) return all
      }
    },
    delegated,
    point: async (domain, nameservers) => {
      await ask(at('/domain/updateNs', plain(domain)), {
        ns: nameservers.map(plain),
      })
    },
    standing,
    make: async (name) => {
      let zone = await standing(name)
      if (!zone) throw new Error(`porkbun: ${name} is not in this account`)
      return zone
    },
    remove: (id) =>
      Promise.reject(new Error(`porkbun: the zone of ${id} is its owner's`)),
    scan: () => Promise.resolve(),
    list: async (id) => (await rowsOf(id)).map(recOf),
    write: async (id, records) => {
      let held = new Set((await rowsOf(id)).map((r) => key(recOf(r))))
      for (let r of records) {
        if (held.has(key(r))) continue
        try {
          await ask(at('/dns/create', id), {
            ...madeOf(r, id),
            ...a.note ? { notes: a.note } : {},
          })
        } catch (e) {
          // One that failed on the way back is there all the same.
          if (!(await rowsOf(id)).some((h) => key(recOf(h)) == key(r))) throw e
        }
        held.add(key(r))
      }
    },
    unwrite: async (id, records) => {
      let gone = new Set(records.map(key))
      for (let row of await rowsOf(id)) {
        if (!gone.has(key(recOf(row)))) continue
        try {
          await ask(at('/dns/delete', id, `/${row.id}`), {})
        } catch (e) {
          if (!(e instanceof Refused) || e.code != 'INVALID_RECORD_ID') throw e
        }
      }
    },
  }
}
