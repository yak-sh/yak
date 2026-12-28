// A domain bought through the whole kernel (@yaks/domains, T-1314): the paid
// checkout's webhook writes one order however often it is told, the
// directory's effect registers the name at the Registrar stand-in, makes its
// zone and attaches it with every record written, and its renewal follows the
// space's plan. The checkout itself is the signed-in plan settings' button
// (billing.ts `buyDomain`); the connector only searches.
import { equal, ok, test } from '@yaks/testing'
import { delivered } from '@yaks/stripe/testing'
import { parseHTML } from 'linkedom'
import {
  apexPost,
  connector,
  meta,
  onPlus,
  reach,
  seed,
  spaceAct,
  tagged,
  WEBHOOK_SECRET,
} from './probe.ts'
import { letter } from '../../packages/cloudflare-mail/testing.ts'
import { stamp } from './directory.ts'
import { domainOffers, offersOf } from '@yaks/dashboard/space-pages'
import type { DomainOffer } from '@yaks/domains/pages'
import type { Env } from './env.ts'
import { staffed } from './staff-probe.ts'
import { stub } from '@std/testing/mock'
import { derivedEid } from '@yaks/graph/identity'
import { events } from './operator-event-probe.ts'

// A checkout for `name` paid on the Stripe webhook, live unless it says not.
let pay = (
  k: Awaited<ReturnType<typeof staffed>>,
  space: string,
  serves: string,
  name: string,
  id: string,
  livemode = true,
  renews = 1044,
) =>
  delivered(
    apexPost(k),
    '/stripe/webhook',
    WEBHOOK_SECRET,
    'checkout.session.completed',
    {
      id,
      livemode,
      mode: 'payment',
      payment_status: 'paid',
      client_reference_id: space,
      metadata: {
        ...tagged(space),
        domain: name,
        serves,
        cents: '1044',
        renews: String(renews),
      },
    },
  ).then((said) => JSON.parse(said).did)

test('a paid domain registers once, attaches to its app with its DNS written, and renews only when the plan covers it', async () => {
  let env!: Env
  let k = await staffed({ CF_REGISTRAR_TOKEN: 'a-token' }, (e) => env = e)
  let { eids, cookie } = await seed(k, [{ slug: 'bakery', apps: ['menu'] }])
  let space = eids.bakery
  await onPlus(k, space)
  let app = (await k.dir.apps((await k.dir.at(space))!))
    .find((a) => a.slug == 'menu')!
  let name = 'bakery-menu.com'

  let found = await connector(k, cookie).tool('domain_search', {
    space: 'bakery',
    query: 'bakery-menu',
  })
  ok(found.includes('bakery-menu.com — $10.44 for the first year'), found)
  ok(found.includes('/manage/bakery/domains'), found)

  let plan = (tier: string, per: 'month' | 'year') =>
    stamp(env, {
      entities: [{ entity: { eid: space }, plan: { tier, per } }],
    })
  await plan('plus', 'year')
  let paid = () => pay(k, space, app.eid, name, 'cs_domain')
  equal(await paid(), `bakery bought ${name}`)
  equal(await paid(), 'already ordered')
  await k.settled()

  let host = (await k.dir.hosts((await k.dir.at(space))!))
    .find((h) => h.name == name)!
  equal([host.serves, !!host.verified], [app.eid, true])
  equal(k.cloudflare.registered(), { [name]: { auto_renew: true } })
  let written = k.cloudflare.records().filter((r) => r.includes(name))
  ok(written.includes(`CNAME ${name} origin.saas.yaks.app`), written.join('\n'))
  ok(written.some((r) => r.startsWith(`TXT _cf-custom-hostname.${name}`)))

  for (
    let [tier, per, auto_renew] of [
      ['plus', 'month', false],
      ['free', 'year', false],
      ['pro', 'month', true],
      ['pro', 'year', true],
    ] as const
  ) {
    await plan(tier, per)
    await k.settled()
    equal(k.cloudflare.registered(), { [name]: { auto_renew } })
  }
})

