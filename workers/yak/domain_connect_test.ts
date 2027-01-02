// A domain connected by its nameservers, through the whole kernel (D-518):
// domain_connect makes its zone at the Cloudflare stand-in and copies its mail
// records, domain_status says where the switch stands, and once the zone is
// active the platform attaches both names and writes their records itself.
import { assertRejects } from '@std/assert'
import { equal, ok, test } from '@yaks/testing'
import { blockers, blockersHeld } from '@yaks/connections/blockers'
import {
  accountsOf,
  domainAccounts,
  domainsOf,
  spaceDomains,
} from '@yaks/dashboard/space-pages'
import {
  connector,
  fresh,
  meta,
  onPlus,
  reach,
  seed,
  spaceAct,
  unique,
} from './probe.ts'
import { stamp } from './directory.ts'
import { excluding } from './speaks.ts'
import { customOf, look, trashedDomain } from './domains.ts'
import { door, ticket } from '@yaks/directory/erase'
import { trashed, trashSpace } from './erase.ts'
import { previewed } from './newcomer.ts'
import { derivedEid } from '@yaks/graph/identity'
import type { Env } from './env.ts'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { connect as giveKey, need } from '@yaks/connections'
import { install, seeds } from '@yaks/connections/integrations'
import { ctxOf } from './connections.ts'
import { porkbun } from '../../packages/porkbun/testing.ts'

