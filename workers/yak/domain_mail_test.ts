// A space's own domain takes mail (D-415): domain_attach puts the mail domain
// at the domain, or at mail.<domain> beside mail it already takes or below its
// apex (none at a www name), and answers its records in the list with the web's; domain_status
// reads each record's arrival from the provider; domain_detach retains it in the trash,
// and the person's release removes it, or finds nothing to remove where the
// provider has no key.
// Resend's Domains API is stood in for (probe.ts `mailDomains`).
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import {
  attached,
  connector,
  dnsMx,
  dnsNs,
  dnsTxt,
  domainDropped,
  domainState,
  fresh,
  type Kernel,
  kernel,
  meta,
  onPlus,
  seed,
  unique,
} from './probe.ts'
import { boxMail } from './mail-receipts.ts'

test('a domain takes mail at itself, or at mail.<domain> when it already takes mail', async () => {
  let k = await kernel()
  let api = k.mailDomains
  try {
    let ada = unique('ada')
    let { cookie, eids } = await seed(k, [{ slug: ada, apps: ['recipes'] }])
    await onPlus(k, eids[ada])
    let agent = connector(k, cookie)
    let bare = unique('township') + '.org'
    let taken = unique('church') + '.org'
    let below = `shop.${unique('town')}.com`
    let www = `www.${unique('shop')}.com`
    let legacy = unique('legacy') + '.com'
    // The mail domains the stand-in holds for this test's hostnames.
    let held = () =>
      [...api.held.values()].map((d) => d.name).filter((n) =>
        [bare, taken, below, www, legacy].some((h) =>
          n == h || n == `mail.${h}`
        )
      ).sort()
    let attach = (hostname: string, app?: string) =>
      agent.tool('domain_attach', { space: ada, hostname, app })
    let status = (hostname: string) =>
      agent.tool('domain_status', { space: ada, hostname })

    for (let name of [bare, taken]) {
      await dnsNs(k, name, 'ada.ns.cloudflare.com')
    }
    // No MX: mail is at the domain, and its records follow the web's.
    let said = await attach(bare)
    assertStringIncludes(said, `Mail is at ${bare}.`)
    assertStringIncludes(said, `_cf-custom-hostname.${bare}`)
    assertStringIncludes(said, `recipes@${bare}`)
    assertStringIncludes(said, `such as clerk@${bare}`)
    assertEquals(held(), [bare])

    // Status reads each record's arrival from the provider.
    assertStringIncludes(
      await status(bare),
      `… mail: 0 of 5 records at ${bare} have arrived.`,
    )
    let proof = (await domainState(k, bare)).ownership_verification!
    await dnsTxt(k, proof.name, proof.value)
    // Once live, keep checking its mail even if DNS no longer identifies the
    // provider as one that can set up a new bare name by hand.
    await status(bare)
    await dnsNs(k, bare, 'dns1.namecheaphosting.com.')
    api.arrive(bare)
    assertStringIncludes(
      await status(bare),
      `✓ mail: every record at ${bare} has arrived`,
    )

    // An MX already there: mail.<domain>, and their mailboxes keep working.
    await dnsMx(k, taken, '10 mx.elsewhere.example.')
    let beside = await attach(taken, 'recipes')
    assertStringIncludes(beside, `Mail is at mail.${taken}`)
    assertStringIncludes(beside, `Every address at mail.${taken} reaches`)

    // Below a bare name the CNAME leaves no room for an MX, and its owner adds
    // the web's records and the mail's.
    let under = await attach(below)
    assertStringIncludes(under, `Mail is at mail.${below}`)
    assertStringIncludes(under, `  CNAME  ${below}  →`)
    assertStringIncludes(
      under,
      `  MX  mail.${below}  →  receive.forge.rmta.net  (priority 10)`,
    )
    assertStringIncludes(under, `TXT _dmarc.mail.${below} → v=DMARC1; p=none`)
    assertStringIncludes(
      await status(below),
      `… mail: 0 of 5 records at mail.${below} have arrived.`,
    )

    // A www name takes none.
    assertStringIncludes(await attach(www), `No mail is set up at ${www}`)
    assertStringIncludes(await status(www), `No mail is set up at ${www}`)

    // A domain attached before it took mail gets it when attached again.
    await meta(k).apply([{
      hostname: { name: legacy, serves: eids[ada], stage: 'active' },
    }])
    assertStringIncludes(await status(legacy), '… mail: none yet')
    assertStringIncludes(await attach(legacy), `Mail is at ${legacy}`)
    assertEquals(
      held(),
      [bare, `mail.${taken}`, `mail.${below}`, legacy].sort(),
    )

    // One its provider dropped is set up again by the next look, and its shared
    // name is never released.
    let space = (await k.dir.space(ada))!
    let original = (await k.dir.hosts(space)).find((h) => h.name == bare)!
    await domainDropped(k, bare)
    assert(!await attached(k, bare))
    let repaired = await status(bare)
    assert(await attached(k, bare))
    assert(!repaired.includes('→  origin'), repaired)
    assertStringIncludes(
      repaired,
      `✓ mail: every record at ${bare} has arrived`,
    )
    assertEquals(
      (await k.dir.hosts(space)).find((h) => h.name == bare)!.eid,
      original.eid,
    )
    assert(held().includes(bare))

    // Detached, its shared mail domain stays held for recovery.
    let gone = await agent.tool('domain_detach', { space: ada, hostname: bare })
    assertStringIncludes(gone, 'The name and its mail stay held')
    assert(held().includes(bare))
    await attach(bare)
    assertStringIncludes(
      await status(bare),
      `✓ mail: every record at ${bare} has arrived`,
    )

    // Purging requires a separate person-confirmed act on an already trashed host.
    await agent.tool('domain_detach', { space: ada, hostname: bare })
    let host = (await k.dir.hosts((await k.dir.space(ada))!)).find((h) =>
      h.name == bare
    )!
    let path = `/space/${ada}/confirm/domainerase/${host.eid}`
    assertEquals(
      (await k.at('yaks.app', path, { headers: { cookie } })).status,
      200,
    )
    assert(held().includes(bare))
    let press = purging(k, cookie, ada, host.eid)
    assertEquals((await press('wrong')).status, 400)
    assert(held().includes(bare))
    let purged = await press(bare)
    assertEquals(purged.status, 200)
    assertStringIncludes(await purged.text(), 'permanently released')
    assert(!held().includes(bare))
    assertEquals(await k.dir.trash([host.eid]), [])
  } finally {
    await k.stop()
  }
})