test('a sandbox payment and a second checkout for a taken name are refunded once each, and an order refused before bars nobody', async () => {
  let refunds: string[] = []
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', async (input, init) => {
    let req = new Request(input, init)
    if (!req.url.startsWith('https://api.stripe.com')) return real(input, init)
    let { pathname } = new URL(req.url)
    let session = /^\/v1\/checkout\/sessions\/(.+)$/.exec(pathname)?.[1]
    if (session) {
      return Response.json({
        payment_intent: `pi_${session}`,
        amount_total: 1044,
      })
    }
    if (req.method != 'POST') {
      return Response.json({ data: [], has_more: false })
    }
    let body = new URLSearchParams(await req.text())
    refunds.push(`${body.get('payment_intent')} ${body.get('amount')}`)
    return Response.json({
      id: `re_${refunds.length}`,
      payment_intent: body.get('payment_intent'),
      amount: Number(body.get('amount')),
      status: 'succeeded',
    })
  })
  let env!: Env
  let k = await staffed(
    { CF_REGISTRAR_TOKEN: 'a-token', STRIPE_KEY: 'sk_test' },
    (e) => env = e,
  )
  let { eids } = await seed(k, [{ slug: 'cafe', apps: [] }, {
    slug: 'diner',
    apps: [],
  }])
  await onPlus(k, eids.cafe)
  await onPlus(k, eids.diner)
  let name = 'cafe-menu.com'
  equal(
    await pay(k, eids.cafe, eids.cafe, name, 'cs_sandbox', false),
    `cafe bought ${name}`,
  )
  await k.settled()
  equal(k.cloudflare.registered(), {})
  // A live order for the name, refused and refunded before the next is paid.
  let at = new Date(0).toISOString()
  await stamp(env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      domain_order: {
        name,
        space: eids.diner,
        serves: eids.diner,
        checkout: 'cs_refused',
        cents: 1044,
        live: true,
      },
      domain_refused: { at, why: 'the registry refused it' },
      domain_refunded: { at, refund: 're_before' },
    }],
  })
  await k.settled()
  equal(
    await pay(k, eids.cafe, eids.cafe, name, 'cs_cafe'),
    `cafe bought ${name}`,
  )
  await k.settled()
  equal(
    await pay(k, eids.diner, eids.diner, name, 'cs_diner'),
    `diner bought ${name}`,
  )
  await k.settled()
  equal(k.cloudflare.registered(), { [name]: { auto_renew: false } })
  equal(refunds, ['pi_cs_sandbox 1044', 'pi_cs_diner 1044'])
  let host = (await k.dir.hosts((await k.dir.at(eids.cafe))!))
    .find((h) => h.name == name)!
  equal(host.serves, eids.cafe)
})

test('erasing a space keeps a domain it bought for the next space its owner makes', async () => {
  let k = await staffed({ CF_REGISTRAR_TOKEN: 'a-token' })
  let { eids, cookie, email, person } = await seed(k, [{
    slug: 'forge',
    apps: [],
  }])
  let name = 'forge-menu.com'
  await pay(k, eids.forge, eids.forge, name, 'cs_forge')
  await k.settled()
  // With their other space in the trash too, the owner has nowhere to take it.
  let [spare] = (await k.dir.spaces(person, 'owner'))
    .filter((s) => s.eid != eids.forge)
  await meta(k).apply([{ entity: { eid: spare.eid }, trashed: {} }])
  let agent = connector(k, cookie)
  await meta(k).apply([{ entity: { eid: eids.forge }, trashed: {} }])
  await agent.tool('space_delete', { space: 'forge', forever: true })
  let mail = await letter(k, email, 'It cannot be undone')
  ok(mail.body.includes(`${name} is not erased`), mail.body)
  ok(mail.body.includes('until you own another space'), mail.body)
  let link = /https:\/\/yaks\.app(\/space\/forge\/delete\?t=\S+)/
    .exec(mail.body)![1]
  let gone = await k.at('yaks.app', '/space/forge/delete', {
    method: 'POST',
    headers: {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ t: link.split('t=')[1] }).toString(),
  })
  equal(gone.status, 200)
  ok((await gone.text()).includes(`${name} is still yours`))
  await k.settled()
  let held = await k.dir.hostname(name)
  equal([held?.space, held?.serves], [undefined, null])
  equal(k.cloudflare.registered(), { [name]: { auto_renew: false } })

  await agent.tool('space_new', { slug: 'forge-two', title: 'Forge' })
  await k.settled()
  let next = (await k.dir.space('forge-two'))!
  equal((await k.dir.hostname(name))?.space, next.eid)
  equal((await k.dir.domainOrders(next)).map((o) => o.order.name), [name])
  equal(await k.dir.owners(next), [person])
})

