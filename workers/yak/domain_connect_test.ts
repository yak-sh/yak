// A domain connected by its nameservers, through the whole kernel (D-518):
// domain_connect makes its zone at the Cloudflare stand-in and copies its mail
// records, domain_status says where the switch stands, and once the zone is
// active the platform attaches both names and writes their records itself.
import { assertRejects } from '@std/assert'
import { equal, ok, test } from '@yaks/testing'
import { blockers, blockersHeld } from '@yaks/connections/blockers'
import { domainsOf, spaceDomains } from '@yaks/dashboard/space-pages'
import {
  attached,
  connector,
  dnsMx,
  dnsNs,
  domainState,
  meta,
  onPlus,
  reach,
  seed,
  spaceAct,
  unique,
  zoneRecords,
  zoneState,
} from './probe.ts'
import { stamp } from './directory.ts'
import { excluding } from './speaks.ts'
import { trashedDomain } from './domains.ts'
import { door, ticket } from '@yaks/directory/erase'
import { trashed, trashSpace } from './erase.ts'
import { previewed } from './newcomer.ts'
import { derivedEid } from '@yaks/graph/identity'
import type { Env } from './env.ts'
import { staffed } from './staff-probe.ts'

let env!: Env
let k = await staffed({
  BACKUP_ERASURES: '1',
  CF_REGISTRAR_TOKEN: 'a-token',
  CF_TENANT_UNIT: 'unit',
  CF_TENANT_TOKEN: 'tenant-token',
}, (e) => env = e)
let slug = unique('zoned')
let domain = `${slug}.com`
let owner = await seed(k, [{ slug, apps: [] }])
let { cookie, eids } = owner
// What the owner's pages are drawn from: their steps and their Domains rows.
// The steps are read first, since a Domains read takes a live domain's step
// away.
let rows = async (line: string) =>
  await (await reach(k, owner, `/query?q=${encodeURIComponent(line)}`)).json()
let pages = async () => ({
  steps: blockersHeld(await rows(blockers(eids[slug])), eids[slug])
    .filter((b) => b.of == 'domain'),
  domains: domainsOf(await rows(spaceDomains(eids[slug]))),
})
await onPlus(k, eids[slug])
// The space holds a preview rebuilt from the domain's present site.
await previewed(env, (await k.dir.space(slug))!, `https://www.${domain}/`)
await dnsNs(k, domain, 'dns1.namecheaphosting.com.')
await dnsMx(k, domain, '10 mx.fastmail.com.')
let agent = connector(k, cookie)
await agent.tool('domain_attach', { space: slug, hostname: domain })
let reserved = (await k.dir.hosts({ eid: eids[slug] })).find((h) =>
  h.name == domain
)!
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
let preview = (await k.dir.space(slug))!.preview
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

// A connected domain whose bare name serves while www, which it sends to, waits.
let half = `${unique('half')}.com`
await dnsNs(k, half, 'dns1.registrar-servers.com.')
await agent.tool('domain_connect', { space: slug, hostname: half })
await zoneState(k, half, { status: 'active' })
await dnsNs(k, half, 'ada.ns.cloudflare.com.')
await agent.tool('domain_status', { space: slug, hostname: half })
let www = (await k.dir.hosts({ eid: eids[slug] }))
  .find((h) => h.name == `www.${half}`)!
await domainState(k, www.name, { status: 'pending' })
await stamp(env, {
  entities: [{ entity: { eid: www.eid }, hostname: { stage: 'pending' } }],
})
let halfway = await pages()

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

