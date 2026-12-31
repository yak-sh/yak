// Cloudflare zones and their records, on any account: a zone found or made
// for a name, read as it stands and removed; a zone's records scanned for,
// listed, written and removed; and its DNSSEC.
//
// A zone is named by its domain and a record by its type, name and content,
// as DNS has them. Cloudflare's own ids are looked up at each call and never
// stored, so writing a record that is already there does nothing, and so does
// removing one that is not: a setup that stopped halfway is finished by
// running it again.
//
// What Cloudflare limits (read 2026-12-22), which a caller plans for:
// - 25 zones added per 10 minutes;
// - past 50 zones, an account with more pending zones than active ones is
//   blocked from adding more (developers.cloudflare.com/fundamentals/
//   manage-domains/add-multiple-sites-automation), and a third party finds a token
//   refused well before 50 ({@link provider}'s `make`);
// - on the Free plan, a pending zone is deleted after 28 days and a moved one
//   7 days after it is marked moved (developers.cloudflare.com/dns/
//   zone-setups/reference/domain-status, read 2026-12-23);
// - 200 records in a Free zone;
// - 1,200 API requests per 5 minutes for a token.
//
// developers.cloudflare.com/api/resources/zones
// developers.cloudflare.com/api/resources/dns/subresources/records
// developers.cloudflare.com/dns/zone-setups/reference/dns-quick-scan
import { sleep } from '@yaks/fp'
import type { Rec } from '@yaks/domains'
import {
  Full,
  type Held,
  type Standing as Stood,
  type Zones,
} from '@yaks/domains/zone'
import { replied, resent } from './api.ts'

/** A token and where it is sent: Cloudflare's API, unless `api` names a
 * stand-in, through `fetch` unless a caller sends through its own. */
export type Access = { token: string; api?: string; fetch?: typeof fetch }

/** The account zones are made in and counted on, and a token allowed
 * Zone → Zone → Edit and Zone → DNS → Edit there. */
export type Account = Access & { account: string }

/** One zone, by Cloudflare's id for it, and a token allowed
 * Zone → DNS → Edit on it. */
export type Zone = Access & { zone: string }

/** A record in a zone. `proxied` is said for an A, AAAA or CNAME only. */
export type ZoneRecord = {
  type: string
  name: string
  content: string
  priority?: number
  proxied?: boolean
  ttl?: number
}

/** A record as Cloudflare lists it: its id there, and whatever else it says
 * of one (`ttl`, `data`, `comment`, `tags`, `settings`). */
export type Listed =
  & ZoneRecord
  & { id: string; ttl?: number }
  & Record<
    string,
    unknown
  >

/** A zone as it stands at Cloudflare: `pending` until the domain's registrar
 * names `name_servers`, then `active`; `moved` once it names others again.
 * `activated_on` is when it was last made active, or null. */
export type Standing = {
  id: string
  status: string
  name_servers: string[]
  original_name_servers: string[] | null
  original_registrar: string | null
  created_on: string
  activated_on: string | null
}

let sent = async (a: Access, path: string, init: RequestInit = {}) =>
  await replied(
    await resent(
      `${a.api ?? 'https://api.cloudflare.com/client/v4'}${path}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${a.token}`,
          ...init.body ? { 'content-type': 'application/json' } : {},
        },
      },
      a.fetch ? { fetch: a.fetch } : {},
    ),
  )

let call = async (a: Access, path: string, init?: RequestInit) =>
  (await sent(a, path, init)).result

let post = (a: Access, path: string, body: unknown) =>
  call(a, path, { method: 'POST', body: JSON.stringify(body) })

// Every row of a list Cloudflare pages, `size` at a time, to the last page it
// counts; where it counts none, a page shorter than that is the last.
let paged = async <T>(a: Access, path: string, size: number): Promise<T[]> => {
  let all: T[] = []
  for (let page = 1;; page++) {
    let { result, result_info: info } = await sent(
      a,
      `${path}${path.includes('?') ? '&' : '?'}per_page=${size}&page=${page}`,
    )
    let rows = (result ?? []) as T[]
    all.push(...rows)
    let last = info?.total_pages ??
      (rows.length < (info?.per_page ?? size) ? page : page + 1)
    if (!rows.length || page >= last) return all
  }
}

type Row = Standing & { name: string }

let named = (a: Account, name: string) =>
  call(
    a,
    `/zones?name=${encodeURIComponent(name)}&account.id=${a.account}`,
  ) as Promise<Row[]>

/** The account's zone for a name as it stands, or null where it has none. */
export let standing = async (
  a: Account,
  name: string,
): Promise<Standing | null> => {
  let z = (await named(a, name)).find((z) => z.name == name)
  return z
    ? {
      id: z.id,
      status: z.status,
      name_servers: z.name_servers ?? [],
      original_name_servers: z.original_name_servers ?? null,
      original_registrar: z.original_registrar ?? null,
      created_on: z.created_on,
      activated_on: z.activated_on ?? null,
    }
    : null
}

