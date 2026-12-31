// Review and apply explicit DNS record changes over the zone provider port.
import { type Bundle, token } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { plain, quoted, unquoted } from './doh.ts'
import type { Rec } from './mod.ts'
import { SITE, type ZonePorts } from './zone.ts'

export type Delta = { add: Rec[]; drop: Rec[] }
export type Change = Delta & { zone: string; basis: string; inverse?: string }
export type Audit = {
  id: string
  change: Change
  done: boolean
  at?: string
  by?: string
  after?: string
}
export type Dns = {
  domain: string
  /** Where the domain's DNS is managed, when that is somewhere else and its
   * provider is known by its nameservers. */
  where?: { title: string; page: string }
  records: Rec[]
  changes: Audit[]
  manual?: boolean
  preview?: Audit
  instructions?: Delta
}

type Graph = ZonePorts['graph']
export type DnsPorts = {
  graph: Graph
  apply: Graph['apply']
  zone: string
  domain: string
  provider: Pick<ZonePorts['zones'], 'list' | 'write' | 'unwrite'>
  id: string
  copy?: boolean
}

let inside = (name: string, domain: string) =>
  name == domain || name.endsWith(`.${domain}`)

let label = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/
let types = /^(?:[A-Z][A-Z0-9]{0,15}|TYPE[0-9]{1,5})$/
let address = (type: string, value: string) => {
  if (type == 'A') {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) &&
      value.split('.').every((n) => String(Number(n)) == n && Number(n) <= 255)
  }
  try {
    return /^[\da-f:.]+$/i.test(value) && value.includes(':') &&
      !!new URL(`http://[${value}]/`).hostname
  } catch {
    return false
  }
}

/** Normalize one DNS record supplied in a preview. Relative names use the
 * selected zone; a trailing dot makes a name explicitly absolute. */
export let dnsRecord = (domain: string, value: unknown): Rec => {
  let r = value as Partial<Rec> | undefined
  if (
    typeof r?.type != 'string' || typeof r.name != 'string' ||
    typeof r.content != 'string'
  ) {
    throw refuse('arguments', 'Give each DNS record a type, name and value.')
  }
  let type = r.type.trim().toUpperCase()
  let typed = r.name.trim()
  let host = plain(typed)
  let name = host == '@' || !host
    ? domain
    : inside(host, domain) || typed.endsWith('.')
    ? host
    : `${host}.${domain}`
  if (
    !types.test(type) || !inside(name, domain) || name.length > 253 ||
    name.split('.').some((n, i) => !(label.test(n) || (!i && n == '*')))
  ) {
    throw refuse('arguments', `Give a DNS type and a name in ${domain}.`)
  }
  if (
    ['SOA', 'TYPE6'].includes(type) ||
    ['NS', 'TYPE2'].includes(type) && name == domain
  ) {
    throw refuse(
      'arguments',
      'Change the domain’s nameservers at its registrar.',
    )
  }
  let content = type == 'TXT' ? quoted(unquoted(r.content)) : r.content.trim()
  if (
    !content || content.length > 4096 ||
    Array.from(r.content).some((c) =>
      c.charCodeAt(0) < 32 || c.charCodeAt(0) == 127
    )
  ) {
    throw refuse('arguments', 'Give a DNS record value on one line.')
  }
  if (['A', 'AAAA'].includes(type) && !address(type, content)) {
    throw refuse(
      'arguments',
      `Give a valid ${type == 'A' ? 'IPv4' : 'IPv6'} address.`,
    )
  }
  if (['CNAME', 'ALIAS', 'NS', 'MX', 'PTR', 'DNAME'].includes(type)) {
    content = plain(content)
    if (
      !(type == 'MX' && r.content.trim() == '.') &&
      (!content.includes('.') ||
        !content.split('.').every((n) => label.test(n)))
    ) {
      throw refuse('arguments', `Give a full target hostname for ${type}.`)
    }
    if (!content) content = '.'
  }
  if (type == 'SRV') {
    let [priority, weight, port, target, extra] = content.split(/\s+/)
    if (
      extra || !target ||
      ![priority, weight, port].every((n) =>
        /^\d{1,5}$/.test(n) && Number(n) <= 65535
      )
    ) {
      throw refuse(
        'arguments',
        'An SRV value contains priority, weight, port, and target.',
      )
    }
  }
  if (
    type == 'CAA' && !/^\d{1,3} [a-z0-9]+ (?:"[^"\r\n]*"|\S+)$/i.test(content)
  ) {
    throw refuse('arguments', 'A CAA value contains flags, tag, and value.')
  }
  let priority = r.priority ?? 0
  if (
    type == 'MX' &&
    (!Number.isInteger(priority) || priority < 0 || priority > 65535)
  ) {
    throw refuse('arguments', 'MX priority must be a number from 0 to 65535.')
  }
  if (
    r.ttl != null &&
    (!Number.isInteger(r.ttl) || r.ttl < 1 || r.ttl > 2147483647)
  ) {
    throw refuse('arguments', 'TTL must be a positive number of seconds.')
  }
  return {
    type,
    name,
    content,
    ...type == 'MX' ? { priority } : {},
    ...r.ttl != null ? { ttl: r.ttl } : {},
  }
}