let env!: Env
let k = await fresh({
  BACKUP_ERASURES: '1',
  CF_REGISTRAR_TOKEN: 'a-token',
  CF_TENANT_UNIT: 'unit',
  CF_TENANT_TOKEN: 'tenant-token',
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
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
k.dns.ns(domain, 'dns1.namecheaphosting.com.')
k.dns.mx(domain, '10 mx.fastmail.com.')
let agent = connector(k, cookie)
await agent.tool('domain_attach', { space: slug, hostname: domain })
let reserved = (await k.dir.hosts({ eid: eids[slug] })).find((h) =>
  h.name == domain
)!
await agent.tool('domain_connect', { space: slug, hostname: domain })
let connect = await agent.tool('domain_connect', {
  space: slug,
  hostname: domain,
  confirmed: true,
})
let waiting = await agent.tool('domain_status', {
  space: slug,
  hostname: domain,
})
let copied = k.cloudflare.records().filter((r) => r.includes(domain))
let before = await pages()
let unasked = await k.dir.hosts({ eid: eids[slug] })
k.cloudflare.zone(domain, { status: 'active' })
k.dns.ns(domain, 'ada.ns.cloudflare.com.')
let live = await agent.tool('domain_status', { space: slug, hostname: domain })
let written = k.cloudflare.records().filter((r) => r.includes(domain))
let preview = (await k.dir.space(slug))!.preview
let after = await pages()

// A second domain nobody switches, found by the sweep past its 25 days.
let idle = `${unique('idle')}.com`
k.dns.ns(idle, 'dns1.registrar-servers.com.')
await agent.tool('domain_connect', { space: slug, hostname: idle })
k.cloudflare.zone(idle, {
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
  zone: k.cloudflare.zone(idle),
  hosts: (await k.dir.hosts({ eid: eids[slug] }))
    .filter((h) => h.name.endsWith(idle)),
}
// And asks for it again, as the note says to.
await agent.tool('domain_connect', { space: slug, hostname: idle })
let again = (await k.dir.hosts({ eid: eids[slug] }))
  .filter((h) => h.name.endsWith(idle)).map((h) => h.name).sort()

// A domain whose old host sends www to the bare name.
let naked = `${unique('naked')}.com`
k.dns.ns(naked, 'dns1.registrar-servers.com.')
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
k.dns.ns(half, 'dns1.registrar-servers.com.')
await agent.tool('domain_connect', { space: slug, hostname: half })
k.cloudflare.zone(half, { status: 'active' })
k.dns.ns(half, 'ada.ns.cloudflare.com.')
await agent.tool('domain_status', { space: slug, hostname: half })
let www = (await k.dir.hosts({ eid: eids[slug] }))
  .find((h) => h.name == `www.${half}`)!
k.cloudflare.hostname(www.name, { status: 'pending' })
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
  ok(k.cloudflare.zone(domain))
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
  let made = await k.cloudflare.fetch(
    new Request('https://cloudflare.test/zones', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  )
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
k.dns.mx(bought, '10 mx.fastmail.com.')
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
  let before = k.cloudflare.records()
  await assertRejects(
    () => ours.tool('domain_connect', { space: mine, hostname: bought }),
    Error,
    'already connected in another space',
  )
  equal(k.cloudflare.records(), before)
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
  ok(k.cloudflare.zone(taken))
  equal((await claims(taken, them.eids[neighbor])).length, 1)
})

test('a zone no row names is neither connected nor removed by a purge', async () => {
  await assertRejects(
    () => ours.tool('domain_connect', { space: mine, hostname: unnamed }),
    Error,
    'not set up for this space',
  )
  await released(unnamed)
  ok(k.cloudflare.zone(unnamed))
})

test('a tenant-enabled customer connects only in its own managed account', async () => {
  let first = k.cloudflare.zone(domain)
  let second = k.cloudflare.zone(idle)
  if (!first || !second) throw new Error('Expected both customer zones')
  ok(first.account != env.CF_ACCOUNT)
  ok(first.account != second.account)
  let [claim] = await claims(domain, eids[slug])
  equal((claim.domain_zone as { account: string }).account, first.account)
  await agent.tool('domain_connect', { space: slug, hostname: domain })
  equal(k.cloudflare.zone(domain)?.id, first.id)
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
    equal(k.cloudflare.zone(name), null)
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
  let original = k.cloudflare.zone(name)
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
  equal(k.cloudflare.zone(name), original)
})

test('a purge of the bare name leaves www and mail answering, and the last name takes the zone', async () => {
  let name = `${unique('own')}.com`
  let www = `www.${name}`
  k.dns.mx(name, '10 mx.fastmail.com.')
  await ours.tool('domain_connect', { space: mine, hostname: name })
  k.cloudflare.zone(name, { status: 'active' })
  await ours.tool('domain_status', { space: mine, hostname: name })
  let held = () => k.cloudflare.records().filter((r) => r.includes(name))
  ok(held().includes(`CNAME ${name} origin.saas.yaks.app`))

  await ours.tool('domain_detach', { space: mine, hostname: name })
  let first = await purged(name)
  ok(!first.page.includes('every DNS record'), first.page)
  ok(first.page.includes('stays until the last name'), first.page)
  ok(first.done.includes('stays here'), first.done)
  ok(k.cloudflare.zone(name))
  let left = held()
  ok(left.includes(`CNAME ${www} origin.saas.yaks.app`), left.join('\n'))
  ok(left.includes(`MX ${name} mx.fastmail.com`), left.join('\n'))
  ok(!left.includes(`CNAME ${name} origin.saas.yaks.app`), left.join('\n'))

  await ours.tool('domain_detach', { space: mine, hostname: www })
  let last = await purged(www)
  ok(last.page.includes(`every DNS record we hold for ${name}`), last.page)
  equal(k.cloudflare.zone(name), null)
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
  k.cloudflare.zone(own, { status: 'active' })
  k.cloudflare.zone(freed, { status: 'active' })
  await stamp(env, {
    entities: [{
      entity: { eid: derivedEid('domain zone sweep') },
      sweep: { kind: 'domain_zones' },
      fired: { at: new Date().toISOString() },
    }],
  })
  await k.settled()
  let written = k.cloudflare.records().filter((r) => r.startsWith('CNAME '))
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
  ok(k.cloudflare.zone(name))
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
  ok(k.cloudflare.attached(attachedName))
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
  equal(k.cloudflare.attached(attachedName), false)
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
  ok(k.cloudflare.zone(name))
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
  equal(k.cloudflare.zone(name), null)
  await onPlus(k, them.eids[neighbor])
  await connector(k, them.cookie).tool('domain_connect', {
    space: neighbor,
    hostname: name,
  })
  equal((await claims(name, them.eids[neighbor])).length, 1)
})

// The redirect host reporting how a name's certificate stands.
let certificate = async (name: string, ready: boolean) => {
  let r = await k.at('yaks.app', '/api/redirects', {
    method: 'POST',
    headers: {
      authorization: 'Bearer r-key',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      [name]: {
        record: {
          type: 'CNAME',
          name: `_acme-challenge_x.${name}`,
          content: 'proof.test',
        },
        ready,
      },
    }),
  })
  equal(r.status, 204)
}

test('a bare domain whose owner keeps its DNS lists our records as each is ready, and goes live on them', async () => {
  let was = env.REDIRECT_KEY
  Object.assign(env, {
    REDIRECT_ADDRESSES: '198.51.100.9,2001:db8::9',
    REDIRECT_KEY: 'r-key',
  })
  try {
    let name = `${unique('keeps-dns')}.org`
    let www = `www.${name}`
    k.dns.ns(name, 'dns1.namecheaphosting.com.')
    k.dns.a(name, '203.0.113.7')
    let ask = (tool: string, more = {}) =>
      ours.tool(tool, { space: mine, hostname: name, ...more })
    await ask('domain_attach', { hostname: www })
    let first = await ask('domain_attach', { to: www })
    ok(first.includes('appears here in a few minutes'), first)
    ok(!first.includes('_cf-custom-hostname'), first)
    equal(k.cloudflare.attached(name), false)
    let r = await k.at('yaks.app', '/api/redirects', {
      headers: { authorization: 'Bearer r-key' },
    })
    equal((await r.json())[name], www)

    // The old site stays until the certificate works.
    await certificate(name, false)
    let proof = `_acme-challenge_x.${name}`
    let waiting = await ask('domain_status')
    ok(waiting.includes(`CNAME  ${proof}  →  proof.test  — Not found`), waiting)
    ok(!waiting.includes('198.51.100.9'), waiting)
    k.dns.cname(proof, 'proof.test.')
    await certificate(name, true)
    let moving = await ask('domain_status')
    ok(moving.includes('proof.test  — Found'), moving)
    ok(
      moving.includes(`Replace the A record for ${name} (203.0.113.7)`),
      moving,
    )
    ok(moving.includes(`AAAA  ${name}  →  2001:db8::9`), moving)

    // An old address beside ours is not done.
    k.dns.a(name, '198.51.100.9', '203.0.113.7')
    ok(!(await ask('domain_status')).includes('— live.'))
    k.dns.a(name, '198.51.100.9')
    let live = await ask('domain_status')
    ok(live.includes('— live.'), live)
    equal(k.cloudflare.attached(name), false)
    // Attaching it again asks Cloudflare for nothing either.
    await ask('domain_attach', { to: www })
    equal(k.cloudflare.attached(name), false)
  } finally {
    delete env.REDIRECT_ADDRESSES
    if (was) env.REDIRECT_KEY = was
    else delete env.REDIRECT_KEY
  }
})

// Connecting while new domains go to Bunny, under our own nameserver names.
let atBunny = async (run: () => Promise<void>) => {
  let settings = {
    DOMAIN_DNS: 'bunny',
    BUNNY_DNS_KEY: 'a-key',
    DNS_NAMESERVERS: 'ns1.dns.test, ns2.dns.test',
    REDIRECT_ADDRESSES: '198.51.100.9',
    REDIRECT_KEY: 'r-key',
  }
  Object.assign(env, settings)
  try {
    await run()
  } finally {
    for (let name of Object.keys(settings)) {
      delete (env as unknown as Record<string, unknown>)[name]
    }
  }
}

test('a domain at Bunny keeps its mail, serves at www, is sent on from its bare name and is released whole', () =>
  atBunny(async () => {
    let name = `${unique('own-dns')}.com`
    let www = `www.${name}`
    k.dns.ns(name, 'dns1.registrar-servers.com.')
    k.dns.mx(name, `10 mx.${name}.`)
    k.dns.a(`mx.${name}`, '203.0.113.9')
    k.dns.a(name, '203.0.113.7')
    let held = () =>
      k.bunny.zone(name)!.Records.map((r) => `${r.Type} ${r.Name} ${r.Value}`)
    let list = async (key: string) => {
      let r = await k.at('yaks.app', '/api/redirects', {
        headers: { authorization: `Bearer ${key}` },
      })
      return r.ok ? (await r.json())[name] ?? null : r.status
    }

    let found = await ours.tool('domain_connect', {
      space: mine,
      hostname: name,
    })
    ok(!found.includes('ns1.dns.test'), found)
    let asked = await ours.tool('domain_connect', {
      space: mine,
      hostname: name,
      confirmed: true,
    })
    ok(asked.includes('  ns1.dns.test\n  ns2.dns.test'), asked)
    equal(k.cloudflare.zone(name), null)
    equal(held().sort(), [
      '0  203.0.113.7',
      '0 mx 203.0.113.9',
      `4  mx.${name}`,
    ])
    equal(await list('r-key'), null)

    k.dns.ns(name, 'ns1.dns.test.', 'ns2.dns.test.')
    await ours.tool('domain_status', { space: mine, hostname: name })
    ok(held().includes('2 www origin.saas.yaks.app'), held().join('\n'))
    ok(held().includes('0  203.0.113.7'), held().join('\n'))
    await certificate(name, false)
    await ours.tool('domain_status', { space: mine, hostname: name })
    ok(held().includes('0  203.0.113.7'), held().join('\n'))
    ok(
      held().includes('2 _acme-challenge_x proof.test'),
      held().join('\n'),
    )
    await certificate(name, true)
    let live = await ours.tool('domain_status', { space: mine, hostname: name })
    ok(live.includes('Live.'), live)
    ok(held().includes('0  198.51.100.9'), held().join('\n'))
    ok(!held().includes('0  203.0.113.7'), held().join('\n'))
    ok(held().includes(`4  mx.${name}`), held().join('\n'))
    equal([await list('r-key'), await list('wrong')], [www, 401])

    k.dns.a(name, '198.51.100.9')
    let row = (await k.dir.hosts({ eid: us.eids[mine] }))
      .find((h) => h.name == name)!
    equal((await look(env, row)).stage, 'active')
    equal(await customOf(env, name), null)
    let [claim] = await claims(name, us.eids[mine])
    let kept = claim.domain_zone as {
      provider: string
      switched?: string
      records: { type: string; name: string }[]
    }
    equal([kept.provider, !!kept.switched], ['bunny', true])
    ok(kept.records.some((r) => r.type == 'MX' && r.name == name))

    await ours.tool('domain_detach', { space: mine, hostname: name })
    await purged(name)
    ok(!held().includes('0  198.51.100.9'), held().join('\n'))
    ok(held().includes(`4  mx.${name}`), held().join('\n'))
    await ours.tool('domain_detach', { space: mine, hostname: www })
    await purged(www)
    equal(k.bunny.zone(name), undefined)
  }))

test('a zone at Bunny no space claims, as our nameserver domain is, cannot be connected', () =>
  atBunny(async () => {
    let name = `${unique('nameservers')}.com`
    let made = await k.bunny.fetch('https://bunny.test/dnszone', {
      method: 'POST',
      headers: { AccessKey: 'a-key' },
      body: JSON.stringify({ Domain: name }),
    })
    await made.body?.cancel()
    await assertRejects(
      () => ours.tool('domain_connect', { space: mine, hostname: name }),
      Error,
      'not set up for this space',
    )
    ok(k.bunny.zone(name))
    equal(await claims(name, us.eids[mine]), [])
  }))

// `mine` with a Porkbun account, and a host that sends bare names on.
let atPorkbun = async (
  run: (at: ReturnType<typeof porkbun>, join: () => Promise<void>) => Promise<
    void
  >,
  scopes?: string[],
) => {
  let at = porkbun({ account: 'ada-porkbun', scopes })
  let had = env.CONNECTION_FETCH
  env.REDIRECT_ADDRESSES = '198.51.100.9'
  env.REDIRECT_KEY = 'r-key'
  env.CONNECTION_FETCH =
    ((input: RequestInfo | URL, init?: RequestInit) =>
      at.handle(new Request(input, init))) as typeof fetch
  let made: string | undefined
  let c = ctxOf(env, { person: us.person, role: 'owner' })
  try {
    await run(at, async () => {
      let entities = await install(
        c.graph.read,
        seeds().filter((i) => i.name == 'porkbun'),
      )
      if (entities.length) await stamp(env, { entities })
      let rows = await c.graph.apply(
        await need(c.graph.read, {
          owner: us.eids[mine],
          integration: 'porkbun',
        }),
      )
      made = rows.find((b) => b.connection)!.entity.eid
      await giveKey(c, made, {
        fields: { api_key: 'pk1_a', secret_key: 'sk1_a' },
      })
    })
  } finally {
    if (made) {
      await stamp(env, { entities: [{ entity: { eid: made }, tombstone: {} }] })
    }
    env.CONNECTION_FETCH = had
    delete env.REDIRECT_ADDRESSES
    delete env.REDIRECT_KEY
  }
}

test('a domain on Porkbun is set up in its owner’s account once they agree, and left as it was', () =>
  atPorkbun(async (at, join) => {
    let name = `${unique('bun')}.com`
    let www = `www.${name}`
    k.dns.ns(name, 'maceio.ns.porkbun.com.', 'curitiba.ns.porkbun.com.')
    k.dns.a(name, '203.0.113.7')
    at.hold(name, [
      { name, type: 'ALIAS', content: 'pixie.porkbun.com', prio: '0' },
      { name, type: 'MX', content: 'mx.b.net', prio: '10' },
      { name: `*.${name}`, type: 'CNAME', content: 'pixie.porkbun.com' },
    ])
    let held = () =>
      at.domain(name)!.records.map((r) => `${r.type} ${r.name} ${r.content}`)
        .sort()
    let before = held()
    let ask = (more = {}) =>
      ours.tool('domain_connect', { space: mine, hostname: name, ...more })

    let alone = await ask()
    ok(alone.includes(`/manage/${mine}/connections#porkbun`), alone)
    equal(await claims(name, us.eids[mine]), [])

    await join()
    let offered = await ask({ confirmed: true })
    ok(offered.includes('ada-porkbun'), offered)
    ok(offered.includes('origin.saas.yaks.app'), offered)
    ok(offered.includes('198.51.100.9'), offered)
    ok(offered.includes('pixie.porkbun.com'), offered)
    equal(held(), before)

    await ask({ confirmed: true })
    ok(held().includes(`CNAME ${www} origin.saas.yaks.app`), held().join('\n'))
    ok(held().includes(`ALIAS ${name} pixie.porkbun.com`), held().join('\n'))
    await certificate(name, false)
    await ours.tool('domain_status', { space: mine, hostname: name })
    ok(held().includes(`ALIAS ${name} pixie.porkbun.com`), held().join('\n'))
    ok(
      held().includes(`CNAME _acme-challenge_x.${name} proof.test`),
      held().join('\n'),
    )
    await certificate(name, true)
    // Another region of the host, started since, has not seen it serve yet.
    await certificate(name, false)
    await ours.tool('domain_status', { space: mine, hostname: name })
    ok(held().includes(`A ${name} 198.51.100.9`), held().join('\n'))
    ok(held().includes(`MX ${name} mx.b.net`), held().join('\n'))
    ok(!held().includes(`ALIAS ${name} pixie.porkbun.com`), held().join('\n'))
    let live = await ours.tool('domain_status', { space: mine, hostname: name })
    ok(live.includes('Live.'), live)

    for (let host of [name, www]) {
      await ours.tool('domain_detach', { space: mine, hostname: host })
      await purged(host)
    }
    equal(held(), before)
  }))

test('a domain already serving here is sent to www only once its owner agrees', () =>
  atPorkbun(async (at, join) => {
    await join()
    let name = `${unique('bun-live')}.com`
    k.dns.ns(name, 'maceio.ns.porkbun.com.')
    at.hold(name, [
      { name, type: 'ALIAS', content: 'origin.saas.yaks.app', prio: '0' },
    ])
    let ask = (tool: string, more = {}) =>
      ours.tool(tool, { space: mine, hostname: name, ...more })
    let bare = async () =>
      (await k.dir.hosts({ eid: us.eids[mine] })).find((h) => h.name == name)!
    await ask('domain_attach')
    await stamp(env, {
      entities: [{
        entity: { eid: (await bare()).eid },
        hostname: { serves: us.eids[mine], to: null },
      }],
    })
    let offered = await ask('domain_connect')
    ok(offered.includes('198.51.100.9'), offered)
    ok(offered.includes('origin.saas.yaks.app'), offered)
    equal((await bare()).to ?? null, null)
    await ask('domain_connect', { confirmed: true })
    equal((await bare()).to, `www.${name}`)
  }))

test('email turned on for a domain at Porkbun writes only its own records there, and goes with it', () =>
  atPorkbun(async (at, join) => {
    await join()
    let name = `${unique('bun-mail')}.com`
    k.dns.ns(name, 'maceio.ns.porkbun.com.')
    k.dns.mx(name, '10 mx.b.net.')
    at.hold(name, [{ name, type: 'MX', content: 'mx.b.net', prio: '10' }])
    let held = () =>
      at.domain(name)!.records.map((r) => `${r.type} ${r.name} ${r.content}`)
        .sort()
    let before = held()
    let ask = (tool: string, more = {}) =>
      ours.tool(tool, { space: mine, hostname: name, ...more })
    await ask('domain_connect')
    await certificate(name, true)
    await ask('domain_connect', { confirmed: true })
    await ask('domain_status')
    let site = held()

    await ask('domain_mail', { send: true })
    let sending = held().filter((r) => !site.includes(r))
    ok(sending.some((r) => r.includes('_domainkey')), held().join('\n'))
    ok(
      sending.every((r) => r.split(' ')[1].endsWith(`mail.${name}`)),
      sending.join('\n'),
    )
    equal(site.filter((r) => !held().includes(r)), [])

    await ask('domain_mail', { send: false })
    equal(held(), site)

    await ask('domain_mail', { send: true })
    for (let host of [name, `www.${name}`]) {
      await ours.tool('domain_detach', { space: mine, hostname: host })
      await purged(host)
    }
    equal(held(), before)
  }))

test('a domain registered at Porkbun has its nameservers changed only when its owner agrees', () =>
  atBunny(() =>
    atPorkbun(async (at, join) => {
      await join()
      let name = `${unique('bun-reg')}.com`
      k.dns.ns(name, 'dns1.elsewhere.test.')
      at.hold(name)
      let ask = (more = {}) =>
        ours.tool('domain_connect', { space: mine, hostname: name, ...more })
      await ask()
      let told = await ask({ confirmed: true })
      ok(told.includes('nameservers: true'), told)
      equal(at.domain(name)!.ns, [])
      await ask({ nameservers: true })
      equal(at.domain(name)!.ns, ['ns1.dns.test', 'ns2.dns.test'])
    }, ['read', 'dns', 'domains'])
  ))

test('a domain just moved to Porkbun is set up there while DNS still answers its old nameservers', () =>
  atBunny(() =>
    atPorkbun(async (at, join) => {
      await join()
      let name = `${unique('bun-moved')}.com`
      k.dns.ns(name, 'ada.ns.cloudflare.com.', 'bob.ns.cloudflare.com.')
      at.hold(name, [{ name, type: 'MX', content: 'mx.b.net', prio: '10' }], {
        ns: ['curitiba.ns.porkbun.com', 'maceio.ns.porkbun.com'],
      })
      let held = () =>
        at.domain(name)!.records.map((r) => `${r.type} ${r.name} ${r.content}`)
      let ask = (tool: string, more = {}) =>
        ours.tool(tool, { space: mine, hostname: name, ...more })
      let offered = await ask('domain_connect')
      ok(offered.includes('ada-porkbun'), offered)
      ok(offered.includes('198.51.100.9'), offered)
      await ask('domain_connect', { confirmed: true })
      ok(
        held().includes(`CNAME www.${name} origin.saas.yaks.app`),
        held().join('\n'),
      )
      await certificate(name, true)
      await ask('domain_status')
      ok(held().includes(`A ${name} 198.51.100.9`), held().join('\n'))
      ok(!k.bunny.zone(name))
    })
  ))

test('a domain set up at Porkbun moves to our nameservers in steps its owner agrees to', () =>
  atBunny(() =>
    atPorkbun(async (at, join) => {
      await join()
      delete env.DOMAIN_DNS
      let name = `${unique('bun-over')}.com`
      k.dns.ns(name, 'maceio.ns.porkbun.com.')
      k.dns.mx(name, '10 mx.b.net.')
      at.hold(name, [
        { name, type: 'MX', content: 'mx.b.net', prio: '10' },
        { name: `door.${name}`, type: 'CNAME', content: 'door.b.net' },
      ])
      let ask = (more = {}) =>
        ours.tool('domain_connect', { space: mine, hostname: name, ...more })
      await ask()
      await ask({ confirmed: true })

      // Asked with everything at once, it still only copies and lists.
      let listed = await ask({ nameservers: true, confirmed: true })
      ok(listed.includes(`door.${name}`), listed)
      ok(!listed.includes('ns1.dns.test'), listed)
      equal(at.domain(name)!.ns, [])
      let held = k.bunny.zone(name)!.Records.map((r) => `${r.Name} ${r.Value}`)
      ok(held.includes('door door.b.net'), held.join('\n'))
      ok(held.includes(' mx.b.net'), held.join('\n'))

      let agreed = await ask({ confirmed: true })
      ok(agreed.includes('ns1.dns.test'), agreed)
      equal(at.domain(name)!.ns, [])
      await ask({ nameservers: true })
      equal(at.domain(name)!.ns, ['ns1.dns.test', 'ns2.dns.test'])
    }, ['read', 'dns', 'domains'])
  ))

test('a Porkbun key for DNS alone says why the nameservers were not changed', () =>
  atBunny(() =>
    atPorkbun(async (at, join) => {
      await join()
      let name = `${unique('bun-dns')}.com`
      k.dns.ns(name, 'maceio.ns.porkbun.com.')
      at.hold(name, [{ name, type: 'MX', content: 'mx.b.net', prio: '10' }])
      let ask = (more = {}) =>
        ours.tool('domain_connect', { space: mine, hostname: name, ...more })
      await ask()
      await ask({ confirmed: true })
      await ask({ nameservers: true })
      await ask({ confirmed: true })
      let told = await ask({ nameservers: true })
      ok(told.includes('ns1.dns.test'), told)
      ok(told.includes('porkbun.com/account/api'), told)
      equal(at.domain(name)!.ns, [])
    })
  ))

test('a domain with Porkbun’s API Access off says where the switch is', () =>
  atPorkbun(async (at, join) => {
    await join()
    let name = `${unique('bun-shut')}.com`
    k.dns.ns(name, 'maceio.ns.porkbun.com.')
    at.hold(name, [], { apiAccess: 0 })
    let told = await ours.tool('domain_connect', {
      space: mine,
      hostname: name,
    })
    ok(told.includes('click Details beside'), told)
    equal(await claims(name, us.eids[mine]), [])
  }))

test('the domains of a connected Porkbun account are listed for the space’s owner alone', () =>
  atPorkbun(async (at, join) => {
    at.hold('oak.test')
    at.hold('elm.test', [], { apiAccess: 0 })
    let listed = async (who: typeof us) =>
      accountsOf(
        await (await reach(
          k,
          who,
          `/query?q=${encodeURIComponent(domainAccounts(us.eids[mine]))}`,
        )).json(),
      )
    equal(await listed(us), [])
    await join()
    equal(await listed(us), [{
      title: 'Porkbun',
      account: 'ada-porkbun',
      domains: [
        { name: 'elm.test' },
        { name: 'oak.test' },
      ],
    }])
    equal(await listed(them), [])
  }))
test('a DNS preview is applied only by the signed-in owner and can be undone', async () => {
  let asked = await agent.answer('domain_dns', {
    space: slug,
    hostname: domain,
    add: [{ type: 'CNAME', name: 'shop', content: 'shops.example.net' }],
  })
  let link = String(asked.value?.review)
  let path = new URL(link).pathname
  let press = (method: string, cookie: string, target = path) =>
    k.at(k.host, target, {
      method,
      redirect: 'manual',
      headers: {
        cookie,
        origin: `https://${k.host}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: method == 'POST'
        ? new URLSearchParams({ confirm: domain })
        : undefined,
    })
  let contains = () =>
    k.cloudflare.records().some((r) => r.includes(`shop.${domain}`))
  equal(contains(), false)
  let here = await press('GET', cookie)
  equal(here.status, 200)
  ok((await here.text()).includes('shops.example.net'))
  equal(contains(), false)
  await press('POST', '')
  equal(contains(), false)
  let applied = await press('POST', cookie)
  equal(applied.status, 200)
  ok(contains(), await applied.text())
  let listed = await agent.answer('domain_dns', {
    space: slug,
    hostname: domain,
  })
  let changes = listed.value?.changes as { id: string; by: string }[]
  equal(changes[0].by, owner.person)
  let reverse = await agent.answer('domain_dns', {
    space: slug,
    hostname: domain,
    undo: changes[0].id,
  })
  let undoPath = new URL(String(reverse.value?.review)).pathname
  equal(contains(), true)
  equal((await press('POST', cookie, undoPath)).status, 200)
  equal(contains(), false)
})

test('a DNS provider that offers our template is where the owner approves the records', async () => {
  let { privateKey } = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  ) as CryptoKeyPair
  let der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey))
  let name = `${unique('approves')}.com`, www = `www.${name}`
  let was = env.SITE_FETCH
  env.DOMAIN_CONNECT_KEY = `-----BEGIN PRIVATE KEY-----\n${
    btoa(String.fromCharCode(...der))
  }\n-----END PRIVATE KEY-----`
  env.SITE_FETCH = ((url: string) =>
    Promise.resolve(
      url == `https://dc.dns.test/v2/${name}/settings`
        ? Response.json({
          providerId: 'dns.test',
          providerName: 'Dns Test',
          urlSyncUX: 'https://approve.dns.test',
          urlAPI: 'https://dc.dns.test',
        })
        : new Response(null, {
          status: url.endsWith('/services/website') ? 200 : 404,
        }),
    )) as typeof fetch
  try {
    k.dns.ns(name, 'ns1.dns.test.')
    k.dns.txt(`_domainconnect.${name}`, 'dc.dns.test')
    let link =
      'https://approve.dns.test/v2/domainTemplates/providers/yaks.app/services/website/apply?domain=' +
      name
    let said = await agent.tool('domain_attach', { space: slug, hostname: www })
    ok(said.includes(link), said)
    let status = await agent.tool('domain_status', {
      space: slug,
      hostname: www,
    })
    ok(status.includes(link), status)
    let row = (await pages()).domains.find((d) => d.name == www)!
    equal(row.connect?.title, 'Dns Test')
    ok(row.connect?.urls.website?.startsWith(link))
    ok(row.records?.length)
    // The hourly look publishes the key a provider checks the link with.
    await stamp(env, {
      entities: [{
        entity: { eid: derivedEid('domain zone sweep') },
        sweep: { kind: 'domain_zones' },
        fired: { at: new Date(Date.now() + 1000).toISOString() },
      }],
    })
    await k.settled()
    let published = k.cloudflare.records().filter((r) =>
      r.includes('_dcpubkeyv1.')
    )
    ok(published.length > 1, published.join('\n'))
  } finally {
    delete env.DOMAIN_CONNECT_KEY
    env.SITE_FETCH = was
  }
})
