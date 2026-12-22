// A domain connected by its nameservers, through the whole kernel (D-518):
// domain_connect makes its zone at the Cloudflare stand-in and copies its mail
// records, domain_status says where the switch stands, and once the zone is
// active the platform attaches both names and writes their records itself.
import { equal, ok, test } from '@yaks/testing'
import {
  connector,
  dnsMx,
  dnsNs,
  fresh,
  meta,
  onPlus,
  seed,
  unique,
  zoneRecords,
  zoneState,
} from './probe.ts'

let k = await fresh({ CF_REGISTRAR_TOKEN: 'a-token' })
let slug = unique('zoned')
let domain = `${slug}.com`
let { cookie, eids } = await seed(k, [{ slug, apps: [] }])
await onPlus(k, eids[slug])
await dnsNs(k, domain, 'dns1.registrar-servers.com.')
await dnsMx(k, domain, '10 mx.fastmail.com.')
let agent = connector(k, cookie)
let connect = await agent.tool('domain_connect', {
  space: slug,
  hostname: domain,
})
let waiting = await agent.tool('domain_status', {
  space: slug,
  hostname: domain,
})
let copied = (await zoneRecords(k)).filter((r) => r.includes(domain))
await zoneState(k, domain, { status: 'active' })
await dnsNs(k, domain, 'ada.ns.cloudflare.com.')
let live = await agent.tool('domain_status', { space: slug, hostname: domain })
let written = (await zoneRecords(k)).filter((r) => r.includes(domain))

test('connecting a domain answers its registrar and nameservers, and copies its mail', () => {
  ok(connect.includes('Registrar: namecheap, inc.'), connect)
  ok(
    connect.includes('  ada.ns.cloudflare.com\n  bob.ns.cloudflare.com'),
    connect,
  )
  ok(connect.includes(`${domain} has email`), connect)
  equal(copied, [`MX ${domain} mx.fastmail.com`])
})

test('before the switch the domain waits at its registrar', () => {
  ok(
    waiting.includes(
      'Waiting for the nameservers to change at namecheap, inc.',
    ),
    waiting,
  )
})

test('once the zone is active, a look attaches both names and writes their records', () => {
  ok(live.includes('Live.'), live)
  ok(
    written.includes(`CNAME ${domain} origin.saas.yaks.app`),
    written.join('\n'),
  )
  ok(
    written.includes(`CNAME www.${domain} origin.saas.yaks.app`),
    written.join('\n'),
  )
  ok(written.includes(`MX ${domain} mx.fastmail.com`), written.join('\n'))
})

test('detaching leaves the zone, and the domain is no longer connected', async () => {
  await agent.tool('domain_detach', { space: slug, hostname: domain })
  equal(await meta(k).query(`.domain_zone.name=${domain}`), [])
  ok(await zoneState(k, domain))
})
