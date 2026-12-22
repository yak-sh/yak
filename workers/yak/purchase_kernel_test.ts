// Buying a priced app through the whole kernel (install.ts, sell.ts, D-464):
// the agent's link, the checkout on the maker's account, and the copy made
// when the buyer comes back, whichever of the return and the webhook is first.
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
    let back = `${link}&checkout=${id}`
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
  let landed = await go(`${link}&checkout=cs_sub`, buyer.cookie)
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