test('Domains quotes checkout, changes the destination, and transfers ownership on acceptance', async () => {
  let checkout: URLSearchParams | undefined
  let fetcher = globalThis.fetch
  using _ = stub(globalThis, 'fetch', async (input, init) => {
    let req = new Request(input, init)
    if (!req.url.startsWith('https://api.stripe.com')) {
      return fetcher(input, init)
    }
    if (new URL(req.url).pathname == '/v1/checkout/sessions') {
      checkout = new URLSearchParams(await req.text())
      return Response.json({
        id: 'cs_name',
        url: 'https://checkout.stripe.com/session',
      })
    }
    return Response.json(
      req.method == 'POST' ? { id: 'cus_domains' } : {
        data: [],
        has_more: false,
      },
    )
  })
  let k = await staffed({
    CF_REGISTRAR_TOKEN: 'a-token',
    STRIPE_KEY: 'sk_test_probe',
  })
  let owner = await seed(k, [{
    slug: 'studio',
    apps: ['one', 'two'],
  }, {
    slug: 'other-studio',
    apps: ['elsewhere'],
  }])
  let { cookie, eids } = owner
  let space = (await k.dir.at(eids.studio))!
  let [one, two] = (await k.dir.apps(space)).sort((a, b) =>
    a.slug.localeCompare(b.slug)
  )
  let [other] = await k.dir.apps((await k.dir.at(eids['other-studio']))!)
  await onPlus(k, space.eid, 'month')
  let path = '/manage/studio/domains'
  let read = async (at: string) =>
    await (await k.at('yaks.app', at, { headers: { cookie } })).text()
  let post = (body: Record<string, string>) =>
    k.at('yaks.app', path, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://yaks.app',
        accept: 'application/json',
      },
      body: new URLSearchParams(body),
    })
  // What the registrar offers for `q`, as the page's search watches it.
  let search = async (q: string) =>
    offersOf(
      await (await reach(
        k,
        owner,
        `/query?q=${encodeURIComponent(domainOffers(q))}`,
      )).json(),
    )!.found
  let none = (found: DomainOffer[]) => found.every((o) => !o.first)

  let start = await read(path)
  ok(start.includes('This space has no domains yet.'), start)
  ok((await read('/manage/studio/settings')).includes('Manage custom domains'))
  let results = await search('studio books')
  let quoted = (name: string) => {
    let o = results.find((o) => o.name == name)
    return o && [o.first, o.renewal]
  }
  equal(
    [quoted('studiobooks.com'), quoted('studiobooks.org')],
    [['$10.44', '$10.44'], ['$10.44', '$10.44']],
  )
  let taken = await search('taken.com')
  ok(taken.some((o) => o.unavailable == 'Taken.'))
  ok(none(taken))
  ok(none(await search('!!!')))
  // A search in the page's address is drawn on its first paint.
  let first = await read(path + '?q=' + encodeURIComponent('studio books'))
  ok(first.includes('$10.44 first year · $10.44 per year to renew'), first)

  let name = 'studiobooks.com'
  let quote = { billing: 'domain', domain: name, cents: '1044', renews: '1044' }
  equal((await post({ ...quote, cents: '999' })).status, 409)
  equal(checkout, undefined)
  let opened = await post(quote)
  equal(opened.status, 200)
  equal(
    (await opened.json() as { url: string }).url,
    'https://checkout.stripe.com/session',
  )
  let sent = checkout!
  equal(sent.get('line_items[0][price_data][unit_amount]'), '1044')
  equal(sent.get('metadata[serves]'), null)
  equal(sent.get('metadata[renews]'), '1044')
  equal(new URL(sent.get('success_url')!).pathname, path)
  equal(k.cloudflare.registered(), {})

  await delivered(
    apexPost(k),
    '/stripe/webhook',
    WEBHOOK_SECRET,
    'checkout.session.completed',
    {
      id: 'cs_name',
      livemode: true,
      mode: 'payment',
      payment_status: 'paid',
      client_reference_id: space.eid,
      metadata: {
        ...tagged(space.eid),
        domain: name,
        cents: '1044',
        renews: '1044',
      },
    },
  )
  await k.settled()

  let listing = await read(path)
  ok(listing.includes('Unattached'), listing)
  // Its site's record is written in the name's own zone, which is ours, so
  // the page asks the person for none.
  ok(!listing.includes('origin.saas.'), listing)
  ok(listing.includes('$10.44 to renew at the registrar'), listing)
  equal(await k.dir.serves(name), null)
  let point = (destination: string) =>
    spaceAct(k, owner, space.eid, { pointDomain: { name, destination } })
  equal((await point(other.eid)).status, 400)
  equal((await point(one.eid)).status, 200)
  equal((await k.dir.serves(name))?.app?.eid, one.eid)
  equal((await point(two.eid)).status, 200)
  equal((await k.dir.serves(name))?.app?.eid, two.eid)
  equal((await point('')).status, 200)
  equal(await k.dir.serves(name), null)
  equal(k.cloudflare.registered(), { [name]: { auto_renew: false } })

  let bill = await read('/manage/studio/billing')
  ok(bill.includes('Domain renewals'), bill)
  ok(bill.includes(`${path}#${name}`), bill)
  ok(!bill.includes('data-domain-search'), bill)

  let recipient = await seed(k, [{ slug: 'receiving', apps: [] }])
  let target = (await k.dir.at(recipient.eids.receiving))!
  equal((await point(one.eid)).status, 200)
  let offer = () =>
    spaceAct(k, owner, space.eid, {
      offerDomain: { name, to: target.slug },
    })
  equal((await offer()).status, 200)
  equal((await offer()).status, 200)
  equal((await k.dir.serves(name))?.space.eid, space.eid)

  let updates = '/receiving/updates'
  let card = await (await k.at('yaks.app', updates, {
    headers: { cookie: recipient.cookie },
  })).text()
  ok(card.includes('Accept domain'), card)
  ok(card.includes('The domain arrives unattached.'), card)
  let nodes = parseHTML(card).document.querySelectorAll(
    'input[name="transfer"]',
  )
  equal(nodes.length, 1)
  let transfer = nodes[0].getAttribute('value')!
  let accept = (cookie: string) =>
    k.at('yaks.app', updates, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: 'https://yaks.app' },
      body: new URLSearchParams({ transfer, answer: 'accept' }),
    })
  // Renewing on the yearly plan it leaves, and not on the free one it joins.
  await stamp(k.env, {
    entities: [{
      entity: { eid: space.eid },
      plan: { tier: 'plus', per: 'year' },
    }],
  })
  await k.settled()
  equal(k.cloudflare.registered(), { [name]: { auto_renew: true } })
  ok((await accept(cookie)).status != 303)
  equal((await k.dir.serves(name))?.space.eid, space.eid)
  equal((await accept(recipient.cookie)).status, 303)
  equal((await accept(recipient.cookie)).status, 303)
  await k.settled()
  equal(await k.dir.serves(name), null)
  equal((await k.dir.hostname(name))?.space, target.eid)
  equal((await k.dir.domainOrders(space)).length, 0)
  equal((await k.dir.domainOrders(target))[0]?.order.bought_by, space.eid)
  equal(k.cloudflare.registered(), { [name]: { auto_renew: false } })
  ok(!(await read('/manage/studio/billing')).includes(name))
  let receiving = await (await k.at('yaks.app', '/manage/receiving/billing', {
    headers: { cookie: recipient.cookie },
  })).text()
  ok(receiving.includes(`/manage/receiving/domains#${name}`), receiving)
  ok(receiving.includes('$10.44 to renew at the registrar'), receiving)
})