test('a domain is released for good where the mail provider has no key', async () => {
  let k = await fresh({}, (env) => delete env.RESEND_FIXTURE_TOKEN)
  try {
    let ada = unique('ada')
    let { cookie, eids } = await seed(k, [{ slug: ada, apps: ['recipes'] }])
    await onPlus(k, eids[ada])
    let agent = connector(k, cookie)
    let name = unique('keyless') + '.org'
    await agent.tool('domain_attach', { space: ada, hostname: name })
    await agent.tool('domain_detach', { space: ada, hostname: name })
    let host = (await k.dir.hosts((await k.dir.space(ada))!)).find((h) =>
      h.name == name
    )!
    let purged = await purging(k, cookie, ada, host.eid)(name)
    assertEquals(purged.status, 200)
    assertStringIncludes(await purged.text(), 'permanently released')
    assertEquals(await k.dir.trash([host.eid]), [])
  } finally {
    await k.stop()
  }
})

test('a domain is released for good where the box removes its mail', async () => {
  let k = await fresh({ RESEND_BOX_BRIDGE_SECRET: 'the box bridge key' })
  try {
    let ada = unique('ada')
    let { cookie, eids } = await seed(k, [{ slug: ada, apps: ['recipes'] }])
    await onPlus(k, eids[ada])
    let agent = connector(k, cookie)
    let name = `shop.${unique('boxed')}.org`
    await agent.tool('domain_attach', { space: ada, hostname: name })
    await agent.tool('domain_detach', { space: ada, hostname: name })
    let host = (await k.dir.hosts((await k.dir.space(ada))!)).find((h) =>
      h.name == name
    )!
    let purged = await purging(k, cookie, ada, host.eid)(name)
    assertEquals(purged.status, 200)
    assertStringIncludes(await purged.text(), 'permanently released')
    assertEquals(await k.dir.trash([host.eid]), [])
    assertEquals(
      (await boxMail(k.env).work()).jobs.map(({ job }) => job),
      [{ op: 'remove', name: `mail.${name}` }],
    )
  } finally {
    await k.stop()
  }
})

// The person's press on a trashed domain's release page, typing `confirm`.
let purging =
  (k: Kernel, cookie: string, space: string, host: string) =>
  (confirm: string) =>
    k.at('yaks.app', `/space/${space}/confirm/domainerase/${host}`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ confirm }),
    })
