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
 * assertEquals(dnsHostOf(['ada.ns.cloudflare.com'])?.bare, { type: 'CNAME' })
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

/** A DNS record as a person adds it: its type, name and value. */
export type Rec = { type: string; name: string; value: string }

/** A DNS provider: its name, the nameservers that are its, the page its
 * records are edited on, where to click there (Markdown, given the domain),
 * and `bare`, how it points the domain name at the site. `bare` is `{ type }`,
 * the record type its form takes for the domain name, or `{ forward }`, the
 * Markdown for its own setting that sends the domain to `https://www.<domain>`,
 * for a provider that takes no record there. `redirect` is the Markdown for sending
 * the domain to www at a provider that takes a record there and has its own
 * setting for that too (`forwardOf`). */
export type DnsHost = {
  name: string
  title: string
  ns: RegExp
  page: (zone: string) => string
  where: (zone: string) => string
  bare: { type: string } | { forward: (zone: string) => string }
  redirect?: (zone: string) => string
}

let b = (s: string) => `**${s}**`

/** A sentence that introduces numbered steps, then the steps. */
let steps = (lead: string, ...items: string[]) =>
  [lead, '', ...items.map((item, i) => `${i + 1}. ${item}`)].join('\n')

/** A `bare` that sends the domain name to www in the provider's own setting:
 * `title` names the provider and `open` says where that setting is. The last
 * step is the forward itself. */
let forwardVia = (title: string, open: (zone: string) => string) => ({
  forward: (zone: string) =>
    steps(
      `Send the domain name to www with the forwarding setting at ${title}.`,
      open(zone),
      `Set the forward from ${zone} to https://www.${zone}.`,
    ),
})

/** The providers known by their nameservers. A row's comments say what is
 * verified: a live DNS lookup or a link answered here, each named in the row.
 * Everything else is guessed, the research's claims included, until someone
 * reads the provider's own page signed in. A domain whose provider is not
 * listed gets the directions for an unknown provider. */
