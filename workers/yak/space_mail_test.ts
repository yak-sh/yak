// A Plus plan space has mail at its subdomain from the first time it uses
// mail (D-415): its first letter sets the mail domain up at the provider
// (probe.ts `mailDomains`) and writes its records and the space's own AAAA
// record in the zone (`records` of @yaks/cloudflare's stand-in). A free space
// keeps `<space>@yaks.app`. Where a letter there lands, and the address a
// reply leaves from, are inbox_test.ts's.
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { test, until } from '@yaks/testing'
import { MailPending } from '@yaks/host/senders'
import { written } from '@yaks/cloudflare/zones'
import { queue } from '@yaks/resend/box-queue'
import { memoryBucket } from '../../packages/blob/testing.ts'
import { domainsApi } from '../../packages/resend/testing.ts'
import type { Space } from '@yaks/platform/directory-types'
import {
  client,
  connector,
  endpoint,
  fresh,
  meta,
  onPlus,
  seed,
  unique,
} from './probe.ts'
import { cloudflare } from '../../packages/cloudflare/testing.ts'
import { arrives, rfc822 } from '../../packages/cloudflare-mail/testing.ts'
import type { Env } from './env.ts'
import { mailDomains, spaceMail } from './mail-domains.ts'

// The records a subdomain takes mail by, as the zone holds them.
let recordsOf = (name: string) =>
  [
    `AAAA ${name} 100::`,
    `CNAME rsend.${name} send.forge.rmta.net`,
    `MX ${name} receive.forge.rmta.net`,
    `MX send.${name} feedback-smtp.us-east-1.amazonses.com`,
    `TXT resend._domainkey.${name} p=MIGfMA0GCSq`,
    `TXT send.${name} v=spf1 include:amazonses.com ~all`,
  ].sort()

test("a Plus plan space's first letter sets its subdomain up for mail, and a free space's does not", async () => {
  let k = await fresh()
  try {
    let plus = unique('plus'), free = unique('free'), sends = unique('sends')
    let { cookie, eids } = await seed(k, [
      { slug: plus, apps: ['recipes'] },
      { slug: free, apps: ['notes'] },
      { slug: sends, apps: ['shop'] },
    ])
    await onPlus(k, eids[plus])
    await onPlus(k, eids[sends])
    let letter = async (to: string) => {
      let landed = await arrives(k, {
        from: 'ana@books.example',
        to,
        raw: rfc822({ From: 'ana@books.example', Subject: 'Hi' }, 'Hello.'),
      })
      assertEquals(landed.status, 200, await landed.text())
    }
    let held = () =>
      [...k.mailDomains.held.values()].map((d) => d.name)
        .filter((n) => [plus, free, sends].some((s) => n.startsWith(s)))
    let mailOf = async (eid: string) =>
      (await meta(k).query(`.entity.eid=${eid}&?mail_domain`))[0]
        ?.mail_domain

    await letter(`${free}.notes@yaks.app`)
    assertEquals(held(), [])
    assertEquals(await mailOf(eids[free]), undefined)

    await letter(`${plus}.recipes@yaks.app`)
    let name = `${plus}.yaks.app`
    assertEquals(held(), [name])
    assertEquals(
      k.cloudflare.records().filter((r) => r.includes(name)),
      recordsOf(name),
    )
    assertEquals(await mailOf(eids[plus]), { name, via: 'resend' })
    // Writing the records asked the provider to check them. Other spaces
    // set up mail of their own meanwhile (the `yak` space telling its owners
    // of the plan bought), so only this domain's calls count.
    let id = [...k.mailDomains.held.values()].find((d) => d.name == name)!.id
    assertEquals(
      k.mailDomains.calls.filter((c) => c == `POST /domains/${id}/verify`)
        .length,
      1,
    )

    // app_list says the app's address there.
    assertStringIncludes(
      await connector(k, cookie).tool('app_list', {
        space: plus,
        app: 'recipes',
      }),
      `email ${plus}.recipes@yaks.app, recipes@${name}`,
    )

    // Once set up, a letter asks the provider nothing.
    k.mailDomains.calls.length = 0
    await letter(`recipes@${name}`)
    assertEquals(k.mailDomains.calls, [])

    // Sending is using mail too.
    await client(k, `${sends}.yaks.app`, 'shop', cookie).post({
      entities: [
        { entity: { eid: '$ana' }, email: { address: 'ana@books.example' } },
        {
          entity: { eid: '$note' },
          doc: { title: 'Your order', body: 'On its way.' },
          mail: {},
          deliver: { to: '$ana' },
        },
      ],
    })
    await until(() => held().includes(`${sends}.yaks.app`))
  } finally {
    await k.stop()
  }
})