test('domain_connect reuses a bare name reserved by domain_attach', () => {
  equal(reserved.mail, null)
  equal(unasked.find((h) => h.name == domain)?.eid, reserved.eid)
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

test('connecting the domain of a previewed site lifts the preview', () => {
  equal(preview, null)
})

test('a connected domain waiting on www says one line on its row and its step', () => {
  let row = halfway.domains.find((d) => d.name == half)!
  let step = halfway.steps.find((b) => b.title == `Connect ${half}`)!
  equal([row.stage, row.status], ['pending', step.directions])
})

test('a setup put away leaves no zone and no hostname waiting', () => {
  equal(putAway, { zone: null, hosts: [] })
})

test('a setup put away can be connected again', () => {
  equal(again, [idle, `www.${idle}`])
})

test('detaching leaves the zone, and the domain is no longer connected', async () => {
  await agent.tool('domain_detach', { space: slug, hostname: domain })
  let left = await meta(k).query(`.domain_zone.name=${domain}&?trashed`)
  equal(left.map((r) => !!r.trashed), [true])
  ok(await zoneState(k, domain))
})

// Two spaces of one person, `mine` and `second`, and a neighbor's. On the
// platform's account are three zones `mine` did not have made: a domain the
// neighbor bought and has since released the hostname of, one the neighbor
// connected, and one no row names, as the platform's other domains are.
let mine = unique('mine')
let second = unique('second')
let closing = unique('closing')
let us = await seed(k, [
  { slug: mine, apps: ['menu', 'cafe'] },
  { slug: second, apps: [] },
  { slug: closing, apps: [] },
])
let neighbor = unique('neighbor')
let them = await seed(k, [{ slug: neighbor, apps: [] }])
await onPlus(k, us.eids[mine])
let ours = connector(k, us.cookie)
let zoned = async (name: string) => {
  let made = await fetch(`${k.cloudflare}/zones`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
  await made.body?.cancel()
  return name
}
let bought = await zoned(`${unique('bought')}.com`)
let taken = await zoned(`${unique('taken')}.com`)
let unnamed = await zoned(`${unique('unnamed')}.com`)
await stamp(env, {
  entities: [
    {
      entity: { eid: crypto.randomUUID() },
      domain_order: { name: bought, space: them.eids[neighbor], live: true },
      domain_registered: { at: new Date().toISOString() },
    },
    {
      entity: { eid: crypto.randomUUID() },
      domain_zone: { name: taken, space: them.eids[neighbor] },
    },
  ],
})
await dnsMx(k, bought, '10 mx.fastmail.com.')
let claims = (name: string, space: string) =>
  meta(k).query(`.domain_zone.name=${name}&.domain_zone.space=${space}`)
// `mine`'s owner confirms the release of a hostname in its trash.
// Answers what the page said would go, and what it said once done.
let purged = async (name: string) => {
  let hosts = await k.dir.hosts((await k.dir.space(mine))!)
  let { eid } = hosts.find((h) => h.name == name)!
  let path = `/space/${mine}/confirm/domainerase/${eid}`
  let asked = await k.at('yaks.app', path, { headers: { cookie: us.cookie } })
  let page = await asked.text()
  let pressed = await k.at(
    'yaks.app',
    path,
    {
      method: 'POST',
      headers: {
        cookie: us.cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ confirm: name }),
    },
  )
  let done = await pressed.text()
  ok(done.includes('permanently released'), done)
  return { page, done }
}
// Attach a name to `mine`, put it in the trash and release it for good.
let released = async (name: string) => {
  await ours.tool('domain_attach', { space: mine, hostname: name })
  await ours.tool('domain_detach', { space: mine, hostname: name })
  await purged(name)
}

test('domain_connect leaves a zone another space bought as it was', async () => {
  let before = await zoneRecords(k)
  await assertRejects(
    () => ours.tool('domain_connect', { space: mine, hostname: bought }),
    Error,
    'already connected in another space',
  )
  equal(await zoneRecords(k), before)
  equal(await meta(k).query(`.domain_zone.name=${bought}`), [])
})

test('a domain exclusion is committed on release and finished after retained trash is purged', async () => {
  let name = `${unique('released')}.com`
  let space = (await k.dir.space(mine))!
  let who = { person: us.person, role: 'owner' } as const
  let box = excluding(env, k.dir)!
  await ours.tool('domain_attach', { space: mine, hostname: name })
  let zone = crypto.randomUUID()
  await stamp(env, {
    entities: [{
      entity: { eid: zone },
      domain_zone: { name, space: space.eid },
    }],
  })
  await ours.tool('domain_detach', { space: mine, hostname: name })
  let { eid } = (await k.dir.hosts(space)).find((h) => h.name == name)!
  let h = (await trashedDomain.find(k.dir, space, eid, env))!
  await assertRejects(
    () =>
      trashedDomain.act({ ...env, CF_ZONE: undefined }, k.dir, space, h, who),
  )
  equal(await box.next(), undefined)
  ok(await trashedDomain.find(k.dir, space, eid, env))
  let dir = {
    ...k.dir,
    purgeTrashEntities: () => Promise.reject(new Error('cut off')),
  }
  await assertRejects(
    () => trashedDomain.act(env, dir, space, h, who),
    Error,
    'cut off',
  )
  let event = (await box.next())!
  equal(event.addresses, [{ kind: 'hostname', id: eid }, {
    kind: 'domain_zone',
    id: zone,
  }])
  equal(await trashedDomain.find(k.dir, space, eid, env), null)
  await box.sent(event.id)
  equal((await box.cut('probe')).through, 0)
  ok(await trashed(env, { kind: 'erasure', eid: event.id }))
  equal(await k.dir.trash([eid]), [])
  equal((await box.cut('probe')).through, event.seq)
})

test('a confirmed purge leaves a zone another space connected', async () => {
  await released(taken)
  ok(await zoneState(k, taken))
  equal((await claims(taken, them.eids[neighbor])).length, 1)
})

test('a zone no row names is neither connected nor removed by a purge', async () => {
  await assertRejects(
    () => ours.tool('domain_connect', { space: mine, hostname: unnamed }),
    Error,
    'not set up for this space',
  )
  await released(unnamed)
  ok(await zoneState(k, unnamed))
})

test('a tenant-enabled customer connects only in its own managed account', async () => {
  let first = await zoneState(k, domain)
  let second = await zoneState(k, idle)
  if (!first || !second) throw new Error('Expected both customer zones')
  ok(first.account != env.CF_ACCOUNT)
  ok(first.account != second.account)
  let [claim] = await claims(domain, eids[slug])
  equal((claim.domain_zone as { account: string }).account, first.account)
  await agent.tool('domain_connect', { space: slug, hostname: domain })
  equal((await zoneState(k, domain))?.id, first.id)
})

test('without tenant access a new customer domain cannot use the platform account', async () => {
  let key = env.CF_TENANT_TOKEN
  let name = `${unique('records-only')}.com`
  try {
    env.CF_TENANT_TOKEN = undefined
    await assertRejects(
      () => ours.tool('domain_connect', { space: mine, hostname: name }),
      Error,
      'nameservers is not available',
    )
    equal(await zoneState(k, name), null)
    equal(await claims(name, us.eids[mine]), [])
    await ours.tool('domain_attach', { space: mine, hostname: `www.${name}` })
    ok(await k.dir.hostname(`www.${name}`))
  } finally {
    env.CF_TENANT_TOKEN = key
  }
})

test('a connected domain takes its zone along as it moves space', async () => {
  let name = `${unique('moving')}.com`
  await ours.tool('domain_connect', {
    space: mine,
    app: 'menu',
    hostname: name,
  })
  let original = await zoneState(k, name)
  if (!original) throw new Error('Expected the original zone')
  ok(original.account != env.CF_ACCOUNT)
  await ours.tool('app_transfer', { space: mine, app: 'menu', to: second })
  equal((await claims(name, us.eids[second])).length, 1)
  let offered = await spaceAct(k, us, us.eids[second], {
    offerDomain: { name, to: neighbor },
  })
  equal(offered.status, 200)
  let [offer] = await meta(k).query(`.domain_transfer.name=${name}`)
  let accepted = await k.at('yaks.app', `/${neighbor}/updates`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: them.cookie, origin: 'https://yaks.app' },
    body: new URLSearchParams({
      transfer: offer.entity.eid,
      answer: 'accept',
    }),
  })
  await accepted.body?.cancel()
  let [moved] = await claims(name, them.eids[neighbor])
  equal((moved.domain_zone as { account: string }).account, original.account)
  equal(await zoneState(k, name), original)
})