for (
  let [tld, renewalPrice, debit] of [
    ['store', 4220, 3020],
    ['dev', 1220, 20],
  ] as const
) {
  test(`a .${tld} renewal uses the selected domain’s capped credit once`, async () => {
    let charged = Math.max(50, debit)
    let refunds: {
      id: string
      payment_intent: string
      amount: number
      status: string
      metadata: { request: string | null }
    }[] = []
    let checkout: URLSearchParams | undefined
    let fetcher = globalThis.fetch
    using _ = stub(globalThis, 'fetch', async (input, init) => {
      let req = new Request(input, init)
      let url = new URL(req.url)
      if (url.host != 'api.stripe.com') return fetcher(input, init)
      if (url.pathname == '/v1/customers') {
        return Response.json({ id: 'cus_renew' })
      }
      if (url.pathname == '/v1/checkout/sessions/cs_renew') {
        return Response.json({
          payment_intent: 'pi_renew',
          amount_total: charged,
        })
      }
      if (url.pathname == '/v1/refunds') {
        if (req.method == 'GET') {
          return Response.json({ data: refunds, has_more: false })
        }
        let data = new URLSearchParams(await req.text())
        let refund = {
          id: 're_renew',
          payment_intent: 'pi_renew',
          status: 'succeeded',
          amount: Number(data.get('amount')),
          metadata: { request: data.get('metadata[request]') },
        }
        refunds.push(refund)
        return Response.json(refund)
      }
      if (url.pathname == '/v1/checkout/sessions') {
        checkout = new URLSearchParams(await req.text())
        return Response.json({ url: 'https://checkout.stripe.com/renew' })
      }
      throw new Error(`unexpected Stripe request ${req.method} ${url.pathname}`)
    })
    let env!: Env
    let k = await staffed(
      {
        CF_REGISTRAR_TOKEN: 'a-token',
        STRIPE_KEY: 'sk_test',
        REGISTRAR_EXPIRY: new Date(Date.now() + 45 * 86_400_000).toISOString(),
      },
      (e) => {
        env = e
      },
    )
    let owner = await seed(k, [{ slug: 'renewals', apps: [] }])
    let { eids, cookie } = owner
    let space = eids.renewals
    let plan = (tier: string) =>
      stamp(env, {
        entities: [{ entity: { eid: space }, plan: { tier, per: 'month' } }],
      })
    await plan('pro')
    let path = '/manage/renewals/domains'
    let page = async () =>
      parseHTML(
        await (await k.at('yaks.app', path, { headers: { cookie } })).text(),
      ).document
    let post = (data: Record<string, string>) =>
      k.at('yaks.app', path, {
        method: 'POST',
        headers: { cookie, origin: 'https://yaks.app' },
        body: new URLSearchParams(data),
      })
    let first = 'z-first.com'
    let second = `a-second.${tld}`
    equal(
      await pay(k, space, '', first, 'cs_first'),
      `renewals bought ${first}`,
    )
    await k.settled()
    equal(
      await pay(k, space, '', second, 'cs_second', true, renewalPrice),
      `renewals bought ${second}`,
    )
    await k.settled()
    let domains = await page()
    ok(
      domains.getElementById(first)!.textContent!.includes('Included domain'),
      domains.getElementById(first)!.textContent!,
    )
    equal(k.cloudflare.registered(), {
      [first]: { auto_renew: true },
      [second]: { auto_renew: false },
    })
    let choose = (name: string) =>
      spaceAct(k, owner, space, { chooseDomain: { name } })
    let picked = await choose(second)
    equal(picked.status, 200, await picked.clone().text())
    let owned = await k.dir.domainOrders((await k.dir.at(space))!)
    equal(
      (await k.dir.at(space))?.domainChoice,
      owned.find((r) => r.order.name == second)?.eid,
    )
    await k.settled()
    let chosen = (await page()).getElementById(second)!
    ok(chosen.textContent!.includes('Included domain'))
    let renewal = chosen.querySelector('form:has([name=renew_domain])')!
    let quote = Object.fromEntries(
      [...renewal.querySelectorAll('input')].map((i) => [i.name, i.value]),
    )
    equal(quote.cents, String(debit))
    if (charged > debit) {
      ok(chosen.textContent!.includes('automatically refunds $0.30'))
    }
    equal(
      (await post(quote)).headers.get('location'),
      'https://checkout.stripe.com/renew',
    )
    let sent = checkout!
    equal(sent.get('line_items[0][price_data][unit_amount]'), String(charged))
    let metadata = Object.fromEntries(
      [...sent.entries()]
        .filter(([key]) => key.startsWith('metadata['))
        .map(([key, value]) => [key.slice(9, -1), value]),
    )
    let received = () =>
      delivered(
        apexPost(k),
        '/stripe/webhook',
        WEBHOOK_SECRET,
        'checkout.session.completed',
        {
          id: 'cs_renew',
          livemode: true,
          mode: 'payment',
          payment_status: 'paid',
          metadata,
        },
      ).then((said) => JSON.parse(said).did)
    equal(await received(), 'renewal paid')
    equal(await received(), 'already renewed')
    equal(
      refunds.map((r) => r.amount),
      charged > debit ? [charged - debit] : [],
    )
    equal((await choose(first)).status, 200)
    await k.settled()
    let other = (await page()).getElementById(first)!
    ok(other.textContent!.includes('$10.44 to renew at the registrar'))
    await plan('free')
    await k.settled()
    equal(k.cloudflare.registered(), {
      [first]: { auto_renew: false },
      [second]: { auto_renew: true },
    })
  })
}