/** The id of the account's zone for a name, made where there is none yet: a
 * `full` zone, which answers the name's DNS once its registrar names the
 * zone's nameservers. */
export let zone = async (a: Account, name: string): Promise<string> => {
  let held = async () => (await standing(a, name))?.id
  let id = await held()
  if (id) return id
  try {
    return (await post(a, '/zones', {
      name,
      account: { id: a.account },
      type: 'full',
    }) as { id: string }).id
  } catch (e) {
    // One made between the look and the make is the zone that was asked for.
    let made = await held()
    if (made) return made
    throw e
  }
}

// What a call finds, or null where Cloudflare has nothing there.
let found = async <T>(read: Promise<T>): Promise<T | null> => {
  try {
    return await read
  } catch (e) {
    if ((e as { status?: number }).status == 404) return null
    throw e
  }
}

/** Remove a zone and every record in it, answering whether there was one. */
export let removed = async (a: Access, id: string): Promise<boolean> =>
  !!await found(call(a, `/zones/${id}`, { method: 'DELETE' }))

let records = (id: string, path = '') => `/zones/${id}/dns_records${path}`

/** Every record of a zone. */
export let listed = (a: Access, id: string): Promise<Listed[]> =>
  paged<Listed>(a, records(id), 1000)

// What Cloudflare says of a record that a write may not say back.
let READ_ONLY = [
  'id',
  'created_on',
  'modified_on',
  'comment_modified_on',
  'tags_modified_on',
  'proxiable',
  'meta',
]

let writable = (r: Listed) =>
  Object.fromEntries(
    Object.entries(r).filter(([k]) => !READ_ONLY.includes(k)),
  )

// What a scan has found so far, which is in no zone until it is accepted.
let finds = (a: Access, id: string) =>
  paged<Listed>(a, records(id, '/scan/review'), 1000)

/** Add to a zone every record Cloudflare's scan has found for it so far, and
 * answer them as the zone now holds them. */
export let accepted = async (
  a: Access,
  id: string,
  found?: Listed[],
): Promise<Listed[]> => {
  let scan = found ?? await finds(a, id)
  if (!scan.length) return []
  let said = await post(a, records(id, '/scan/review'), {
    // Unproxied: the zone answers what the domain's old DNS answered.
    accepts: scan.map((r) => ({
      ...writable(r),
      ...['A', 'AAAA', 'CNAME'].includes(r.type) ? { proxied: false } : {},
    })),
  }) as { accepts?: Listed[] } | null
  return said?.accepts ?? []
}

/** The pauses after a scan is asked for before its finds are read: it runs in
 * the background and says nothing when it ends. */
let SCANNING = [1_000, 2_000, 3_000, 4_000]

/** Ask Cloudflare to scan the domain's live DNS for common records, wait
 * while it finds more, and add what it found to the zone ({@link accepted}).
 * The scan looks at names it knows (www, mail, the apex and the like), so a
 * record at a name of the domain's own, a DKIM selector for one, is missed:
 * its caller compares the zone with live DNS afterwards. A scan still going
 * when the pauses run out leaves later finds for {@link accepted}. */
export let scanned = async (
  a: Access,
  id: string,
  wait: (ms: number) => Promise<void> = sleep,
  pauses = SCANNING,
): Promise<Listed[]> => {
  await call(a, records(id, '/scan/trigger'), { method: 'POST' })
  let seen: Listed[] = []
  for (let ms of pauses) {
    await wait(ms)
    let now = await finds(a, id)
    // Two looks that agree on some finds: it has stopped finding more.
    let settled = now.length > 0 && now.length == seen.length
    seen = now
    if (settled) break
  }
  return await accepted(a, id, seen)
}

/** Whether a zone signs its answers, and the DS record its registrar
 * publishes once it does. A domain signed by the DNS it is leaving stops
 * resolving if its nameservers change while its old DS stands. */
export let dnssec = async (
  a: Access,
  id: string,
): Promise<{ status: string; ds?: string }> => {
  let { status, ds } = await call(a, `/zones/${id}/dnssec`) as {
    status: string
    ds?: string | null
  }
  return { status, ...ds ? { ds } : {} }
}

// DNS compares names without case or the root's dot, and Cloudflare may
// answer a TXT record's content in quotes.
let bare = (s: string) => s.toLowerCase().replace(/\.$/, '')
let content = (r: ZoneRecord) =>
  r.type == 'TXT' ? r.content.replace(/^"(.*)"$/, '$1') : bare(whole(r))

