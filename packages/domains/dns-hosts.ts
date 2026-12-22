/**
 * Where a domain's DNS is managed, told from its nameservers, and how to add
 * a record there: the provider's name, the page its records are edited on,
 * where to click, and `bare`, how the provider points the domain name itself
 * (the one with no `www`) at the site. Data and pure functions; looking the
 * nameservers up is the host's.
 *
 * ```ts
 * import { dnsHostOf, pointAt } from '@yaks/domains/dns-hosts'
 * import { assertEquals } from '@std/assert'
 * let host = dnsHostOf(['dns1.namecheaphosting.com', 'dns2.namecheaphosting.com'])
 * assertEquals(host?.title, 'Namecheap')
 * assertEquals(dnsHostOf(['ada.ns.cloudflare.com'])?.bare, 'CNAME')
 * let records = [
 *   { type: 'CNAME', name: 'www.ada.com', value: 'origin.saas.yaks.app' },
 * ]
 * assertEquals(pointAt(records, 'ada.com', host).records, [
 *   { type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' },
 * ])
 * ```
 *
 * @module
 */

import { plain } from './doh.ts'

/** A DNS record as a person adds it: its type, name and value. */
export type Rec = { type: string; name: string; value: string }

/** A DNS provider: its name, the nameservers that are its, the page its
 * records are edited on, where to click there (Markdown, given the domain),
 * and `bare`, the record type its form takes for the domain name, absent where
 * it takes none. */
export type DnsHost = {
  name: string
  title: string
  ns: RegExp
  page: (zone: string) => string
  where: (zone: string) => string
  bare?: string
}

let b = (s: string) => `**${s}**`

/** The providers known by their nameservers. A row's comments say what is
 * verified: a live DNS lookup or a link answered here, each named in the row.
 * Everything else is guessed, the research's claims included, until someone
 * reads the provider's own page signed in. A domain whose provider is not
 * listed gets the directions for an unknown provider. */