test('a renewal left to pay asks its owner’s Operator for a turn once, and a covered one waits as a line', async () => {
  let env!: Env
  let expires = new Date(Date.now() + 45 * 86_400_000).toISOString()
  let k = await staffed(
    { CF_REGISTRAR_TOKEN: 'a-token', REGISTRAR_EXPIRY: expires },
    (e) => env = e,
  )
  let { eids } = await seed(k, [{ slug: 'lapsing', apps: [] }])
  let space = eids.lapsing
  let name = 'lapsing-soon.com'
  await pay(k, space, '', name, 'cs_lapsing')
  await k.settled()
  let due = await events(k, space)
  equal(due.asks.length, 1)
  ok(due.asks[0].includes(`Renewal for ${name} is due by`), due.asks[0])
  // No model answers here, so the turn also leaves a line that it stopped:
  // only the renewal's own lines are counted.
  let renewals = (lines: string[]) => lines.filter((l) => l.includes(name))
  equal([renewals(due.lines), due.updates], [[], []])

  // Covered by the platform: nothing to pay, so nothing starts a turn. Any
  // change of plan reconciles the space's renewals again.
  let [order] = await k.dir.domainOrders((await k.dir.at(space))!)
  await stamp(env, {
    entities: [
      { entity: { eid: order.eid }, domain_courtesy: { expires, space } },
      { entity: { eid: space }, plan: { tier: 'plus', per: 'month' } },
    ],
  })
  await k.settled()
  await stamp(env, {
    entities: [{ entity: { eid: space }, plan: { tier: 'free' } }],
  })
  await k.settled()
  let covered = await events(k, space)
  equal(covered.asks, due.asks)
  let [line, ...more] = renewals(covered.lines)
  equal(more, [])
  ok(line?.includes('is still covered'), line)
  equal(covered.updates, [])
})

