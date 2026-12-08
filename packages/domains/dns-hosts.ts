/**
 * Where a domain's DNS is managed, told from its nameservers, and how to add
 * a record there: the provider's name, the page its records are edited on,
 * where to click, and what it does at the apex, where DNS allows no CNAME.
 * Data and pure functions; looking the nameservers up is the host's.
 *
 * ```ts
 * import { dnsHostOf, pointAt } from '@yaks/domains/dns-hosts'
 * import { assertEquals } from '@std/assert'
 * let host = dnsHostOf(['ns71.domaincontrol.com.', 'ns72.domaincontrol.com.'])
 * assertEquals(host?.title, 'GoDaddy')
 * let records = [{ type: 'CNAME', name: 'www.ada.com', value: 'origin.saas.yaks.app' }]
 * assertEquals(pointAt(records, 'ada.com', host).records, [
 *   { type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' },
 * ])
 * ```
 *
 * @module
 */

/** A DNS record as a person adds it: its type, name and value. */
export type Rec = { type: string; name: string; value: string }

/** A DNS provider: what it is called, the nameservers that are its, the
 * page a domain's records are edited on, where to click there (Markdown,
 * given the domain), and what it offers at the apex: a CNAME it flattens, an
 * ALIAS record of its own, or nothing. */
export type DnsHost = {
  name: string
  title: string
  ns: RegExp
  page: (zone: string) => string
  where: (zone: string) => string
  apex: 'flattens' | 'alias' | 'none'
}

let b = (s: string) => `**${s}**`

/** The providers known by their nameservers, most used first. */
export let DNS_HOSTS: DnsHost[] = [
  {
    name: 'godaddy',
    title: 'GoDaddy',
    ns: /\.domaincontrol\.com$/,
    page: () => 'https://dcc.godaddy.com/control/portfolio',
    where: (zone) =>
      `Sign in to GoDaddy and open ${b('Domain Portfolio')}, then ${
        b(zone)
      } → ${b('DNS')} → ${b('Add New Record')}, once for each record. ` +
      `Type the Name as shown: GoDaddy adds ${zone} itself.`,
    apex: 'none',
  },
  {
    name: 'cloudflare',
    title: 'Cloudflare',
    ns: /\.ns\.cloudflare\.com$/,
    page: (zone) =>
      `https://dash.cloudflare.com/?to=/:account/${zone}/dns/records`,
    where: (zone) =>
      `Sign in to Cloudflare and open ${b(zone)} → ${b('DNS')} → ${
        b('Records')
      } → ${b('Add record')}, once for each record. Set ${
        b('Proxy status')
      } to ${b('DNS only')} (the grey cloud).`,
    apex: 'flattens',
  },
  {
    name: 'squarespace',
    title: 'Squarespace',
    ns:
      /\.squarespacedns\.com$|\.squarespace-dns\.com$|^ns-cloud-[a-z]\d+\.googledomains\.com$/,
    page: () => 'https://account.squarespace.com/domains',
    where: (zone) =>
      `Sign in to Squarespace and open ${b('Domains')}, then ${b(zone)} → ${
        b('DNS')
      } → ${b('Custom Records')} → ${b('Add Record')}, once for each ` +
      `record. The Value goes in ${b('Data')}, and Squarespace adds ${zone} ` +
      'to the Name itself. (Domains from Google Domains are at Squarespace now.)',
    apex: 'none',
  },
  {
    name: 'namecheap',
    title: 'Namecheap',
    ns: /\.registrar-servers\.com$/,
    page: () => 'https://ap.www.namecheap.com/domains/list/',
    where: (zone) =>
      `Sign in to Namecheap and open ${b('Domain List')}, then ${
        b('Manage')
      } beside ${b(zone)} → ${b('Advanced DNS')} → ${
        b('Add New Record')
      } under Host Records, once for each record. The Name goes in ${
        b('Host')
      }: Namecheap adds ${zone} itself.`,
    apex: 'none',
  },
  {
    name: 'wix',
    title: 'Wix',
    ns: /\.wixdns\.net$/,
    page: () => 'https://manage.wix.com/account/domains',
    where: (zone) =>
      `Sign in to Wix and open ${b('Domains')}, then ${
        b('Domain Actions')
      } beside ${b(zone)} → ${b('Manage DNS records')}, and add each ` +
      'record in its type’s section. Where a Name is @, leave Host Name blank.',
    apex: 'none',
  },
  {
    name: 'network-solutions',
    title: 'Network Solutions',
    ns: /\.worldnic\.com$/,
    page: () => 'https://www.networksolutions.com/manage-it/dns.jsp',
    where: (zone) =>
      `Sign in to Network Solutions and open ${b('My Domain Names')}, then ${
        b(zone)
      } → ${b('Manage')} beside ${b('Advanced DNS Records')}, and add ` +
      'each record.',
    apex: 'none',
  },
  {
    name: 'porkbun',
    title: 'Porkbun',
    ns: /\.ns\.porkbun\.com$/,
    page: () => 'https://porkbun.com/account/domainsSpeedy',
    where: (zone) =>
      `Sign in to Porkbun and open ${b('Domain Management')}, then ${
        b('DNS')
      } beside ${b(zone)}, and add each record. The Name goes in ${
        b('Host')
      } (blank where it is @) and the Value in ${b('Answer')}.`,
    apex: 'alias',
  },
  {
    name: 'hover',
    title: 'Hover',
    ns: /\.hover\.com$/,
    page: () => 'https://www.hover.com/control_panel/domains',
    where: (zone) =>
      `Sign in to Hover and open ${b(zone)} → ${b('DNS')} → ${
        b('Add a record')
      }, once for each record.`,
    apex: 'none',
  },
  {
    name: 'route53',
    title: 'Amazon Route 53',
    ns: /\.awsdns-\d+\.(?:com|net|org|co\.uk)$/,
    page: () => 'https://console.aws.amazon.com/route53/v2/hostedzones',
    where: (zone) =>
      `Sign in to AWS and open the hosted zone ${b(zone)} in Route 53, then ${
        b('Create record')
      }, once for each record.`,
    apex: 'none',
  },
  {
    name: 'ionos',
    title: 'IONOS',
    ns: /\.ui-dns\.(?:com|de|org|biz)$/,
    page: () => 'https://my.ionos.com/domains',
    where: (zone) =>
      `Sign in to IONOS and open ${b(zone)} under ${b('Domains')}, then ${
        b('DNS')
      }, and add each record.`,
    apex: 'none',
  },
]

