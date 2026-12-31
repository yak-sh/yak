/**
 * Where a domain's DNS is managed, told from its nameservers: the provider's
 * name, the page its records are edited on, and `bare`, how the provider points
 * the domain name itself (the one with no `www`) at the site. Data and pure
 * functions; looking the nameservers up is the host's.
 *
 * ```ts
 * import { dnsHostOf } from '@yaks/domains/dns-hosts'
 * import { assertEquals } from '@std/assert'
 * let host = dnsHostOf(['dns1.namecheaphosting.com', 'dns2.namecheaphosting.com'])
 * assertEquals(host?.title, 'Namecheap')
 * assertEquals(dnsHostOf(['ada.ns.cloudflare.com'])?.bare, 'CNAME')
 * ```
 *
 * @module
 */

import { plain } from './doh.ts'

/** A DNS record as a person adds it: its type, name and value. */
export type Rec = { type: string; name: string; value: string }

/** A DNS provider: its name, the nameservers that are its, the page its
 * records are edited on, and `bare`, the record type its form takes for the
 * domain name, absent where it takes none. */
export type DnsHost = {
  name: string
  title: string
  ns: RegExp
  page: (zone: string) => string
  bare?: string
}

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
  // domain name).
  {
    name: 'godaddy',
    title: 'GoDaddy',
    ns: /[.]domaincontrol[.]com$/,
    page: () => 'https://dcc.godaddy.com/manage/dns',
  },
  // Cloudflare. Nameservers: verified (a live lookup of yak.sh, on
  // ns.cloudflare.com names). Page: guessed (the research's form, with :account
  // and :zone, which the research says Cloudflare's docs show; not opened
  // here). Bare: guessed (the research says a CNAME at the domain name is
  // flattened).
  {
    name: 'cloudflare',
    title: 'Cloudflare',
    ns: /[.]ns[.]cloudflare[.]com$/,
    page: () => 'https://dash.cloudflare.com/?to=/:account/:zone/dns/records',
    bare: 'CNAME',
  },
  // Squarespace. Nameservers: verified only on squarespace.com's own zone,
  // looked up live (ns01 to ns04.squarespacedns.com); customers' names are
  // guessed, and so are the Google Domains names. Bare: guessed, as none (the
  // research says a record at the domain name stops DNSSEC, which is on by
  // default for Squarespace's domains). Page: guessed.
  {
    name: 'squarespace',
    title: 'Squarespace',
    ns:
      /[.]squarespacedns[.]com$|[.]squarespace-dns[.]com$|^ns-cloud-[a-z][0-9]+[.]googledomains[.]com$/,
    page: () => 'https://account.squarespace.com/domains',
  },
  // Namecheap, for its registrar DNS. Nameservers: verified only on
  // namecheap.com's own zone, looked up live (edns3 and
  // edns4.registrar-servers.com); customers' names are guessed. Bare: guessed
  // (the research says an ALIAS at the domain name works, from Namecheap's
  // article, which was not read here). Page: guessed.
  {
    name: 'namecheap',
    title: 'Namecheap',
    ns: /[.]registrar-servers[.]com$/,
    page: () => 'https://ap.www.namecheap.com/domains/list/',
    bare: 'ALIAS',
  },
  // Namecheap web hosting, on its shared plans. Nameservers: verified (a live
  // lookup of a domain hosted there, on dns1 and
  // dns2.namecheaphosting.com). Bare (none), page: guessed.
  {
    name: 'namecheap-hosting',
    title: 'Namecheap',
    ns: /[.]namecheaphosting[.]com$/,
    page: () => 'https://ap.www.namecheap.com/',
  },
  // Hostinger. Nameservers: guessed (the research's dns-parking.com pattern; a
  // helper's report cites Hostinger's lookup article for it, not read here;
  // hostinger.com's own zone is on dns1 and dns2.hostinger.com, which this
  // pattern does not match). Bare (none), page: guessed.
  {
    name: 'hostinger',
    title: 'Hostinger',
    ns: /[.]dns-parking[.]com$/,
    page: () => 'https://hpanel.hostinger.com/',
  },
  // Bluehost. Nameservers: guessed (the research's bluehost.com pattern; a
  // helper's report cites Bluehost's custom-nameservers article for NS1 and
  // NS2.BLUEHOST.COM, not read here). Bare (none), page: guessed.
  {
    name: 'bluehost',
    title: 'Bluehost',
    ns: /[.]bluehost[.]com$/,
    page: () => 'https://my.bluehost.com/',
  },
  // HostGator. Nameservers: guessed (the research's pattern; a helper's report
  // says no HostGator page it could open names a customer's nameservers). Page,
  // bare (none): guessed.
  {
    name: 'hostgator',
    title: 'HostGator',
    ns: /[.]hostgator[.]com$/,
    page: () => 'https://portal.hostgator.com/',
  },
  // DreamHost. Nameservers: verified only on dreamhost.com, DreamHost's own
  // zone, looked up live (ns1, ns2 and ns3.dreamhost.com); customers' names are
  // guessed. Bare (none), page: guessed.
  {
    name: 'dreamhost',
    title: 'DreamHost',
    ns: /[.]dreamhost[.]com$/,
    page: () => 'https://panel.dreamhost.com/',
  },
  // Homestead. Nameservers: verified (a live lookup of a
  // domain hosted there, on ns3 and ns4.homestead.com). Bare (none), page:
  // guessed.
  {
    name: 'homestead',
    title: 'Homestead',
    ns: /[.]homestead[.]com$/,
    page: () => 'https://www.homestead.com/',
  },
  // Gandi, on its LiveDNS nameservers, named ns-N-x.gandi.net. Nameservers:
  // verified (a live lookup of stratechery.com, on ns-15-a, ns-78-b and
  // ns-10-c.gandi.net). Classic nameservers (a.dns.gandi.net) are left out: the
  // research says an ALIAS does not work on them. Bare: guessed (the research
  // says an ALIAS at the domain name works on LiveDNS and breaks DNSSEC there;
  // a helper's report adds that the value needs a final dot and that no A or
  // AAAA record may sit at the domain name, which no setup adds; none of
  // that was read here). Page: guessed.
  {
    name: 'gandi',
    title: 'Gandi',
    ns: /^ns-[0-9]+-[a-z][.]gandi[.]net$/,
    page: () => 'https://admin.gandi.net/',
    bare: 'ALIAS',
  },
  // Name.com. Nameservers: guessed. ns1 to ns4.name.com resolve in a live
  // lookup, which shows the hosts exist, not that customers use them; a
  // helper's report cites two 2016 Name.com posts for them, not read here.
  // Bare: guessed (the research cites Name.com's ANAME article, and says it
  // read the title, not the body). Page: guessed.
  {
    name: 'name-com',
    title: 'Name.com',
    ns: /^ns[1-4][.]name[.]com$/,
    page: () => 'https://www.name.com/account/domains',
    bare: 'ANAME',
  },
  // Wix. Nameservers: guessed (the research's wixdns.net; wix.com's own zone is
  // on nsone.net names, which this pattern does not match). Bare: guessed
  // (none, because the research says Wix offers no ALIAS record; not read
  // here). Page: guessed.
  {
    name: 'wix',
    title: 'Wix',
    ns: /[.]wixdns[.]net$/,
    page: () => 'https://manage.wix.com/account/domains',
  },
  // Network Solutions. Nameservers, page and bare: guessed.
  {
    name: 'network-solutions',
    title: 'Network Solutions',
    ns: /[.]worldnic[.]com$/,
    page: () => 'https://www.networksolutions.com/manage-it/dns.jsp',
  },
  // Porkbun. Nameservers: verified in its API's own answers (2026-12-30): its
  // documentation names maceio, curitiba, salvador and fortaleza under
  // ns.porkbun.com, and its sandbox gives a zone the same four under
  // porkbun.com. Bare: verified in the sandbox, an ALIAS at the domain name
  // beside MX, TXT and CAA records. Page: guessed.
  {
    name: 'porkbun',
    title: 'Porkbun',
    ns: /^(?:maceio|curitiba|salvador|fortaleza)(?:[.]ns)?[.]porkbun[.]com$/,
    page: () => 'https://porkbun.com/account/domainsSpeedy',
    bare: 'ALIAS',
  },
  // Hover. Nameservers: guessed. hover.com's own zone is on trs-dns.com and
  // trs-dns.net names, which this pattern does not match, and that says nothing
  // about customers' names. Bare: guessed (none, because the research says
  // Hover cannot take a CNAME at the domain name; not read here). Page:
  // guessed.
  {
    name: 'hover',
    title: 'Hover',
    ns: /[.]hover[.]com$/,
    page: () => 'https://www.hover.com/control_panel/domains',
  },
  // Amazon Route 53. Nameservers: verified (a live lookup of porkbun.com, on
  // awsdns names). Page: guessed (the AWS console's hosted-zones address; not
  // opened). Bare: guessed. The research says an alias at the domain name
  // reaches only selected AWS resources and records in the same zone, which was
  // not read here, so it is listed as taking none.
  {
    name: 'route53',
    title: 'Amazon Route 53',
    ns: /[.]awsdns-[0-9]+[.](?:com|net|org|co[.]uk)$/,
    page: () => 'https://console.aws.amazon.com/route53/v2/hostedzones',
  },
  // IONOS. Nameservers: verified only on ionos.com's own zone, looked up live
  // (ui-dns names); customers' names are guessed. Page and bare (none):
  // guessed.
  {
    name: 'ionos',
    title: 'IONOS',
    ns: /[.]ui-dns[.](?:com|de|org|biz)$/,
    page: () => 'https://my.ionos.com/domains',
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