export let DNS_HOSTS: DnsHost[] = [
  // GoDaddy. Nameservers: guessed (domaincontrol.com: the research cites a third-party
  // page for it, dnstoolbox.app, not read here; godaddy.com's own zone is on cns1 and
  // cns2.godaddy.com, which this pattern does not match). Page: verified as a link:
  // /manage/dns answers a redirect to dcc.godaddy.com/control/dnsmanagement (curl,
  // 2026-12-19), not followed signed in. Bare: guessed (the research says GoDaddy
  // refuses a record at the domain name). Where and steps: guessed.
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
    bare: forwardVia(
      'GoDaddy',
      (zone) =>
        `Sign in to GoDaddy, open ${b('Domain Portfolio')}, then ${b(zone)} → ${
          b('Forwarding')
        }.`,
    ),
  },
  // Cloudflare. Nameservers: verified (a live lookup of yak.sh, on
  // ns.cloudflare.com names). Page: guessed (the research's form, with :account
  // and :zone, which the research says Cloudflare's docs show; not opened here).
  // Bare: guessed (the research says a CNAME at the domain name is flattened).
  // Where and proxy status: guessed.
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
    bare: { type: 'CNAME' },
  },
  // Squarespace. Nameservers: verified only on squarespace.com's own zone, looked
  // up live (ns01 to ns04.squarespacedns.com); customers' names are guessed, and
  // so are the Google Domains names. Bare: guessed as a forward (the research says
  // a record at the domain name stops DNSSEC, which is on by default for
  // Squarespace's domains). Page, where and steps: guessed.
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
    bare: forwardVia(
      'Squarespace',
      (zone) =>
        `Sign in to Squarespace, open ${b('Domains')}, then ${b(zone)} → ${
          b('Forwarding')
        }.`,
    ),
  },
  // Namecheap, for its registrar DNS. Nameservers: verified only on namecheap.com's
  // own zone, looked up live (edns3 and edns4.registrar-servers.com); customers'
  // names are guessed. Bare: guessed (the research says an ALIAS at the domain name
  // works, from Namecheap's article, which was not read here). Page and where:
  // guessed.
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
    bare: { type: 'ALIAS' },
    // Verified: Namecheap's article on URL redirects (support/knowledgebase
    // article 385), read 2026-12-22. It also says a redirect of https:// works only
    // to a different destination domain.
    redirect: (zone) =>
      steps(
        'Send the domain name to www with a redirect at Namecheap.',
        `Sign in to Namecheap and open ${b('Domain List')}, then ${
          b('Manage')
        } beside ${b(zone)} → ${b('Advanced DNS')}.`,
        `Under Host Records choose ${b('Add New Record')} → ${
          b('URL Redirect Record')
        }. Type @ in ${b('Host')} and https://www.${zone} in ${
          b('Value')
        }, choose ${b('Permanent (301)')}, and save.`,
        'Remove any other A, ALIAS or CNAME record whose Host is @. Leave the ' +
          'MX and TXT records, which carry email.',
      ),
  },
  // Namecheap web hosting, on its shared plans. Nameservers: verified (a live
  // lookup of lovedfirst.org, on dns1 and dns2.namecheaphosting.com). Bare, page,
  // where and steps: guessed.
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
    // Forward and its labels verified: Namecheap's article on redirects in
    // cPanel (support/knowledgebase article 9257), read 2026-12-22.
    bare: {
      forward: (zone) =>
        steps(
          'Send the domain name to www with a redirect in Namecheap hosting.',
          `Sign in to the cPanel of the hosting account for ${b(zone)} and ` +
            `open ${b('Domains')} → ${b('Redirects')}.`,
          `Choose ${b('Permanent (301)')} and ${b(zone)}, and type ` +
            `https://www.${zone} in ${b('Redirects to')}.`,
          `Choose ${b('Do Not Redirect www.')}, tick ${
            b('Wild Card Redirect')
          }, and choose ${b('Add')}.`,
        ),
    },
  },
  // Hostinger. Nameservers: guessed (the research's dns-parking.com pattern; a
  // helper's report cites Hostinger's lookup article for it, not read here;
  // hostinger.com's own zone is on dns1 and dns2.hostinger.com, which this pattern
  // does not match). Bare, page, where and steps: guessed.
  {
    name: 'hostinger',
    title: 'Hostinger',
    ns: /[.]dns-parking[.]com$/,
    page: () => 'https://hpanel.hostinger.com/',
    where: (zone) =>
      `Sign in to Hostinger, open the DNS records for ${
        b(zone)
      }, and add each record.`,
    bare: forwardVia(
      'Hostinger',
      (zone) => `In hPanel, open the forwarding setting for ${b(zone)}.`,
    ),
  },
  // Bluehost. Nameservers: guessed (the research's bluehost.com pattern; a helper's
  // report cites Bluehost's custom-nameservers article for NS1 and NS2.BLUEHOST.COM,
  // not read here). Bare, page, where and steps: guessed.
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
    bare: forwardVia(
      'Bluehost',
      (zone) =>
        `In the Bluehost Portal, find the forwarding setting for ${b(zone)}.`,
    ),
  },
  // HostGator. Nameservers: guessed (the research's pattern; a helper's report says
  // no HostGator page it could open names a customer's nameservers). Page, bare,
  // where and steps: guessed.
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
    bare: forwardVia(
      'HostGator',
      (zone) =>
        `In the HostGator Customer Portal, find the forwarding setting for ${
          b(zone)
        }.`,
    ),
  },
  // DreamHost. Nameservers: verified only on dreamhost.com, DreamHost's own zone,
  // looked up live (ns1, ns2 and ns3.dreamhost.com); customers' names are guessed.
  // Bare, page, where and steps: guessed.
  {
    name: 'dreamhost',
    title: 'DreamHost',
    ns: /[.]dreamhost[.]com$/,
    page: () => 'https://panel.dreamhost.com/',
    where: (zone) =>
      `Sign in to the DreamHost panel, open the DNS settings for ${
        b(zone)
      }, and add each record.`,
    bare: forwardVia(
      'DreamHost',
      (zone) =>
        `In the DreamHost panel, find the forwarding setting for ${b(zone)}.`,
    ),
  },
  // Homestead. Nameservers: verified (a live lookup of nottawatownship.org, on ns3
  // and ns4.homestead.com). Bare, page, where and steps: guessed.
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
    bare: forwardVia(
      'Homestead',
      (zone) => `In Homestead, find the forwarding setting for ${b(zone)}.`,
    ),
  },
  // Gandi, on its LiveDNS nameservers, named ns-N-x.gandi.net. Nameservers:
  // verified (a live lookup of stratechery.com, on ns-15-a, ns-78-b and
  // ns-10-c.gandi.net). Classic nameservers (a.dns.gandi.net) are left out: the
  // research says an ALIAS does not work on them. Bare: guessed (the research says an
  // ALIAS at the domain name works on LiveDNS and breaks DNSSEC there; a helper's
  // report adds that the value needs a final dot and that no A or AAAA record may sit
  // at the domain name, which pointAt does not add; none of that was read here).
  // Page and where: guessed.
  {
    name: 'gandi',
    title: 'Gandi',
    ns: /^ns-[0-9]+-[a-z][.]gandi[.]net$/,
    page: () => 'https://admin.gandi.net/',
    where: (zone) =>
      `Sign in to Gandi, open ${b(zone)}, then ${
        b('DNS Records')
      }, and add each record.`,
    bare: { type: 'ALIAS' },
  },
  // Name.com. Nameservers: guessed. ns1 to ns4.name.com resolve in a live lookup,
  // which shows the hosts exist, not that customers use them; a helper's report cites
  // two 2016 Name.com posts for them, not read here. Bare: guessed (the research cites
  // Name.com's ANAME article, and says it read the title, not the body). Page and
  // where: guessed.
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
    bare: { type: 'ANAME' },
  },
  // Wix. Nameservers: guessed (the research's wixdns.net; wix.com's own zone is on
  // nsone.net names, which this pattern does not match). Bare: guessed (a forward,
  // because the research says Wix offers no ALIAS record; not read here). Page,
  // where and steps: guessed.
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
    bare: forwardVia(
      'Wix',
      (zone) =>
        `In Wix, open ${b('Domains')}, then ${b('Domain Actions')} beside ${
          b(zone)
        } → ${b('Forwarding')}.`,
    ),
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
    bare: forwardVia(
      'Network Solutions',
      (zone) =>
        `In Network Solutions, find the forwarding setting for ${b(zone)}.`,
    ),
  },
  // Porkbun. Nameservers: guessed (the research's ns.porkbun.com; porkbun.com's own
  // zone is on awsdns names, which this pattern does not match). Bare: guessed (an
  // ALIAS at the domain name, as the research has it; not read here). Page and
  // where: guessed.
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
    bare: { type: 'ALIAS' },
  },
  // Hover. Nameservers: guessed. hover.com's own zone is on trs-dns.com and
  // trs-dns.net names, which this pattern does not match, and that says nothing
  // about customers' names. Bare: guessed (a forward, because the research says
  // Hover cannot take a CNAME at the domain name; not read here). Page, where and
  // steps: guessed.
  {
    name: 'hover',
    title: 'Hover',
    ns: /[.]hover[.]com$/,
    page: () => 'https://www.hover.com/control_panel/domains',
    where: (zone) =>
      `Sign in to Hover and open ${b(zone)} → ${b('DNS')} → ${
        b('Add a record')
      }, once for each record.`,
    bare: forwardVia(
      'Hover',
      (zone) =>
        `In Hover, open ${b(zone)} and find the ${b('Forwarding')} setting.`,
    ),
  },
  // Amazon Route 53. Nameservers: verified (a live lookup of porkbun.com, on awsdns
  // names). Page: guessed (the AWS console's hosted-zones address; not opened).
  // Bare: guessed. The research says an alias at the domain name reaches only
  // selected AWS resources and records in the same zone, which was not read here,
  // so the text says to forward from another host. Where: guessed.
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
    bare: {
      forward: (zone: string) =>
        `Route 53 cannot point ${zone} at www with a record, so forward ${zone} to https://www.${zone} from another host.`,
    },
  },
  // IONOS. Nameservers: verified only on ionos.com's own zone, looked up live (ui-dns
  // names); customers' names are guessed. Page, where, bare and steps: guessed.
  {
    name: 'ionos',
    title: 'IONOS',
    ns: /[.]ui-dns[.](?:com|de|org|biz)$/,
    page: () => 'https://my.ionos.com/domains',
    where: (zone) =>
      `Sign in to IONOS and open ${b(zone)} under ${b('Domains')}, then ${
        b('DNS')
      }, and add each record.`,
    bare: forwardVia(
      'IONOS',
      (zone) =>
        `In IONOS, open ${b(zone)} under ${b('Domains')} and find the ${
          b('Forwarding')
        } setting.`,
    ),
  },
]