let bare = (name: string) => name.toLowerCase().replace(/\.$/, '')

/** The provider whose nameservers these are, or undefined when none is
 * known; a domain split across providers is the first one's. */
export let dnsHostOf = (nameservers: string[]): DnsHost | undefined =>
  nameservers.map(bare).flatMap((ns) =>
    DNS_HOSTS.filter((h) => h.ns.test(ns))
  )[0]

/** `name` as a record's name in the zone `zone`: `@` for the zone itself,
 * else what comes before it. */
export let relative = (name: string, zone: string): string => {
  let n = bare(name), z = bare(zone)
  return n == z ? '@' : n.endsWith(`.${z}`) ? n.slice(0, -z.length - 1) : n
}

/** What a person adds where a domain's DNS is managed: the records as that
 * provider names them, and the directions, for `host` or, unknown, for any
 * provider. A CNAME at the apex becomes the provider's ALIAS where it has
 * one, and where it has none the directions say the ways through. */
export let pointAt = (
  records: Rec[],
  zone: string,
  host?: DnsHost,
): { records: Rec[]; directions: string } => {
  let named = records.map((r) => ({ ...r, name: relative(r.name, zone) }))
  let apex = named.some((r) => r.type == 'CNAME' && r.name == '@')
  let alias = apex && host?.apex == 'alias'
  let where = host
    ? host.where(zone)
    : `Sign in where ${zone}’s DNS is managed (usually where you bought it) ` +
      'and open its DNS settings, then add each record. Most providers add ' +
      `${zone} to the Name themselves, so type it as shown; @ means ${zone} ` +
      'itself.'
  let atApex = !apex || host?.apex == 'flattens' || alias
    ? ''
    : host
    ? `${host.title} can’t point ${zone} itself at another address. Move ` +
      `${zone}’s DNS to Cloudflare (free, and its CNAME works at @), or ` +
      `attach www.${zone} instead and forward ${zone} to it.`
    : 'If your provider refuses a CNAME at @, use its ALIAS or ANAME type ' +
      `with the same value. If it has neither, move ${zone}’s DNS to ` +
      `Cloudflare (free), or attach www.${zone} instead and forward ` +
      `${zone} to it.`
  return {
    records: named.map((r) =>
      alias && r.type == 'CNAME' && r.name == '@' ? { ...r, type: 'ALIAS' } : r
    ),
    directions: [where, atApex].filter(Boolean).join('\n\n'),
  }
}