export let DNS_HOSTS: DnsHost[] = [
  // GoDaddy. Nameservers: guessed (domaincontrol.com: the research cites a
  // third-party page for it, dnstoolbox.app, not read here; godaddy.com's own
  // zone is on cns1 and cns2.godaddy.com, which this pattern does not match).
  // Page: verified as a link: /manage/dns answers a redirect to
  // dcc.godaddy.com/control/dnsmanagement (curl, 2026-12-19), not followed
  // signed in. Bare: guessed (the research says GoDaddy refuses a record at the
  // domain name). Where: guessed.
  {
    name: 'godaddy',
    title: 'GoDaddy',
    ns: /[.]domaincontrol[.]com$/,
    page: () => 'https://dcc.godaddy.com/manage/dns',
    where: (zone) =>
      `Sign in to GoDaddy and open ${b('Domain Portfolio')}, then ${
        b(zone)
      } → ` +
      `${b('DNS')} → ${
        b('Add New Record')
      }, once for each record. Type the Name ` +
      'as shown.',
  },
  // Cloudflare. Nameservers: verified (a live lookup of yak.sh, on
  // ns.cloudflare.com names). Page: guessed (the research's form, with :account
  // and :zone, which the research says Cloudflare's docs show; not opened
  // here). Bare: guessed (the research says a CNAME at the domain name is
  // flattened). Where and proxy status: guessed.
  {
    name: 'cloudflare',
    title: 'Cloudflare',
    ns: /[.]ns[.]cloudflare[.]com$/,
    page: () => 'https://dash.cloudflare.com/?to=/:account/:zone/dns/records',
    where: (zone) =>
      `Sign in to Cloudflare and open ${b(zone)} → ${b('DNS')} → ${
        b('Records')
      } → ` +
      `${b('Add record')}, once for each record. Set ${b('Proxy status')} to ` +
      `${b('DNS only')} (the grey cloud).`,
    bare: 'CNAME',
  },
  // Squarespace. Nameservers: verified only on squarespace.com's own zone,
  // looked up live (ns01 to ns04.squarespacedns.com); customers' names are
  // guessed, and so are the Google Domains names. Bare: guessed, as none (the
  // research says a record at the domain name stops DNSSEC, which is on by
  // default for Squarespace's domains). Page and where: guessed.
  {
    name: 'squarespace',
    title: 'Squarespace',
    ns:
      /[.]squarespacedns[.]com$|[.]squarespace-dns[.]com$|^ns-cloud-[a-z][0-9]+[.]googledomains[.]com$/,
    page: () => 'https://account.squarespace.com/domains',
    where: (zone) =>
      `Sign in to Squarespace and open ${b('Domains')}, then ${b(zone)} → ${
        b('DNS')
      } → ` +
      `${b('Custom Records')} → ${
        b('Add Record')
      }, once for each record. Put the Value ` +
      `in ${b('Data')}, and type the Name as shown.`,
  },
  // Namecheap, for its registrar DNS. Nameservers: verified only on
  // namecheap.com's own zone, looked up live (edns3 and
  // edns4.registrar-servers.com); customers' names are guessed. Bare: guessed
  // (the research says an ALIAS at the domain name works, from Namecheap's
  // article, which was not read here). Page and where: guessed.
  {
    name: 'namecheap',
    title: 'Namecheap',
    ns: /[.]registrar-servers[.]com$/,
    page: () => 'https://ap.www.namecheap.com/domains/list/',
    where: (zone) =>
      `Sign in to Namecheap and open ${b('Domain List')}, then ${
        b('Manage')
      } beside ` +
      `${b(zone)} → ${b('Advanced DNS')} → ${
        b('Add New Record')
      } under Host Records, ` +
      `once for each record. Type the Name in ${b('Host')} as shown.`,
    bare: 'ALIAS',
  },
  // Namecheap web hosting, on its shared plans. Nameservers: verified (a live
  // lookup of lovedfirst.org, on dns1 and dns2.namecheaphosting.com). Bare
  // (none), page and where: guessed.
  {
    name: 'namecheap-hosting',
    title: 'Namecheap',
    ns: /[.]namecheaphosting[.]com$/,
    page: () => 'https://ap.www.namecheap.com/',
    where: (zone) =>
      `Sign in to the cPanel of the hosting account for ${
        b(zone)
      }, open the DNS ` +
      'settings, and add each record. Type the Name as shown.',
  },
  // Hostinger. Nameservers: guessed (the research's dns-parking.com pattern; a
  // helper's report cites Hostinger's lookup article for it, not read here;
  // hostinger.com's own zone is on dns1 and dns2.hostinger.com, which this
  // pattern does not match). Bare (none), page and where: guessed.
  {
    name: 'hostinger',
    title: 'Hostinger',
    ns: /[.]dns-parking[.]com$/,
    page: () => 'https://hpanel.hostinger.com/',
    where: (zone) =>
      `Sign in to Hostinger, open the DNS records for ${
        b(zone)
      }, and add each record.`,
  },
  // Bluehost. Nameservers: guessed (the research's bluehost.com pattern; a
  // helper's report cites Bluehost's custom-nameservers article for NS1 and
  // NS2.BLUEHOST.COM, not read here). Bare (none), page and where: guessed.
  {
    name: 'bluehost',
    title: 'Bluehost',
    ns: /[.]bluehost[.]com$/,
    page: () => 'https://my.bluehost.com/',
    where: (zone) =>
      `Sign in to the Bluehost Portal, open ${b('Domains')}, choose ${
        b(zone)
      }, and add each ` +
      `record under ${b('DNS')} settings.`,
  },
  // HostGator. Nameservers: guessed (the research's pattern; a helper's report
  // says no HostGator page it could open names a customer's nameservers). Page,
  // bare (none) and where: guessed.
  {
    name: 'hostgator',
    title: 'HostGator',
    ns: /[.]hostgator[.]com$/,
    page: () => 'https://portal.hostgator.com/',
    where: (zone) =>
      `Sign in to the HostGator Customer Portal, open ${b('Domains')}, choose ${
        b(zone)
      }, ` +
      `and add each record under ${b('DNS')} settings.`,
  },
  // DreamHost. Nameservers: verified only on dreamhost.com, DreamHost's own
  // zone, looked up live (ns1, ns2 and ns3.dreamhost.com); customers' names are
  // guessed. Bare (none), page and where: guessed.
  {
    name: 'dreamhost',
    title: 'DreamHost',
    ns: /[.]dreamhost[.]com$/,
    page: () => 'https://panel.dreamhost.com/',
    where: (zone) =>
      `Sign in to the DreamHost panel, open the DNS settings for ${
        b(zone)
      }, and add each record.`,
  },
  // Homestead. Nameservers: verified (a live lookup of nottawatownship.org, on
  // ns3 and ns4.homestead.com). Bare (none), page and where: guessed.
  {
    name: 'homestead',
    title: 'Homestead',
    ns: /[.]homestead[.]com$/,
    page: () => 'https://www.homestead.com/',
    where: (zone) =>
      `Sign in to Homestead, open ${b('Domains')}, then ${b(zone)} → ${
        b('Advanced DNS')
      }, ` +
      'and add each record.',
  },
  // Gandi, on its LiveDNS nameservers, named ns-N-x.gandi.net. Nameservers:
  // verified (a live lookup of stratechery.com, on ns-15-a, ns-78-b and
  // ns-10-c.gandi.net). Classic nameservers (a.dns.gandi.net) are left out: the
  // research says an ALIAS does not work on them. Bare: guessed (the research
  // says an ALIAS at the domain name works on LiveDNS and breaks DNSSEC there;
  // a helper's report adds that the value needs a final dot and that no A or
  // AAAA record may sit at the domain name, which pointAt does not add; none of
  // that was read here). Page and where: guessed.
  {
    name: 'gandi',
    title: 'Gandi',
    ns: /^ns-[0-9]+-[a-z][.]gandi[.]net$/,
    page: () => 'https://admin.gandi.net/',
    where: (zone) =>
      `Sign in to Gandi, open ${b(zone)}, then ${
        b('DNS Records')
      }, and add each record.`,
    bare: 'ALIAS',
  },
  // Name.com. Nameservers: guessed. ns1 to ns4.name.com resolve in a live
  // lookup, which shows the hosts exist, not that customers use them; a
  // helper's report cites two 2016 Name.com posts for them, not read here.
  // Bare: guessed (the research cites Name.com's ANAME article, and says it
  // read the title, not the body). Page and where: guessed.
  {
    name: 'name-com',
    title: 'Name.com',
    ns: /^ns[1-4][.]name[.]com$/,
    page: () => 'https://www.name.com/account/domains',
    where: (zone) =>
      `Sign in to Name.com, open ${b('My Domains')}, then ${b(zone)} → ${
        b('DNS Records')
      }, ` +
      'and add each record. Type the Name as shown.',
    bare: 'ANAME',
  },
  // Wix. Nameservers: guessed (the research's wixdns.net; wix.com's own zone is
  // on nsone.net names, which this pattern does not match). Bare: guessed
  // (none, because the research says Wix offers no ALIAS record; not read
  // here). Page and where: guessed.
  {
    name: 'wix',
    title: 'Wix',
    ns: /[.]wixdns[.]net$/,
    page: () => 'https://manage.wix.com/account/domains',
    where: (zone) =>
      `Sign in to Wix and open ${b('Domains')}, then ${
        b('Domain Actions')
      } beside ${b(zone)} → ` +
      `${
        b('Manage DNS records')
      }, and add each record in the section for each record type. ` +
      'For @, leave Host Name blank.',
  },
  // Network Solutions. Nameservers, page, where and bare: guessed.
  {
    name: 'network-solutions',
    title: 'Network Solutions',
    ns: /[.]worldnic[.]com$/,
    page: () => 'https://www.networksolutions.com/manage-it/dns.jsp',
    where: (zone) =>
      `Sign in to Network Solutions and open ${b('My Domain Names')}, then ${
        b(zone)
      } → ` +
      `${b('Manage')} beside ${
        b('Advanced DNS Records')
      }, and add each record.`,
  },
  // Porkbun. Nameservers: guessed (the research's ns.porkbun.com; porkbun.com's
  // own zone is on awsdns names, which this pattern does not match). Bare:
  // guessed (an ALIAS at the domain name, as the research has it; not read
  // here). Page and where: guessed.
  {
    name: 'porkbun',
    title: 'Porkbun',
    ns: /[.]ns[.]porkbun[.]com$/,
    page: () => 'https://porkbun.com/account/domainsSpeedy',
    where: (zone) =>
      `Sign in to Porkbun, open ${b('Domain Management')}, then ${
        b('DNS')
      } beside ${b(zone)}, ` +
      `and add each record. Type the Name in ${
        b('Host')
      } (blank for @) and the Value in ${b('Answer')}.`,
    bare: 'ALIAS',
  },
  // Hover. Nameservers: guessed. hover.com's own zone is on trs-dns.com and
  // trs-dns.net names, which this pattern does not match, and that says nothing
  // about customers' names. Bare: guessed (none, because the research says
  // Hover cannot take a CNAME at the domain name; not read here). Page and
  // where: guessed.
  {
    name: 'hover',
    title: 'Hover',
    ns: /[.]hover[.]com$/,
    page: () => 'https://www.hover.com/control_panel/domains',
    where: (zone) =>
      `Sign in to Hover and open ${b(zone)} → ${b('DNS')} → ${
        b('Add a record')
      }, once for each record.`,
  },
  // Amazon Route 53. Nameservers: verified (a live lookup of porkbun.com, on
  // awsdns names). Page: guessed (the AWS console's hosted-zones address; not
  // opened). Bare: guessed. The research says an alias at the domain name
  // reaches only selected AWS resources and records in the same zone, which was
  // not read here, so it is listed as taking none. Where: guessed.
  {
    name: 'route53',
    title: 'Amazon Route 53',
    ns: /[.]awsdns-[0-9]+[.](?:com|net|org|co[.]uk)$/,
    page: () => 'https://console.aws.amazon.com/route53/v2/hostedzones',
    where: (zone) =>
      `Sign in to AWS, open Route 53, open ${b(zone)}, then ${
        b('Create record')
      }, ` +
      'once for each record.',
  },
  // IONOS. Nameservers: verified only on ionos.com's own zone, looked up live
  // (ui-dns names); customers' names are guessed. Page, where and bare (none):
  // guessed.
  {
    name: 'ionos',
    title: 'IONOS',
    ns: /[.]ui-dns[.](?:com|de|org|biz)$/,
    page: () => 'https://my.ionos.com/domains',
    where: (zone) =>
      `Sign in to IONOS and open ${b(zone)} under ${b('Domains')}, then ${
        b('DNS')
      }, and add each record.`,
  },
]