test('a refunded renewal payment asks the owner’s Operator once, and never renews on a later delivery', async () => {
  let real = globalThis.fetch
  let refunds = 0
  using _ = stub(globalThis, 'fetch', async (input, init) => {
    let req = new Request(input, init)
    if (!req.url.startsWith('https://api.stripe.com')) {
      return await real(input, init)
    }
    let { pathname } = new URL(req.url)
    if (pathname.startsWith('/v1/checkout/sessions/')) {
      return Response.json({ payment_intent: 'pi_stale', amount_total: 1 })
    }
    if (req.method != 'POST') {
      return Response.json({ data: [], has_more: false })
    }
    refunds++
    return Response.json({ id: 're_stale', amount: 1, status: 'succeeded' })
  })
  let expires = new Date(Date.now() + 45 * 86_400_000).toISOString()
  let k = await staffed({
    CF_REGISTRAR_TOKEN: 'a-token',
    STRIPE_KEY: 'sk_test',
    REGISTRAR_EXPIRY: expires,
  })
  let { eids } = await seed(k, [{ slug: 'stale', apps: [] }])
  let space = eids.stale
  let name = 'stale-price.com'
  await pay(k, space, '', name, 'cs_bought')
  await k.settled()
  let [order] = await k.dir.domainOrders((await k.dir.at(space))!)
  let paid = (cents: number) =>
    delivered(
      apexPost(k),
      '/stripe/webhook',
      WEBHOOK_SECRET,
      'checkout.session.completed',
      {
        id: 'cs_stale',
        livemode: true,
        mode: 'payment',
        payment_status: 'paid',
        metadata: {
          ...tagged(space),
          renewal: order.eid,
          expires,
          cents: String(cents),
        },
      },
    ).then((said) => JSON.parse(said).did)
  let told = async () =>
    (await events(k, space)).asks.filter((a) => a.includes('refunded'))

  equal(await paid(1), 'renewal payment refunded')
  // The same checkout told again, now at the price that is due.
  equal(await paid(1044), 'renewal payment refunded')
  let [ask, ...more] = await told()
  ok(ask?.includes(`A payment to renew ${name}`), ask)
  equal(more, [])
  ok(refunds > 0)
  let [after] = await k.dir.domainOrders((await k.dir.at(space))!)
  equal(after.renewal?.checkout, undefined)
})