test('a purge of the bare name leaves www and mail answering, and the last name takes the zone', async () => {
  let name = `${unique('own')}.com`
  let www = `www.${name}`
  await dnsMx(k, name, '10 mx.fastmail.com.')
  await ours.tool('domain_connect', { space: mine, hostname: name })
  await zoneState(k, name, { status: 'active' })
  await ours.tool('domain_status', { space: mine, hostname: name })
  let held = async () => (await zoneRecords(k)).filter((r) => r.includes(name))
  ok((await held()).includes(`CNAME ${name} origin.saas.yaks.app`))

  await ours.tool('domain_detach', { space: mine, hostname: name })
  let first = await purged(name)
  ok(!first.page.includes('every DNS record'), first.page)
  ok(first.page.includes('stays until the last name'), first.page)
  ok(first.done.includes('stays here'), first.done)
  ok(await zoneState(k, name))
  let left = await held()
  ok(left.includes(`CNAME ${www} origin.saas.yaks.app`), left.join('\n'))
  ok(left.includes(`MX ${name} mx.fastmail.com`), left.join('\n'))
  ok(!left.includes(`CNAME ${name} origin.saas.yaks.app`), left.join('\n'))

  await ours.tool('domain_detach', { space: mine, hostname: www })
  let last = await purged(www)
  ok(last.page.includes(`every DNS record we hold for ${name}`), last.page)
  equal(await zoneState(k, name), null)
  equal(await claims(name, us.eids[mine]), [])
  // The name is free to connect again.
  await ours.tool('domain_connect', { space: mine, hostname: name })
  equal((await claims(name, us.eids[mine])).length, 1)
})