/** The provider whose nameservers these are, or undefined when none is known;
 * a domain split across providers is the first one's. */
export let dnsHostOf = (nameservers: string[]): DnsHost | undefined =>
  nameservers.map(plain).flatMap((ns) =>
    DNS_HOSTS.filter((h) => h.ns.test(ns))
  )[0]

/** `name` as a record's name in the zone `zone`: `@` for the zone itself, else
 * what comes before it. */
export let relative = (name: string, zone: string): string => {
  let n = plain(name), z = plain(zone)
  return n == z ? '@' : n.endsWith(`.${z}`) ? n.slice(0, -z.length - 1) : n
}

/** What to do where the provider is not known. */
let unknownWhere = (zone: string) =>
  `Sign in where the DNS for ${zone} is managed, usually the company the domain ` +
  'was bought from. Open the DNS settings there and add each record, typing the ' +
  'Name as shown; @ stands for the domain name.'

/** What to do about a record at the domain name where the provider is not known. */
let unknownApex =
  'If the provider refuses a record at the domain name, add the record type the ' +
  'provider offers for a name that points elsewhere, with the same value.'

/** The records as the provider names them, and the directions: `host`'s `where`,
 * or any provider's when it is unknown, with what to do at the domain name. A
 * provider that takes a record there gets its type; one that takes none gets no
 * record there. Kept for workers/yak's domains.ts, which still calls it. Each
 * record keeps what else it carries, such as `found`. */
export let pointAt = <R extends Rec>(
  records: R[],
  zone: string,
  host?: DnsHost,
): { records: R[]; directions: string } => {
  let named = records.map((r) => ({ ...r, name: relative(r.name, zone) }))
  let apex = (r: Rec) => r.type == 'CNAME' && r.name == '@'
  return {
    records: named
      .filter((r) => !(host && !host.bare && apex(r)))
      .map((r) => host?.bare && apex(r) ? { ...r, type: host.bare } : r),
    directions: [
      host ? host.where(zone) : unknownWhere(zone),
      !host && named.some(apex) ? unknownApex : '',
    ].filter(Boolean).join('\n\n'),
  }
}