test('a renewal that keeps failing asks the owner’s Operator once, and one a retry clears asks nobody', async () => {
  let env!: Env
  let k = await staffed({
    CF_REGISTRAR_TOKEN: 'a-token',
    REGISTRAR_EXPIRY: new Date(Date.now() + 45 * 86_400_000).toISOString(),
  }, (e) => env = e)
  let { eids } = await seed(k, [{ slug: 'failing', apps: [] }])
  let down = false
  // Stubbed after the kernel stands, whose Cloudflare is a route of fetch's own.
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (input, init) => {
    let req = new Request(input, init)
    return down && req.url.includes('/registrar/registrations/')
      ? Promise.resolve(
        Response.json({ success: false, errors: [] }, { status: 403 }),
      )
      : real(input, init)
  })
  let space = eids.failing
  await pay(k, space, '', 'failing-often.com', 'cs_failing')
  await k.settled()
  // The daily sweep reconciles each space's renewals, and retries nothing.
  let swept = 0
  let sweep = async (failing: boolean) => {
    down = failing
    await stamp(env, {
      entities: [{
        entity: { eid: derivedEid('domain renewal sweep') },
        sweep: { kind: 'domains' },
        fired: { at: new Date(Date.now() + ++swept).toISOString() },
      }],
    })
    await k.settled()
  }
  let order = async () =>
    (await k.dir.domainOrders((await k.dir.at(space))!))[0]
  let told = async () =>
    (await events(k, space)).asks.filter((a) => a.includes('keeps failing'))

  await sweep(true)
  ok((await order()).failing)
  await sweep(false)
  equal((await order()).failing, undefined)
  await sweep(true)
  equal(await told(), [])
  // Still failing two hours after it began.
  await stamp(env, {
    entities: [{
      entity: { eid: (await order()).eid },
      domain_renewal_failing: {
        since: new Date(Date.now() - 7_200_000).toISOString(),
      },
    }],
  })
  await sweep(true)
  await sweep(true)
  equal((await told()).length, 1)
})