// An SRV or CAA record is written in parts (`data`), its `content` being
// Cloudflare's to format, and read back from them as DNS answers one:
// `0 0 443 mail.example.com`, `0 issue "pki.goog"`.
type Parts = Record<string, string | number>
let whole = (r: ZoneRecord & { data?: unknown }): string => {
  let d = r.data as Parts | undefined
  if (r.type == 'SRV' && d) {
    return `${d.priority} ${d.weight} ${d.port} ${bare(String(d.target))}`
  }
  if (r.type == 'CAA' && d) return `${d.flags} ${d.tag} "${d.value}"`
  return r.content
}
let parted = (r: ZoneRecord): Record<string, unknown> => {
  let { content, ...rest } = r
  if (r.type == 'SRV') {
    let [priority, weight, port, target] = content.trim().split(/\s+/)
    return {
      ...rest,
      data: {
        priority: Number(priority),
        weight: Number(weight),
        port: Number(port),
        target: bare(target),
      },
    }
  }
  let caa = r.type == 'CAA' &&
    /^(\d+)\s+(\S+)\s+"?(.*?)"?$/.exec(content.trim())
  if (caa) {
    return {
      ...rest,
      data: { flags: Number(caa[1]), tag: caa[2], value: caa[3] },
    }
  }
  return r
}
let same = (a: ZoneRecord, b: ZoneRecord, exact: boolean) =>
  a.type == b.type && bare(a.name) == bare(b.name) &&
  content(a) == content(b) &&
  (!exact || a.type != 'MX' || (a.priority ?? 0) == (b.priority ?? 0))

// The records of one type at one name.
let at = async (z: Zone, r: ZoneRecord) =>
  await call(
    z,
    records(
      z.zone,
      `?type=${r.type}&name=${encodeURIComponent(bare(r.name))}&per_page=100`,
    ),
  ) as Listed[]

/** Write each record that is not already in the zone. One another call wrote
 * between the look and the write is there, which is all that was asked. */
export let written = async (
  z: Zone,
  recs: ZoneRecord[],
  exact = false,
): Promise<void> => {
  let there = async (r: ZoneRecord) =>
    (await at(z, r)).some((h) => same(h, r, exact))
  for (let r of recs) {
    if (await there(r)) continue
    try {
      await post(z, records(z.zone), {
        ttl: 1,
        ...parted(r),
        name: bare(r.name),
      })
    } catch (why) {
      if (!await there(r)) throw why
    }
  }
}

/** Remove each record that is in the zone. */
export let unwritten = async (
  z: Zone,
  recs: ZoneRecord[],
  exact = false,
): Promise<void> => {
  for (let r of recs) {
    for (let h of (await at(z, r)).filter((h) => same(h, r, exact))) {
      await call(z, records(z.zone, `/${encodeURIComponent(h.id)}`), {
        method: 'DELETE',
      })
    }
  }
}

// Guessed, not read: what Cloudflare says when another account holds a zone
// for the name and will not release it (a zone hold).
let HOLD = /\bhold\b/i

// What Cloudflare says when the account may add no more zones (error 1118).
// Its pages on adding domains give no words for it: these are as a third
// party's testing quotes them (301.sh/api-token-cannot-add-more-zones, read
// 2026-12-22). The same testing finds an API token refused once pending zones
// outnumber active ones, far under 50, so counting zones would not tell.
let NO_MORE = /limit for adding zones/i

/** The account's zones as @yaks/domains asks for them (`Zones`): a domain's
 * zone read and made, a zone removed, scanned and listed, and records written
 * into one and removed. `wait` is how a scan waits for its finds. */
export let provider = (
  a: Account,
  wait?: (ms: number) => Promise<void>,
): Zones => {
  let stood = async (name: string): Promise<Stood | undefined> => {
    let z = await standing(a, name)
    return z
      ? {
        id: z.id,
        active: z.status == 'active',
        ...z.activated_on || z.status == 'moved' ? { activated: true } : {},
        nameservers: z.name_servers,
        ...z.original_registrar ? { registrar: z.original_registrar } : {},
        made: z.created_on,
      }
      : undefined
  }
  let read = async (id: string): Promise<Rec[]> =>
    (await listed(a, id)).map((r): Rec => ({
      type: r.type,
      name: r.name,
      content: whole(r),
      ...r.ttl != null ? { ttl: r.ttl } : {},
      ...r.proxied ? { proxied: true } : {},
      ...r.priority == null || r.type == 'SRV' ? {} : { priority: r.priority },
    }))
  return {
    standing: stood,
    make: async (name): Promise<Stood | Held> => {
      try {
        await zone(a, name)
      } catch (e) {
        let why = (e as Error).message
        if (HOLD.test(why)) return { held: true }
        if (NO_MORE.test(why)) throw new Full(why, { cause: e })
        throw e
      }
      let made = await stood(name)
      if (!made) throw new Error(`cloudflare: no zone for ${name} once made`)
      return made
    },
    remove: async (id) => void await removed(a, id),
    scan: async (id) => void await scanned(a, id, wait),
    list: read,
    editor: {
      list: read,
      write: (id, records) => written({ ...a, zone: id }, records, true),
      unwrite: (id, records) => unwritten({ ...a, zone: id }, records, true),
    },
    write: (id, records) => written({ ...a, zone: id }, records),
    unwrite: (id, records) => unwritten({ ...a, zone: id }, records),
  }
}
