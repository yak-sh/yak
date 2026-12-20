import { equal, test } from '@yaks/testing'
import { DNS_HOSTS, dnsHostOf, pointAt, relative } from './dns-hosts.ts'

let cname = (name: string) => ({
  type: 'CNAME',
  name,
  value: 'origin.saas.yaks.app',
})
let txt = (name: string) => ({ type: 'TXT', name, value: 'tok' })
let at = (name: string, ns: string[]) =>
  pointAt(
    [cname(name), txt(`_cf-custom-hostname.${name}`)],
    'ada.com',
    dnsHostOf(ns),
  )

test('a provider is told from its nameservers', () => {
  let of = (...ns: string[]) => dnsHostOf(ns)?.name
  equal(of('ns71.domaincontrol.com.', 'ns72.domaincontrol.com.'), 'godaddy')
  equal(of('BARBARA.NS.CLOUDFLARE.COM'), 'cloudflare')
  equal(of('nse4.squarespacedns.com'), 'squarespace')
  equal(of('ns-cloud-c1.googledomains.com'), 'squarespace')
  equal(
    of('edns3.registrar-servers.com', 'edns4.registrar-servers.com'),
    'namecheap',
  )
  equal(
    of('dns1.namecheaphosting.com', 'dns2.namecheaphosting.com'),
    'namecheap-hosting',
  )
  equal(of('ns1.dns-parking.com'), 'hostinger')
  equal(of('NS1.BLUEHOST.COM', 'NS2.BLUEHOST.COM'), 'bluehost')
  equal(of('ns1.hostgator.com', 'ns2.hostgator.com'), 'hostgator')
  equal(of('ns1.dreamhost.com', 'ns3.dreamhost.com'), 'dreamhost')
  equal(of('ns3.homestead.com', 'ns4.homestead.com'), 'homestead')
  equal(of('ns-15-a.gandi.net', 'ns-78-b.gandi.net'), 'gandi')
  equal(of('a.dns.gandi.net'), undefined)
  equal(of('ns1.name.com', 'ns4.name.com'), 'name-com')
  equal(of('ns4.wixdns.net', 'ns5.wixdns.net'), 'wix')
  equal(of('ns51.worldnic.com'), 'network-solutions')
  equal(of('maceio.ns.porkbun.com'), 'porkbun')
  equal(of('ns-199.awsdns-24.com'), 'route53')
  equal(of('ns1045.ui-dns.com'), 'ionos')
  equal(of('ns1.example.net'), undefined)
  equal(of(), undefined)
})

test('a Namecheap web host is Namecheap', () => {
  equal(dnsHostOf(['dns1.namecheaphosting.com'])?.title, 'Namecheap')
})

test('a record is named as its zone names it', () => {
  equal(relative('www.ada.com', 'ada.com'), 'www')
  equal(relative('ada.com.', 'ada.com'), '@')
  equal(
    relative('_cf-custom-hostname.www.ada.com', 'ada.com'),
    '_cf-custom-hostname.www',
  )
  equal(relative('ada.org', 'ada.com'), 'ada.org')
})

test('a provider that takes a record at the domain name gets the type it takes', () => {
  equal(at('ada.com', ['x.ns.cloudflare.com']).records[0], cname('@'))
  equal(at('ada.com', ['dns1.registrar-servers.com']).records[0].type, 'ALIAS')
  equal(at('ada.com', ['maceio.ns.porkbun.com']).records[0].type, 'ALIAS')
  equal(at('ada.com', ['ns-15-a.gandi.net']).records[0].type, 'ALIAS')
  equal(at('ada.com', ['ns1.name.com']).records[0].type, 'ANAME')
})

test('a provider that forwards takes no record at the domain name', () => {
  let apex = at('ada.com', ['ns1.domaincontrol.com'])
  equal(apex.records.map((r) => r.type), ['TXT'])
  equal(
    apex.directions.includes(
      'Set the forward from ada.com to https://www.ada.com.',
    ),
    true,
  )
})

test('a record for www is written as its provider names it', () => {
  let www = at('www.ada.com', ['ns1.domaincontrol.com'])
  equal(www.records.map((r) => `${r.type} ${r.name}`), [
    'CNAME www',
    'TXT _cf-custom-hostname.www',
  ])
  equal(www.directions.includes('Domain Portfolio'), true)
  equal(www.directions.includes('Set the forward'), false)
})

test('every provider says how it points the domain name at the site', () => {
  equal(
    DNS_HOSTS.filter((host) => {
      if ('type' in host.bare) return !/^[A-Z]+$/.test(host.bare.type)
      return !host.bare.forward('ada.com').includes('https://www.ada.com')
    }).map((host) => host.name),
    [],
  )
})

test('a provider we do not know gets the directions for any provider', () => {
  let any = at('ada.com', ['ns1.example.net'])
  equal(any.records[0].type, 'CNAME')
  equal(
    any.directions.includes('Sign in where the DNS for ada.com is managed'),
    true,
  )
  equal(any.directions.includes('refuses a record at the domain name'), true)
})

test('a provider that takes the domain name as a CNAME sends no forward', () => {
  let cf = at('ada.com', ['x.ns.cloudflare.com'])
  equal(cf.records[0], cname('@'))
  equal(cf.directions.includes('Set the forward'), false)
  equal(cf.directions.includes('refuses a record'), false)
})