test('the hourly sweep writes a zone only the site of the space it was made for', async () => {
  let own = `${unique('swept')}.com`
  await ours.tool('domain_connect', { space: mine, hostname: own })
  // A zone of `mine`'s for a name it no longer holds, as erasing an app leaves
  // one, and the neighbor has since attached that name.
  let freed = await zoned(`${unique('freed')}.com`)
  await stamp(env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      domain_zone: { name: freed, space: us.eids[mine] },
    }],
  })
  await onPlus(k, them.eids[neighbor])
  await connector(k, them.cookie).tool('domain_attach', {
    space: neighbor,
    hostname: freed,
  })
  await zoneState(k, own, { status: 'active' })
  await zoneState(k, freed, { status: 'active' })
  await stamp(env, {
    entities: [{
      entity: { eid: derivedEid('domain zone sweep') },
      sweep: { kind: 'domain_zones' },
      fired: { at: new Date().toISOString() },
    }],
  })
  await k.settled()
  let written = (await zoneRecords(k)).filter((r) => r.startsWith('CNAME '))
  ok(written.includes(`CNAME ${own} origin.saas.yaks.app`), written.join('\n'))
  ok(!written.some((r) => r.startsWith(`CNAME ${freed} `)), written.join('\n'))
})

test('erasing an app leaves its domains with the space', async () => {
  let name = `${unique('cafe')}.com`
  let attachedName = `www.${unique('menu')}.com`
  await ours.tool('domain_connect', {
    space: mine,
    app: 'cafe',
    hostname: name,
  })
  await ours.tool('domain_attach', {
    space: mine,
    app: 'cafe',
    hostname: attachedName,
  })
  let [row] = await meta(k).query(
    `.app.space=${us.eids[mine]}&.app.slug=cafe`,
  )
  await ours.tool('app_delete', { space: mine, app: 'cafe' })
  let pressed = await k.at(
    'yaks.app',
    `/space/${mine}/confirm/app/${row.entity.eid}`,
    {
      method: 'POST',
      headers: {
        cookie: us.cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ confirm: 'cafe' }),
    },
  )
  ok((await pressed.text()).includes('is erased'))
  let hosts = (await k.dir.hosts({ eid: us.eids[mine] }))
    .filter((h) => h.name.endsWith(name))
  equal(hosts.map((h) => [h.space, h.serves]), [
    [us.eids[mine], null],
    [us.eids[mine], null],
  ])
  ok(await zoneState(k, name))
  let status = await ours.tool('domain_status', {
    space: mine,
    hostname: name,
  })
  ok(status.includes('domain_connect'), status)
  await ours.tool('domain_connect', { space: mine, hostname: name })
  // The attached name still has its row, so releasing it gives back its
  // custom hostname.
  let kept = (await k.dir.hosts({ eid: us.eids[mine] }))
    .find((h) => h.name == attachedName)
  equal([kept?.space, kept?.serves], [us.eids[mine], null])
  ok(await attached(k, attachedName))
  await ours.tool('domain_attach', {
    space: mine,
    hostname: attachedName,
  })
  equal(
    (await k.dir.hosts({ eid: us.eids[mine] }))
      .find((h) => h.name == attachedName)?.serves,
    us.eids[mine],
  )
  await ours.tool('domain_detach', { space: mine, hostname: attachedName })
  await purged(attachedName)
  equal(await attached(k, attachedName), false)
})

test('erasing a space names its connected domains, then frees them', async () => {
  let name = await zoned(`${unique('closed')}.com`)
  await stamp(env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      domain_zone: { name, space: us.eids[closing] },
    }, {
      entity: { eid: crypto.randomUUID() },
      hostname: {
        name: `shop.${name}`,
        space: us.eids[closing],
        stage: 'pending',
        verification: {},
        at: new Date().toISOString(),
      },
    }],
  })
  let space = (await k.dir.space(closing))!
  let person = us.person
  await trashSpace(env, k.dir, space, { person, role: 'owner' })
  let t = await ticket(space, person, env.SESSION_SECRET!, true)
  let page = door(closing, t).replace('https://yaks.app', '')
  let drawn = await k.at('yaks.app', page, { headers: { cookie: us.cookie } })
  let said = await drawn.text()
  ok(
    said.includes(`every DNS record we hold for ${name}`),
    said.slice(said.indexOf('<main')),
  )
  ok(await zoneState(k, name))
  let pressed = await k.at('yaks.app', `/space/${closing}/delete`, {
    method: 'POST',
    headers: {
      cookie: us.cookie,
      origin: 'https://yaks.app',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ t }),
  })
  await pressed.body?.cancel()
  equal(pressed.status, 200)
  equal(await zoneState(k, name), null)
  await onPlus(k, them.eids[neighbor])
  await connector(k, them.cookie).tool('domain_connect', {
    space: neighbor,
    hostname: name,
  })
  equal((await claims(name, them.eids[neighbor])).length, 1)
})
