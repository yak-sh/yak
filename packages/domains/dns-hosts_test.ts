import { equal, test } from '@yaks/testing'
import { dnsHostOf, pointAt, relative } from './dns-hosts.ts'

let cname = (name: string) => ({
  type: 'CNAME',
  name,
  value: 'origin.saas.yaks.app',
})
let txt = (name: string) => ({ type: 'TXT', name, value: 'tok' })

test('a provider is told from its nameservers', () => {
  let of = (...ns: string[]) => dnsHostOf(ns)?.name
  equal(of('ns71.domaincontrol.com.', 'ns72.domaincontrol.com.'), 'godaddy')
  equal(of('BARBARA.NS.CLOUDFLARE.COM'), 'cloudflare')
  equal(of('ns-cloud-c1.googledomains.com'), 'squarespace')
  equal(of('nse4.squarespacedns.com'), 'squarespace')
  equal(of('dns1.registrar-servers.com'), 'namecheap')
  equal(of('ns2.wixdns.net'), 'wix')
  equal(of('ns51.worldnic.com'), 'network-solutions')
  equal(of('maceio.ns.porkbun.com'), 'porkbun')
  equal(of('ns-199.awsdns-24.com'), 'route53')
  equal(of('ns1.example.net'), undefined)
  equal(of(), undefined)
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

test('the directions are the provider’s, and say what to do at an apex', () => {
  let at = (name: string, ns: string[]) =>
    pointAt(
      [cname(name), txt(`_cf-custom-hostname.${name}`)],
      'ada.com',
      dnsHostOf(ns),
    )
  let www = at('www.ada.com', ['ns1.domaincontrol.com'])
  equal(www.records.map((r) => `${r.type} ${r.name}`), [
    'CNAME www',
    'TXT _cf-custom-hostname.www',
  ])
  equal(www.directions.includes('Domain Portfolio'), true)
  equal(www.directions.includes('can’t point'), false)
  // GoDaddy has nothing at the apex; Porkbun has ALIAS; Cloudflare flattens.
  equal(
    at('ada.com', ['ns1.domaincontrol.com']).directions.includes(
      'GoDaddy can’t point ada.com',
    ),
    true,
  )
  equal(at('ada.com', ['x.ns.porkbun.com']).records[0].type, 'ALIAS')
  equal(
    at('ada.com', ['x.ns.cloudflare.com']).directions.includes('can’t point'),
    false,
  )
  equal(at('ada.com', ['x.ns.cloudflare.com']).records[0], { ...cname('@') })
  // Unknown, the directions are any provider's.
  let any = at('ada.com', ['ns1.example.net'])
  equal(any.directions.includes('where ada.com’s DNS is managed'), true)
  equal(any.directions.includes('ALIAS or ANAME'), true)
})