// The steps of workers/yak/README.md, "A bought domain moved to another
// registrar", with the registrar holding the name no more.
test('a bought domain moved to another registrar is asked about no more once its order is deleted, and stays connected here', async () => {
  let env!: Env
  let k = await staffed({ CF_REGISTRAR_TOKEN: 'a-token' }, (e) => env = e)
  let { eids, cookie, email } = await seed(k, [{ slug: 'leaving', apps: [] }])
  let space = eids.leaving
  let name = 'leaving-soon.com'
  await onPlus(k, space)
  await pay(k, space, space, name, 'cs_leaving')
  let other = 'leaving-too.com'
  await pay(k, space, space, other, 'cs_leaving_too')
  await k.settled()
  let left = false
  let asked = 0
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (input, init) => {
    let req = new Request(input, init)
    if (!left || !req.url.includes('/registrar/registrations/')) {
      return real(input, init)
    }
    asked++
    return Promise.resolve(
      Response.json({ success: false, errors: [] }, { status: 404 }),
    )
  })
  let swept = 0
  let sweep = async () => {
    await stamp(env, {
      entities: [{
        entity: { eid: derivedEid('domain renewal sweep') },
        sweep: { kind: 'domains' },
        fired: { at: new Date(Date.now() + ++swept).toISOString() },
      }],
    })
    await k.settled()
  }
  let find = () =>
    meta(k).query(
      `.domain_order.name=${name}&!domain_refused&?domain_registered&?domain_unplaced`,
    )
  let [order] = await find()
  let [second] = await meta(k).query(`.domain_order.name=${other}`)
  let owners = await meta(k).query(
    `.member.space=${space}&.member.role=owner .fields=member.person.email.address`,
  )
  ok(JSON.stringify(owners).includes(email), JSON.stringify(owners))

  let agent = connector(k, cookie)
  await agent.tool('domain_connect', { space: 'leaving', hostname: name })
  left = true
  await sweep()
  ok((await k.dir.domainOrders({ eid: space }))[0].failing)

  await meta(k).apply(
    [order, second].map(({ entity }) => ({
      entity: { eid: entity.eid },
      $delete: true,
    })),
  )
  await k.settled()
  equal(await find(), [])
  asked = 0
  await sweep()
  equal(asked, 0)
  equal((await k.dir.hostname(name))?.space, space)
  equal((await meta(k).query(`.domain_zone.name=${name}`)).length, 1)
  // Its zone is the space's to use, as any connected domain's is.
  await agent.tool('domain_connect', { space: 'leaving', hostname: name })

  // A name whose hostname rows go too is free to attach again.
  let rows = await meta(k).query(`.hostname.name~=${other}&?trashed`)
  ok(rows.length)
  await meta(k).apply(
    rows.map(({ entity }) => ({ entity: { eid: entity.eid }, $delete: true })),
  )
  equal(await k.dir.hostname(other), null)
})