let data = (r: Rec) => {
  if (r.type == 'TXT') return unquoted(r.content)
  if (r.type == 'AAAA' && address('AAAA', r.content)) {
    return new URL(`http://[${r.content}]/`).hostname
  }
  if (r.type == 'SRV') return plain(r.content).replace(/\s+/g, ' ')
  if (r.type == 'CAA') return r.content.trim().replace(/"/g, '')
  if (['CNAME', 'ALIAS', 'NS', 'MX', 'PTR', 'DNAME'].includes(r.type)) {
    return plain(r.content)
  }
  return r.content
}

let key = (r: Rec) =>
  JSON.stringify([
    r.type,
    plain(r.name),
    data(r),
    r.type == 'MX' ? r.priority ?? 0 : null,
  ])
let matches = (want: Rec, have: Rec) =>
  key(want) == key(have) &&
  (want.ttl == null || want.ttl == have.ttl) &&
  (want.proxied == null || want.proxied == (have.proxied ?? false))
let snapshot = (records: Rec[]) =>
  token(records.map((r) => [key(r), r.proxied === true, r.ttl ?? null]).sort())!
let absent = (from: Rec[], there: Rec[]) => {
  let held = new Set(there.map(key))
  return from.filter((r) => !held.has(key(r)))
}
let unique = (r: Rec[]) => [...new Map(r.map((x) => [key(x), x])).values()]

/** Which records will actually change, without silently replacing a record. */
export let dnsDelta = (records: Rec[], want: Delta): Delta => {
  let missing = want.drop.filter((r) => !records.some((h) => matches(r, h)))
  if (missing.length) {
    throw refuse(
      'conflict',
      'A record to remove is not in DNS. List the records and try again.',
    )
  }
  let retained = absent(records, want.drop)
  let add = unique(want.add).filter((r) => !records.some((h) => matches(r, h)))
  let drop = absent(records, retained).filter((h) =>
    !want.add.some((r) => matches(r, h))
  )
  for (let r of add) {
    if (retained.some((h) => key(h) == key(r))) {
      throw refuse(
        'conflict',
        'To change a record’s TTL, include its current record in the removal list.',
      )
    }
  }
  for (let r of add) {
    let beside = [...absent(retained, [r]), ...absent(add, [r])]
    if (
      beside.some((s) =>
        plain(s.name) == plain(r.name) &&
        (s.type == 'CNAME' || r.type == 'CNAME')
      )
    ) {
      throw refuse(
        'conflict',
        `A CNAME cannot share ${r.name} with another record. Review the existing records and include any that should be removed.`,
      )
    }
  }
  return { add, drop }
}

// Names and text that carry a domain's mail.
let MAIL_NAME =
  /(?:^|\.)(?:mail|smtp|autodiscover|_dmarc|_domainkey|_mta-sts|_smtp\._tls)\./
let MAIL_TEXT = /(?:v=spf1|v=dkim1|v=dmarc1)/i

/** What a record does, in the order a list shows its groups: `site` opens a
 * website, `email` carries mail, `proof` shows a service that its owner
 * controls the domain, and `other` is the rest. */
export type DnsGroup = 'site' | 'email' | 'proof' | 'other'

/** Each group and what a person calls it. */
export let DNS_GROUPS: [DnsGroup, string][] = [
  ['site', 'Your website'],
  ['email', 'Your email'],
  ['proof', 'Proving ownership'],
  ['other', 'Everything else'],
]

/** The group a record is listed under. */
export let dnsGroup = (r: Rec): DnsGroup =>
  r.type == 'MX' || MAIL_NAME.test(r.name) ||
    r.type == 'TXT' && MAIL_TEXT.test(r.content) ||
    r.type == 'SRV' &&
      /^_(?:imaps?|pop3s?|submissions?|autodiscover)\./.test(r.name)
    ? 'email'
    : r.type == 'TXT' || r.type == 'CNAME' && plain(r.name).startsWith('_')
    ? 'proof'
    : [...SITE, 'HTTPS', 'SVCB'].includes(r.type)
    ? 'site'
    : 'other'

/** What a pasted instruction says of a record, each part as it was written. */
export type Pasted = {
  type?: string
  name?: string
  content?: string
  priority?: string
  ttl?: string
}

let TYPES = 'AAAA|ALIAS|CNAME|MX|TXT|SRV|CAA|NS|A'
let bare = (v: string) =>
  v.trim().replace(/^[`'“”]+|[`'“”]+$/g, '').replace(
    /[.,;]$/,
    (m) => m == '.' ? m : '',
  ).trim()

/** Read the record out of what a service says to add: its labelled fields
 * ("Type: TXT", "Host: @", "Value: …"), a sentence ("add this TXT record:
 * …"), a zone file's line, or a value alone that only one type holds.
 * Undefined where no record is found. */
/// dnsPasted('Add this TXT record: google-site-verification=abc') -> {type: 'TXT', content: 'google-site-verification=abc'}
/// dnsPasted('shop 3600 IN CNAME shops.example.net.') -> {type: 'CNAME', name: 'shop', content: 'shops.example.net.', ttl: '3600'}
/// dnsPasted('hello') -> undefined
export let dnsPasted = (text: string): Pasted | undefined => {
  let t = text.replace(/\r/g, '').trim()
  if (!t) return
  let field = (names: string) => {
    let m = new RegExp(
      `^[\\s*-]*(?:${names})\\**[ \\t]*(?::|\\t)[ \\t]*(.+?)[ \\t]*$`,
      'im',
    ).exec(t)?.[1]
    return m && bare(m.replace(/^\*+\s*/, ''))
  }
  let typed = (v?: string) =>
    v && new RegExp(`\\b(${TYPES})\\b`, 'i').exec(v)?.[1].toUpperCase()
  let out: Pasted = {
    type: typed(field('record type|type')),
    name: field('host ?name|host|name'),
    content: field('value|content|points to|target|data|answer|destination'),
    priority: field('priority|preference'),
    ttl: field('ttl'),
  }
  if (!out.content) {
    let said = new RegExp(
      `\\b(${TYPES})\\s+record\\b[^:\\n]*:\\s*(\\S.*)$`,
      'im',
    ).exec(t)
    let line = new RegExp(
      `^\\s*(\\S+)\\s+(?:(\\d+)\\s+)?(?:IN\\s+)?(${TYPES})\\s+(\\S.*)$`,
      'm',
    ).exec(t)
    if (said) {
      out = { ...out, type: said[1].toUpperCase(), content: bare(said[2]) }
    } else if (line) {
      out = {
        ...out,
        name: line[1],
        ttl: line[2] ?? out.ttl,
        type: line[3],
        content: line[4].trim(),
      }
    } else if (!t.includes('\n')) {
      let v = bare(t)
      let type = out.type ??
        (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(v)
          ? 'A'
          : /^[\da-f]*:[\da-f:]+$/i.test(v)
          ? 'AAAA'
          : /^"?(?:v=\w+|[\w.-]+=\S)/i.test(v)
          ? 'TXT'
          : undefined)
      if (type) out = { ...out, type, content: v }
    }
  }
  if (!out.type || !out.content) return
  let mx = out.type == 'MX' && /^(\d+)\s+(\S+)$/.exec(out.content)
  if (mx) out = { ...out, priority: out.priority ?? mx[1], content: mx[2] }
  return Object.fromEntries(
    Object.entries(out).filter(([, v]) => v != null && v !== ''),
  )
}

/** Warnings are conservative: DNS cannot tell which hostnames customers use. */
export let dnsWarnings = ({ add, drop }: Delta): string[] => {
  let lines = [...add, ...drop]
  return [
    ...lines.some((r) =>
        ['MX', 'SRV', 'NS', 'DS', 'DNAME'].includes(r.type) ||
        MAIL_NAME.test(r.name) || r.type == 'TXT' && MAIL_TEXT.test(r.content)
      )
      ? [
        'This change could stop email from arriving, being sent, or passing spam checks.',
      ]
      : [],
    ...lines.some((r) =>
        SITE.includes(r.type) ||
        ['HTTPS', 'SVCB', 'CAA', 'NS', 'DS', 'DNAME'].includes(r.type)
      )
      ? [
        'This change could stop a website from opening or send visitors to a different website.',
      ]
      : [],
  ]
}

export let dnsLine = (r: Rec): string =>
  `${r.name} · ${r.type} · ${
    r.priority == null ? '' : `${r.priority} `
  }${r.content}${r.ttl != null ? ` · TTL ${r.ttl}` : ''}${
    r.proxied ? ' · Proxied' : ''
  }`

export let dnsLines = (delta: Delta): string[] => [
  ...delta.drop.map((r) => `Remove ${dnsLine(r)}`),
  ...delta.add.map((r) => `Add ${dnsLine(r)}`),
]

let ref = (v: unknown): string | undefined =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid

let audit = (row: Bundle): Audit => {
  let mark = (row.dns_applied ?? row.created) as
    | { by?: unknown; at?: string; after?: string }
    | undefined
  let change = row.domain_dns_change as Change
  return {
    id: row.entity.eid,
    change,
    done: !!row.dns_applied,
    at: mark?.at,
    by: ref(mark?.by),
    after: mark?.after,
  }
}

export let dnsAudit = async (
  graph: Graph,
  zone: string,
  id: string,
): Promise<Audit | undefined> => {
  let [row] = await graph.read(
    line`.entity.eid=${id}&.domain_dns_change.zone=${zone}&?dns_applied&?created`,
  )
  return row && audit(row)
}

/** Read the provider, not the saved snapshot, and show recent changes. */
export let dnsRead = async (p: DnsPorts): Promise<Dns> => {
  let [records, rows] = await Promise.all([
    p.provider.list(p.id),
    p.graph.read(
      line`.domain_dns_change.zone=${p.zone}&.dns_applied&.order=-dns_applied.at&.limit=30`,
    ),
  ])
  return { domain: p.domain, records, changes: rows.map(audit) }
}

/** Keep an exact preview as the acting caller. This has no provider writes. */
export let dnsPreview = async (
  p: DnsPorts,
  want: Delta,
  inverse?: string,
): Promise<Dns> => {
  let view = await dnsRead(p)
  if (inverse) {
    let old = await dnsAudit(p.graph, p.zone, inverse)
    if (!old?.done) {
      throw refuse(
        'missing',
        'Choose an applied change for this domain to undo.',
      )
    }
    want = { add: old.change.drop, drop: old.change.add }
    if (old.after && old.after != snapshot(view.records)) {
      throw refuse(
        'conflict',
        'DNS changed after this change. Review the current records and make a new change instead.',
      )
    }
  }
  let delta = dnsDelta(view.records, want)
  if (!dnsLines(delta).length) return view
  let change: Change = {
    ...delta,
    zone: p.zone,
    basis: snapshot(view.records),
    ...inverse ? { inverse } : {},
  }
  let id = mint()
  await p.apply([{ entity: { eid: id }, domain_dns_change: change }])
  return { ...view, preview: { id, change, done: false } }
}

/** Apply only from an authenticated owner’s confirmation, never from the
 * tool. Re-read provider state before writing. If a provider refuses part
 * of the change, attempt to restore the earlier records before returning. */
export let dnsApply = async (p: DnsPorts, id: string): Promise<void> => {
  let entry = await dnsAudit(p.graph, p.zone, id)
  if (!entry) {
    throw refuse('missing', 'This DNS preview is no longer available.')
  }
  if (entry.done) return
  let { change } = entry
  let [row] = await p.graph.read(line`.entity.eid=${p.zone}&?domain_dns_busy`)
  let busy = row?.domain_dns_busy as
    | { attempt?: string; until?: string }
    | undefined
  if (busy?.until && Date.parse(busy.until) > Date.now()) {
    throw refuse(
      'conflict',
      'Another DNS change is running. Try again shortly.',
    )
  }
  let attempt = mint()
  await p.graph.apply([{
    entity: { eid: p.zone },
    $was: { domain_dns_busy: { attempt: token(busy?.attempt) } },
    domain_dns_busy: {
      attempt,
      until: new Date(Date.now() + 300_000).toISOString(),
    },
  }])
  try {
    if ((await dnsAudit(p.graph, p.zone, id))?.done) return
    await applyChange(p, id, change)
  } finally {
    await p.graph.apply([{
      entity: { eid: p.zone },
      $was: { domain_dns_busy: { attempt: token(attempt) } },
      domain_dns_busy: null,
    }])
  }
}

let applyChange = async (p: DnsPorts, id: string, change: Change) => {
  let held = await p.provider.list(p.id)
  if (snapshot(held) != change.basis) {
    throw refuse(
      'conflict',
      'DNS changed since the preview. Review the current records and make a new preview.',
    )
  }
  if (change.drop.length) {
    await p.provider.unwrite(p.id, change.drop).catch(async (e) => {
      await p.provider.write(p.id, change.drop)
      throw e
    })
  }
  try {
    if (change.add.length) await p.provider.write(p.id, change.add)
    let now = await p.provider.list(p.id)
    if (
      change.add.some((r) => !now.some((h) => matches(r, h))) ||
      change.drop.some((r) =>
        now.some((h) => matches(r, h)) &&
        !change.add.some((a) => key(a) == key(r))
      )
    ) {
      throw refuse(
        'unavailable',
        'The DNS provider did not finish this change.',
      )
    }
    await p.apply([
      { entity: { eid: id }, dns_applied: { after: snapshot(now) } },
      ...p.copy
        ? [{
          entity: { eid: p.zone },
          domain_zone: { records: now, ...await ownerSites(p, change) },
        }]
        : [],
    ])
  } catch (error) {
    // Restore only this attempt’s records. A failure during restoration is
    // reported with the preview kept intact so an owner can inspect DNS.
    let now = await p.provider.list(p.id)
    let added = now.filter((h) => change.add.some((r) => matches(r, h)))
    if (added.length) await p.provider.unwrite(p.id, added)
    if (change.drop.length) await p.provider.write(p.id, change.drop)
    throw error
  }
}

let ownerSites = async (p: DnsPorts, change: Change) => {
  let names = [...change.add, ...change.drop].filter((r) =>
    SITE.includes(r.type)
  ).map((r) => plain(r.name))
  if (!names.length) return {}
  let [row] = await p.graph.read(line`.entity.eid=${p.zone}&?domain_zone`)
  let old = (row?.domain_zone as { manual_sites?: string[] } | undefined)
    ?.manual_sites ?? []
  return { manual_sites: [...new Set([...old, ...names])] }
}
