// A domain connected by its nameservers, through the whole kernel (D-518):
// domain_connect makes its zone at the Cloudflare stand-in and copies its mail
// records, domain_status says where the switch stands, and once the zone is
// active the platform attaches both names and writes their records itself.
import { equal, ok, test } from '@yaks/testing'
import { blockers, blockersHeld } from '@yaks/platform/blockers'
import { domainsOf, spaceDomains } from '@yaks/platform/space-pages'
import {
  connector,
  dnsMx,
  dnsNs,
  fresh,
  meta,
  onPlus,
  reach,
  seed,
  unique,
  zoneRecords,
  zoneState,
} from './probe.ts'
import { stamp } from './directory.ts'
import type { Env } from './env.ts'
import { derivedEid } from '@yaks/graph/identity'

let env!: Env
let k = await fresh({ CF_REGISTRAR_TOKEN: 'a-token' }, (e) => env = e)
let slug = unique('zoned')
let domain = `${slug}.com`
let owner = await seed(k, [{ slug, apps: [] }])
let { cookie, eids } = owner
// What the owner's pages are drawn from: their Domains rows and their steps.
let rows = async (line: string) =>
  await (await reach(k, owner, `/query?q=${encodeURIComponent(line)}`)).json()
let pages = async () => ({
  domains: domainsOf(await rows(spaceDomains(eids[slug]))),
  steps: blockersHeld(await rows(blockers(eids[slug])), eids[slug])
    .filter((b) => b.of == 'domain'),
})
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
let before = await pages()
let unasked = await k.dir.hosts({ eid: eids[slug] })
await zoneState(k, domain, { status: 'active' })
await dnsNs(k, domain, 'ada.ns.cloudflare.com.')
let live = await agent.tool('domain_status', { space: slug, hostname: domain })
let written = (await zoneRecords(k)).filter((r) => r.includes(domain))
let after = await pages()

// A second domain nobody switches, found by the sweep past its 25 days.
let idle = `${unique('idle')}.com`
await dnsNs(k, idle, 'dns1.registrar-servers.com.')
await agent.tool('domain_connect', { space: slug, hostname: idle })
await zoneState(k, idle, {
  created_on: new Date(Date.now() - 26 * 86_400_000).toISOString(),
})
await stamp(env, {
  entities: [{
    entity: { eid: derivedEid('domain zone sweep') },
    sweep: { kind: 'domain_zones' },
    fired: { at: new Date().toISOString() },
  }],
})
await k.settled()
let putAway = {
  zone: await zoneState(k, idle),
  hosts: (await k.dir.hosts({ eid: eids[slug] }))
    .filter((h) => h.name.endsWith(idle)),
}
// And asks for it again, as the note says to.
await agent.tool('domain_connect', { space: slug, hostname: idle })
let again = (await k.dir.hosts({ eid: eids[slug] }))
  .filter((h) => h.name.endsWith(idle)).map((h) => h.name).sort()

// A domain whose old host sends www to the bare name.
let naked = `${unique('naked')}.com`
await dnsNs(k, naked, 'dns1.registrar-servers.com.')
let fetched = env.SITE_FETCH
env.SITE_FETCH = ((url: string) =>
  Promise.resolve(
    url == `https://www.${naked}/`
      ? Response.redirect(`https://${naked}/`, 301)
      : new Response('their old site'),
  )) as typeof fetch
let told = await agent.tool('domain_connect', { space: slug, hostname: naked })
env.SITE_FETCH = fetched
let sent = (await k.dir.hosts({ eid: eids[slug] }))
  .filter((h) => h.name.endsWith(naked)).map((h) => [h.name, h.to ?? null])
  .sort()

test('a domain whose old site sends www to the bare name keeps that direction', () => {
  equal(sent, [[naked, null], [`www.${naked}`, naked]])
  ok(told.includes(`${naked} will serve it and www.${naked} will send`), told)
})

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

test('while it waits, Domains and Finish setting up say the switch in one line, and ask for no record', () => {
  let line = 'Waiting for the nameservers to change at namecheap, inc.'
  equal(
    before.domains.map((d) => [d.name, d.stage, d.status, d.records, d.hint]),
    [[domain, 'pending', line, undefined, undefined]],
  )
  equal(before.steps.length, 1)
  let [step] = before.steps
  equal(
    [step.title, step.state, step.go, step.href],
    [
      `Connect ${domain}`,
      'unpointed',
      'Continue with the Operator',
      `/${slug}/operator`,
    ],
  )
  ok(step.directions!.startsWith(`${line}\n`), step.directions)
  ok(
    step.directions!.includes(
      '- `ada.ns.cloudflare.com`\n- `bob.ns.cloudflare.com`',
    ),
    step.directions,
  )
  ok(step.directions!.includes('email keeps working'), step.directions)
  ok(
    !/CNAME|TXT|apex|ALIAS|flatten|origin\.saas/i.test(
      JSON.stringify([before.domains, step]),
    ),
  )
  // Looking provisioned nothing early: no hostname proves ownership yet.
  equal(unasked.map((h) => [h.stage, h.verified]), [['pending', null], [
    'pending',
    null,
  ]])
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

test('once live, the domain is one done step and its rows ask for nothing', () => {
  equal(after.steps.map((b) => [b.title, b.state]), [[
    `Connect ${domain}`,
    'done',
  ]])
  equal(
    after.domains.map((d) => [d.name, d.stage, d.records]),
    [[domain, 'active', undefined]],
  )
})

test('a setup put away leaves no zone and no hostname waiting', () => {
  equal(putAway, { zone: null, hosts: [] })
})

test('a setup put away can be connected again', () => {
  equal(again, [idle, `www.${idle}`])
})

test('detaching leaves the zone, and the domain is no longer connected', async () => {
  await agent.tool('domain_detach', { space: slug, hostname: domain })
  equal(await meta(k).query(`.domain_zone.name=${domain}`), [])
  ok(await zoneState(k, domain))
})
