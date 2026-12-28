// Buying a priced app through the whole kernel (install.ts, sell.ts, D-464):
// the agent's link, the checkout on the maker's account, and the copy made
// when the buyer comes back, whichever of the return and the webhook is first.
import { events } from '../../packages/operator/testing-events.ts'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { stub } from '@std/testing/mock'
import { delivered } from '@yaks/stripe/testing'
import { line } from '@yaks/query'
import {
  apexPost,
  connector,
  fresh,
  signIn,
  unique,
  WEBHOOK_SECRET,
} from './probe.ts'

let ACCOUNT = 'acct_maker'
let k = await fresh({ STRIPE_KEY: 'rk_test_probe' })
let maker = await signIn(k)
let agent = connector(k, maker.cookie)
let name = unique('coach')
await agent.tool('app_new', { slug: name, title: 'Coach' })
await agent.tool('app_files', {
  app: name,
  op: 'write',
  path: 'index.html',
  content: '<h1>Coach</h1>',
})
await agent.tool('app_deploy', { app: name })
let shop = (await k.dir.space(maker.name))!
await k.dir.stamp({
  entities: [{
    entity: { eid: shop.eid },
    plan: { tier: 'plus' },
    seller: { via: 'stripe', account: ACCOUNT, ready: true, submitted: true },
  }],
})
await agent.tool('app_publish', { app: name, price: 40 })
let offer = (await k.dir.offered(name))!

let bodies: Record<string, string>[] = []
let sessions = new Map<string, Record<string, unknown>>()
let metadataOf = (body: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(body).flatMap(([key, value]) => {
      let tag = /^metadata\[(.+)\]$/.exec(key)?.[1]
      return tag ? [[tag, value]] : []
    }),
  )
let stripe = () => {
  let real = globalThis.fetch
  return stub(globalThis, 'fetch', (url, init) => {
    let at = new URL(url instanceof Request ? url.url : String(url))
    if (at.hostname != 'api.stripe.com') return real(url, init)
    assertEquals(new Headers(init?.headers).get('stripe-account'), ACCOUNT)
    if (init?.method == 'POST') {
      bodies.push(
        Object.fromEntries(new URLSearchParams(String(init.body))),
      )
      return Promise.resolve(
        Response.json({ url: 'https://checkout.stripe.com/c' }),
      )
    }
    if (at.pathname == '/v1/checkout/sessions') {
      return Promise.resolve(Response.json({ data: [], has_more: false }))
    }
    return Promise.resolve(
      Response.json(sessions.get(at.pathname.split('/').at(-1)!) ?? null),
    )
  })
}
let go = (path: string, cookie: string, method = 'GET') =>
  k.at(k.host, path, {
    method,
    redirect: 'manual',
    headers: { cookie, 'sec-fetch-site': 'same-origin' },
    ...method == 'POST' ? { body: new URLSearchParams() } : {},
  })
// Where the provider sends the buyer once they have paid.
let backTo = (body: Record<string, string>, id: string) => {
  let to = new URL(body.success_url.replace('{CHECKOUT_SESSION_ID}', id))
  return to.pathname + to.search
}
let hook = (
  session: Record<string, unknown>,
  type = 'checkout.session.completed',
) =>
  delivered(
    apexPost(k),
    '/stripe/connect',
    WEBHOOK_SECRET,
    type,
    session,
    ACCOUNT,
  )