let plain = (name: string) => name.toLowerCase().replace(/[.]$/, '')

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

/** How a person sends the domain `zone` to https://www.`zone` at its DNS
 * provider: that provider's own setting where the table has its words, else
 * what to look for.
 *
 * ```ts
 * import { dnsHostOf, forwardOf } from '@yaks/domains/dns-hosts'
 * import { assert } from '@std/assert'
 * let namecheap = dnsHostOf(['dns1.registrar-servers.com'])
 * assert(forwardOf('ada.com', namecheap).includes('URL Redirect Record'))
 * assert(forwardOf('ada.com').includes('https://www.ada.com'))
 * ```
 */
export let forwardOf = (zone: string, host?: DnsHost): string => {
  if (host?.redirect) return host.redirect(zone)
  if (host && 'forward' in host.bare) return host.bare.forward(zone)
  return steps(
    'Send the domain name to www with the forwarding setting where its DNS is ' +
      `managed${host ? `, at ${host.title}` : ''}.`,
    `Sign in there and find the setting called forwarding or redirect for ${
      b(zone)
    }.`,
    `Send ${zone} to https://www.${zone}, as a permanent (301) redirect. ` +
      'Leave any email records as they are.',
  )
}

/** What to do about a record at the domain name where the provider is not known. */
let unknownApex = (zone: string) =>
  'If the provider refuses a record at the domain name, add the record type the ' +
  'provider offers for a name that points elsewhere, with the same value. If the ' +
  `provider offers no such type, forward ${zone} to https://www.${zone} in the ` +
  'provider’s forwarding settings.'

/** The records as the provider names them, and the directions: `host`'s `where`,
 * or any provider's when it is unknown, then what to do at the domain name. A
 * provider that takes a record there gets its type; one that forwards takes no
 * record there, and its forwarding steps are the directions. Kept for
 * workers/yak's domains.ts, which still calls it. Each record keeps what else
 * it carries, such as `found`. */
export let pointAt = <R extends Rec>(
  records: R[],
  zone: string,
  host?: DnsHost,
): { records: R[]; directions: string } => {
  let named = records.map((r) => ({ ...r, name: relative(r.name, zone) }))
  let apex = (r: Rec) => r.type == 'CNAME' && r.name == '@'
  let bare = host?.bare
  let takes = bare && 'type' in bare ? bare.type : undefined
  let forward = bare && 'forward' in bare ? bare.forward(zone) : undefined
  let hint = !named.some(apex) || takes ? '' : (forward ?? unknownApex(zone))
  return {
    records: named
      .filter((r) => !(forward && apex(r)))
      .map((r) => takes && apex(r) ? { ...r, type: takes } : r),
    directions: [host ? host.where(zone) : unknownWhere(zone), hint]
      .filter(Boolean)
      .join('\n\n'),
  }
}
