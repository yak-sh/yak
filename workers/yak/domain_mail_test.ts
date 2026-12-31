// A space's own domain takes mail (D-415): domain_mail turns sending and
// receiving on and off, at the domain, or at mail.<domain> beside mail it
// already takes or below its apex (none at a www name), and answers only the
// records each needs; domain_status
// reads each record's arrival from the provider; domain_detach retains it in the trash,
// and the person's release removes it, or finds nothing to remove where the
// provider has no key.
// Resend's Domains API is stood in for (probe.ts `mailDomains`).
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import {
  connector,
  fresh,
  type Kernel,
  kernel,
  meta,
  onPlus,
  seed,
  unique,
} from './probe.ts'
import { boxMail } from './mail-receipts.ts'
import { domainMail } from './mail-domains.ts'
import { memoryBucket } from '../../packages/blob/testing.ts'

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
    let mail = (hostname: string, want: Record<string, boolean>) =>
      agent.tool('domain_mail', { space: ada, hostname, ...want })
    // Each record an answer lists, by its type and name.
    let lines = (said: string) =>
      [...said.matchAll(/^ {2}([A-Z]+) {2}(\S+) {2}→/gm)].map((m) =>
        `${m[1]} ${m[2]}`
      )
    let status = (hostname: string) =>
      agent.tool('domain_status', { space: ada, hostname })

    for (let name of [bare, taken]) {
      k.dns.ns(name, 'ada.ns.cloudflare.com')
    }
    // Attaching sets up the website alone.
    let said = await attach(bare)
    assertStringIncludes(said, `_cf-custom-hostname.${bare}`)
    assertStringIncludes(said, `Email is off for ${bare}`)
    assert(!said.includes('_domainkey'), said)
    assertEquals(held(), [])

    // Receiving alone adds its MX and the signing key, and nothing for sending.
    let received = await mail(bare, { receive: true })
    assertStringIncludes(received, `Receiving at ${bare} is now on.`)
    assertStringIncludes(received, `Sending from ${bare} is off.`)
    assertEquals(lines(received), [
      `TXT resend._domainkey.${bare}`,
      `MX ${bare}`,
    ])
    assertEquals(held(), [bare])
    assertStringIncludes(await status(bare), `recipes@${bare}`)

    // Sending then adds only its own.
    assertEquals(lines(await mail(bare, { send: true })), [
      `MX send.${bare}`,
      `TXT send.${bare}`,
      `CNAME rsend.${bare}`,
      `TXT _dmarc.${bare}`,
    ])
    // Off again, the same ones can go, and receiving stays.
    let off = await mail(bare, { send: false })
    assertStringIncludes(off, 'The person can remove them')
    assertEquals(lines(off).length, 4)
    assertStringIncludes(off, `Receiving at ${bare} is on.`)
    await mail(bare, { send: true })

    // Status reads each record's arrival from the provider.
    assertStringIncludes(
      await status(bare),
      `… mail: 0 of 6 records at ${bare} have arrived.`,
    )
    let proof = k.cloudflare.hostname(bare).ownership_verification!
    k.dns.txt(proof.name, proof.value)
    // Once live, keep checking its mail even if DNS no longer identifies the
    // provider as one that can set up a new bare name by hand.
    await status(bare)
    k.dns.ns(bare, 'dns1.namecheaphosting.com.')
    api.arrive(bare)
    k.dns.txt(`_dmarc.${bare}`, 'v=DMARC1; p=none')
    assertStringIncludes(
      await status(bare),
      `✓ mail: every record at ${bare} has arrived`,
    )

    // An MX already there: mail.<domain>, and their mailboxes keep working.
    k.dns.mx(taken, '10 mx.elsewhere.example.')
    await attach(taken, 'recipes')
    let beside = await mail(taken, { send: true, receive: true })
    assertStringIncludes(beside, `Receiving at mail.${taken} is now on.`)
    assertStringIncludes(beside, `Any email at ${taken} itself stays as it is.`)
    assert(!lines(beside).includes(`MX ${taken}`), beside)
    assertStringIncludes(
      await status(taken),
      `Every address at mail.${taken} reaches`,
    )

    // Below a bare name the CNAME leaves no room for an MX.
    assertStringIncludes(await attach(below), `  CNAME  ${below}  →`)
    let under = await mail(below, { send: true, receive: true })
    assertStringIncludes(
      under,
      `  MX  mail.${below}  →  receive.forge.rmta.net  (priority 10)`,
    )
    assertStringIncludes(
      under,
      `  TXT  _dmarc.mail.${below}  →  v=DMARC1; p=none`,
    )
    assertStringIncludes(
      await status(below),
      `… mail: 0 of 6 records at mail.${below} have arrived.`,
    )

    // A www name takes none.
    assertStringIncludes(await attach(www), `No mail is set up at ${www}`)
    assertStringIncludes(await status(www), `No mail is set up at ${www}`)

    // One connected before these were separate keeps both, shown as on.
    await meta(k).apply([{
      hostname: { name: legacy, serves: eids[ada], stage: 'active' },
      mail_domain: { name: legacy, via: 'resend' },
    }])
    assertStringIncludes(await attach(legacy), `Mail is at ${legacy}`)
    let kept = await mail(legacy, { send: true })
    assertStringIncludes(kept, `Sending from ${legacy} is on.`)
    assertStringIncludes(kept, `Receiving at ${legacy} is on.`)
    assertEquals(
      held(),
      [bare, `mail.${taken}`, `mail.${below}`, legacy].sort(),
    )

    // One its provider dropped is set up again by the next look, and its shared
    // name is never released.
    let space = (await k.dir.space(ada))!
    let original = (await k.dir.hosts(space)).find((h) => h.name == bare)!
    k.cloudflare.drop(bare)
    assert(!k.cloudflare.attached(bare))
    let repaired = await status(bare)
    assert(k.cloudflare.attached(bare))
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
    await agent.tool('domain_mail', {
      space: ada,
      hostname: name,
      send: true,
      receive: true,
    })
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
    await agent.tool('domain_mail', {
      space: ada,
      hostname: name,
      send: true,
      receive: true,
    })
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

test('a Worker without the box secret reads the records the box answered', async () => {
  let BLOBS = memoryBucket().bucket as unknown as Kernel['env']['BLOBS']
  let mail = { name: 'mail.example.org', via: 'resend' }
  let read = () => domainMail({ BLOBS, RESEND_BOX: 'on' }).read(mail)
  assert((await read()).waiting)
  let box = boxMail({ BLOBS })
  let [{ id }] = (await box.work()).jobs
  let records = [
    { type: 'MX', name: mail.name, value: 'in.test', arrived: false },
  ]
  await box.complete(
    { id, result: { domain: { name: mail.name, records } } },
    () => Promise.reject(new Error('no letter')),
    () => Promise.resolve(),
  )
  assertEquals(await read(), { records })
})