for (let first of ['return', 'webhook']) {
  test(`a buyer pays and lands in their copy, the ${first} heard first`, async () => {
    using _ = stripe()
    let buyer = await signIn(k)
    let theirs = connector(k, buyer.cookie)
    let space = (await k.dir.space(buyer.name))!
    let copies = async () =>
      (await k.dir.apps(space)).filter((a) =>
        a.installed?.of == offer.app.eid && !a.trashed
      )
    let refused = (await assertRejects(() =>
      theirs.tool('app_install', { name }), Error))
      .message
    let link = `/install?name=${name}&space=${buyer.name}`
    assertStringIncludes(refused, link)
    assertEquals(await copies(), [])

    let page = await go(link, buyer.cookie)
    assertStringIncludes(await page.text(), 'Buy for $40')
    let sent = await go(link, buyer.cookie, 'POST')
    assertEquals(sent.status, 303, await sent.clone().text())
    assertEquals(sent.headers.get('location'), 'https://checkout.stripe.com/c')
    let body = bodies.at(-1)!
    assertEquals(body.mode, 'payment')
    assertEquals(body['line_items[0][price_data][unit_amount]'], '4000')
    assert(body.success_url.endsWith('&checkout={CHECKOUT_SESSION_ID}'))

    let id = `cs_${first}`
    let session = {
      id,
      status: 'complete',
      payment_status: 'unpaid',
      amount_total: 4000,
      metadata: metadataOf(body),
    }
    sessions.set(id, session)
    let back = backTo(body, id)
    // Opened before the money is there, it installs nothing.
    let early = await go(back, buyer.cookie)
    assertStringIncludes(await early.text(), 'still going through')
    assertEquals(await copies(), [])

    let paid = { ...session, payment_status: 'paid' }
    sessions.set(id, paid)
    if (first == 'webhook') {
      assertStringIncludes(await hook(paid), 'purchased')
    }
    let landed = await go(back, buyer.cookie)
    assertEquals(landed.status, 303, await landed.clone().text())
    let to = new URL(landed.headers.get('location')!)
    assertEquals(to.hostname, `${buyer.name}.${k.host}`)
    if (first == 'return') {
      assertStringIncludes(await hook(paid), 'unchanged')
    }
    // The same address again goes to the copy it made.
    let again = await go(back, buyer.cookie)
    assertEquals(again.headers.get('location'), to.href)
    assertEquals((await copies()).length, 1)
    let rows = await k.dir.read(
      line`.purchase.of=${offer.app.eid}&.purchase.space=${space.eid}`,
    )
    assertEquals(rows.length, 1)
    assertEquals((rows[0].purchase as { buyer: string }).buyer, buyer.person)
    // A space that bought it installs again without paying.
    await theirs.tool('app_install', { name, as: 'second' })
    assertEquals((await copies()).length, 2)
  })
}

test('a second payment for one copy is told to the maker, once', async () => {
  using _ = stripe()
  let buyer = await signIn(k)
  let link = `/install?name=${name}&space=${buyer.name}`
  await go(link, buyer.cookie, 'POST')
  let paid = (id: string) => ({
    id,
    status: 'complete',
    payment_status: 'paid',
    payment_intent: `pi_${id}`,
    amount_total: 4000,
    customer_details: { email: buyer.email },
    metadata: metadataOf(bodies.at(-1)!),
  })
  assertStringIncludes(await hook(paid('cs_one')), 'purchased')
  assertStringIncludes(await hook(paid('cs_two')), 'paid twice')
  assertStringIncludes(await hook(paid('cs_two')), 'paid twice')
  await k.deliveries()
  let shop = (await k.dir.space(maker.name))!
  let { asks, updates } = await events(k, shop.eid, maker.person)
  assertEquals([asks.length, updates.length], [1, 0])
  assertStringIncludes(asks[0], `${buyer.email} paid twice`)
  assertStringIncludes(asks[0], 'pi_cs_two')
})

test('the space that sells an app installs it without paying', async () => {
  await agent.tool('app_install', { name, as: 'own-copy' })
})

test('a subscription buys a copy, and each paid invoice moves its term', async () => {
  using _ = stripe()
  await agent.tool('app_publish', { app: name, price: 5, interval: 'month' })
  let buyer = await signIn(k)
  let space = (await k.dir.space(buyer.name))!
  let link = `/install?name=${name}&space=${buyer.name}`
  assertEquals((await go(link, buyer.cookie, 'POST')).status, 303)
  let body = bodies.at(-1)!
  assertEquals(body.mode, 'subscription')
  let metadata = metadataOf(body)
  let day = Math.floor(Date.now() / 1000) + 30 * 86400
  let term = (end: number) =>
    sessions.set('sub_coach', {
      id: 'sub_coach',
      status: 'active',
      metadata,
      latest_invoice: {
        status: 'paid',
        lines: { data: [{ type: 'subscription', period: { end } }] },
      },
    })
  let until = async () => {
    let [row] = await k.dir.read(
      line`.purchase.of=${offer.app.eid}&.purchase.space=${space.eid}`,
    )
    return Date.parse((row.purchase as { until: string }).until) / 1000
  }
  term(day)
  sessions.set('cs_sub', {
    id: 'cs_sub',
    status: 'complete',
    payment_status: 'paid',
    subscription: 'sub_coach',
    amount_total: 500,
    metadata,
  })
  let landed = await go(backTo(body, 'cs_sub'), buyer.cookie)
  assertEquals(landed.status, 303, await landed.clone().text())
  assertEquals(await until(), day)
  term(day + 30 * 86400)
  let invoice = {
    id: 'in_2',
    amount_paid: 500,
    parent: { subscription_details: { subscription: 'sub_coach', metadata } },
  }
  assertStringIncludes(await hook(invoice, 'invoice.paid'), 'purchase updated')
  assertEquals(await until(), day + 30 * 86400)
})