test("erasing a space removes its subdomains' mail, but not one another space has taken", async () => {
  let account = cloudflare(), cf = endpoint(account.fetch)
  let api = domainsApi('a-token')
  let env = {
    CF_ZONE: 'zone',
    CF_DNS_TOKEN: 'a-token',
    HOSTNAMES_API: cf.url,
    RESEND_FIXTURE_TOKEN: 'a-token',
    MAIL_FETCH: api.fetch,
  }
  let space = (slug: string, slugs: string[] = []) =>
    ({ eid: slug, slug, slugs, tier: 'plus', mail: null }) as unknown as Space
  // Each subdomain set up as a space's first letter sets it up.
  let wrote = async (slug: string) => {
    let name = `${slug}.yaks.app`
    let { records } = await (await mailDomains(env)).setup(name)
    await written({ zone: 'zone', token: 'a-token', api: cf.url }, [
      ...records.map((r) => ({ type: r.type, name: r.name, content: r.value })),
      { type: 'AAAA', name, content: '100::' },
    ])
  }
  for (let slug of ['ada', 'was', 'taken']) await wrote(slug)

  let ada = {
    ...space('ada', ['was', 'taken']),
    mail: { name: 'ada.yaks.app', via: 'resend' },
  }
  let dir = {
    space: (slug: string) =>
      Promise.resolve(slug == 'taken' ? space('taken') : null),
  }
  await spaceMail(env, dir).remove(ada)
  assertEquals([...api.held.values()].map((d) => d.name), ['taken.yaks.app'])
  assertEquals(account.records(), recordsOf('taken.yaks.app'))
})

test('erasing a space leaves its mail removals with the box, a former name without mail included', async () => {
  let account = cloudflare(), cf = endpoint(account.fetch)
  let { bucket } = memoryBucket()
  let env = {
    CF_ZONE: 'zone',
    CF_DNS_TOKEN: 'a-token',
    HOSTNAMES_API: cf.url,
    RESEND_BOX_BRIDGE_SECRET: 'the box bridge key',
    BLOBS: bucket,
  } as unknown as Env
  let box = queue(bucket), name = 'eve.yaks.app'
  let record = { type: 'MX', name, value: 'in.example.org', arrived: true }
  await assertRejects(() => box.domains.setup(name), MailPending)
  await box.complete(
    { id: `setup/${name}`, result: { domain: { name, records: [record] } } },
    () => Promise.reject(new Error('No mail expected')),
    () =>
      written({ zone: 'zone', token: 'a-token', api: cf.url }, [
        { type: 'MX', name, content: record.value },
      ]),
  )
  let eve = {
    eid: 'eve',
    slug: 'eve',
    slugs: ['before'],
    tier: 'plus',
    mail: { name, via: 'resend' },
  } as unknown as Space
  await spaceMail(env, { space: () => Promise.resolve(null) }).remove(eve)
  assertEquals((await box.work()).jobs.map(({ id }) => id).sort(), [
    'remove/before.yaks.app',
    `remove/${name}`,
  ])
  assertEquals(account.records(), [])
})