test('a buyer still gets what they paid for once the offer is renamed, withdrawn or gone', async () => {
  using _ = stripe()
  let title = unique('tutor')
  await agent.tool('app_new', { slug: title, title: 'Tutor' })
  let write = (content: string) =>
    agent.tool('app_files', {
      app: title,
      op: 'write',
      path: 'index.html',
      content,
    })
  await write('<h1>Sold</h1>')
  await agent.tool('app_deploy', { app: title })
  await agent.tool('app_publish', { app: title, price: 40 })
  let sold = (await k.dir.offered(title))!
  let pay = async (id: string) => {
    let buyer = await signIn(k)
    let link = `/install?name=${title}&space=${buyer.name}`
    assertEquals((await go(link, buyer.cookie, 'POST')).status, 303)
    let body = bodies.at(-1)!
    let paid = {
      id,
      status: 'complete',
      payment_status: 'paid',
      amount_total: 4000,
      metadata: metadataOf(body),
    }
    sessions.set(id, paid)
    return { buyer, paid, back: backTo(body, id) }
  }
  let copyFor = async (name: string) =>
    (await k.dir.apps((await k.dir.space(name))!)).find((a) =>
      a.installed?.of == sold.app.eid
    )
  let early = await pay('cs_renamed')
  let heard = await pay('cs_heard')
  let unheard = await pay('cs_unheard')
  let late = await pay('cs_late')
  // The release the maker goes on to make was never sold to them.
  await write('<h1>Unsold</h1>')
  await agent.tool('app_deploy', { app: title })

  await agent.tool('app_publish', { app: title, name: `${title}-two` })
  let landed = await go(early.back, early.buyer.cookie)
  assertEquals(landed.status, 303, await landed.clone().text())
  assert(await copyFor(early.buyer.name))

  await agent.tool('app_unpublish', { app: title })
  assertStringIncludes(await hook(heard.paid), 'purchased')
  for (let { buyer, back } of [heard, unheard]) {
    let landed = await go(back, buyer.cookie)
    assertEquals(landed.status, 303, await landed.clone().text())
    let copy = await copyFor(buyer.name)
    assertEquals(copy?.installed?.version, sold.app.published!.version)
    let again = await go(back, buyer.cookie)
    assertEquals(
      again.headers.get('location'),
      landed.headers.get('location'),
    )
  }
  // Signing in on the way keeps the way back to the checkout.
  let stranger = await go(late.back, '')
  assertStringIncludes(
    decodeURIComponent(stranger.headers.get('location')!),
    `maker=${shop.eid}&checkout=cs_late`,
  )
  // An address naming another maker finds no payment.
  let other = (await k.dir.space(late.buyer.name))!
  let forged = await go(
    late.back.replace(shop.eid, other.eid),
    late.buyer.cookie,
  )
  assertEquals(forged.status, 404)
  assertStringIncludes(await forged.text(), 'could not find that payment')

  await k.dir.stamp({
    entities: [{ entity: { eid: sold.app.eid }, $delete: true }],
  })
  let gone = await go(late.back, late.buyer.cookie)
  assertEquals(gone.status, 404)
  assertStringIncludes(await gone.text(), 'owes you a refund')
  let { asks, updates } = await events(k, shop.eid, maker.person)
  assert(asks.some((words) => words.includes('cs_late')))
  assertEquals(updates, [])
})
