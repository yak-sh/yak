import { line } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { meta } from './speaks.ts'
/// <reference lib="deno.ns" />
// Selling through the platform in memory: the shop example, checkout inputs,
// a seller's signed events, account removal and the platform fee.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { friendSide } from '@yaks/friends/friends'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { stub } from '@std/testing/mock'
import { type Comp, graph, mint } from '@yaks/graph'
import { aliases } from '@yaks/alias'
import { keys } from '@yaks/key'
import { ram } from '@yaks/ram'
import { appVocab } from './vocab.ts'
import * as apps from './apps.ts'
import { appStore, directory, stamp } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env, Vars } from './env.ts'
import { added, asked } from './examples/shop/cart.js'
import { delivered } from '@yaks/stripe/testing'
import { paymentDoor } from './payment-doors.ts'
import { fetch as preview } from './preview.ts'
import * as sell from './sell.ts'
import { answer } from './apex.ts'
import { platformCalls } from '@yaks/admin/calls'
import { CALL_MODELS } from '@yaks/speech/choices'
import { BASE } from '@yaks/model/app-models'
import { REACH, TAB_PERSON } from '@yaks/dashboard/page-graph'
import { packed, type Quote } from '@yaks/host/payments'
import { checkoutQuote, issueQuote } from '@yaks/selling/service-quotes'
import { aim } from '@yaks/platform/routes'
import { call, type Ctx } from './tools.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { kernelTime, preparedPlatform as bindings } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'

let platform = (vars: Vars = {}) => {
  let scenario = bindings(SECRET, { BUILDER: operators, ...vars })
  return scenario
}

// ---- the shop example, deployed and shopped in (T-34517) --------------------

// `workers/yak/examples/shop/` is the store recipe the selling guide teaches
// (public/docs/selling.md), and this is the proof it is an app and not a
// listing: the same bytes go up through `app_files`, `app_deploy` plants the
// `product` word and writes the seeded shirts, the storefront is served with
// its base and its reporter, and the inside of the app stays inside.
//
// Then the buying half, as far as this side of it goes. Taking money is the
// platform's door — `POST /api/pay/checkout`, on the seller's connected Stripe
// account (T-34525) — so the app holds no key, writes no worker, and has
// exactly one obligation: the items it posts must name products this store
// has, and must carry no money, because the door reads `price_cents` off the
// row itself. The order row and the buyer's letter are written by the Connect
// webhook (T-34526) and belong to its own test.
let SHOP = new URL('./examples/shop/', import.meta.url)

// Every file of the example, the way `app_files` takes a whole app in one
// call: text as text, and bytes as base64 (tools.ts `bytesOf` reads it back).
let base64 = (bytes: Uint8Array) =>
  btoa([...bytes].map((b) => String.fromCharCode(b)).join(''))

let shopFiles = async () => {
  let out: { path: string; content?: string; base64?: string }[] = []
  let walk = async (at: URL, under: string) => {
    for await (let e of Deno.readDir(at)) {
      let path = `${under}${e.name}`
      if (e.isDirectory) {
        await walk(new URL(`${e.name}/`, at), `${path}/`)
        continue
      }
      let bytes = await Deno.readFile(new URL(e.name, at))
      out.push(
        e.name.endsWith('.png')
          ? { path, base64: base64(bytes) }
          : { path, content: new TextDecoder().decode(bytes) },
      )
    }
  }
  await walk(SHOP, '')
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

// The space, the shop, and the tools' own context — the doors `app_files` and
// `app_deploy` are reached through, so what is deployed here is deployed the
// way an agent deploys it.
let shopping = async () => {
  let scenario = platform()
  let { env, files } = scenario
  let { dir, space } = await seeded(env, 'public', scenario.dir)
  await dir.apply({
    entities: [{
      entity: { eid: '$shop' },
      doc: { title: 'The Shop' },
      app: {
        slug: 'shop',
        space: space.eid,
        version: 0,
        access: 'public',
        store: 'ada/shop.ccc333',
      },
      former: { slug: 'shop' },
    }],
  }, ADA_OWNS)
  let app = (await dir.app(space, 'shop'))!
  let ctx = { env, dir, person: ADA } as unknown as Ctx
  let deploy = async () => {
    await call(ctx, 'app_files', {
      space: 'ada',
      app: 'shop',
      files: await shopFiles(),
    })
    return (await call(ctx, 'app_deploy', {
      space: 'ada',
      app: 'shop',
      message: 'Release the shop page.',
    })).text
  }
  let shirts = async () =>
    await (await apps.fetch(visit('/shop/api/query?.product&?doc'), env))
      .json() as {
        entity: { eid: string }
        doc: { title: string }
        product: { price_cents: number; sizes: string }
      }[]
  return {
    [Symbol.asyncDispose]: () => scenario[Symbol.asyncDispose](),
    env,
    files,
    dir,
    space,
    app,
    ctx,
    deploy,
    shirts,
  }
}

test('the shop example deploys, seeds itself and serves its front', async () => {
  await using k = await shopping()
  let out = await k.deploy()
  // The shop declares no components of its own, and that is the point: both
  // words it is made of are the platform's — `product`, which the checkout
  // door reads a price off, and `order`, which the platform writes when Stripe
  // says money moved — so there is no vocab.json here and nothing to plant.
  assertEquals(/\bcomponents:/.test(out), false, out)
  assertStringIncludes(out, 'seeded 3 entities')

  let shirts = await k.shirts()
  assertEquals(
    shirts.map((r) => r.doc.title).sort(),
    ['Everyday Tee — Charcoal', 'Everyday Tee — Oat', 'Long Sleeve — Moss'],
  )
  // Priced in whole cents, with the sizes the seller wrote.
  let charcoal = shirts.find((r) => r.doc.title.endsWith('Charcoal'))!
  assertEquals(charcoal.product.price_cents, 2800)
  assertEquals(charcoal.product.sizes, 'S, M, L, XL')

  // The storefront, as a shopper gets it.
  let page = await (await apps.fetch(visit('/shop/'), k.env)).text()
  assert(page.includes('<base href="/shop/">'), page.slice(0, 200))
  assert(page.includes('./api/pay/checkout'))
  // It holds no key and asks for none: an app that sells writes no Stripe
  // code at all.
  assertEquals(/sk_test|whsec_|api\.stripe\.com/.test(page), false)
  // The module beside it is served; the app's inside is not.
  assertEquals((await apps.fetch(visit('/shop/cart.js'), k.env)).status, 200)
  for (let inside of ['/shop/vocab.json', '/shop/seed/01-shirts.json']) {
    assertEquals((await apps.fetch(visit(inside), k.env)).status, 404, inside)
  }
  // And the icon it shipped, rather than the platform's tile.
  let icon = await apps.fetch(visit('/shop/icon.png'), k.env)
  assertEquals(icon.headers.get('content-type'), 'image/png')
  assertEquals(
    new Uint8Array(await icon.arrayBuffer()),
    await Deno.readFile(new URL('icon.png', SHOP)),
  )
})

// Cart behavior needs the shop's product rows, without another deployment.
let cartVocab = appVocab()
let cartStore = graph({
  vocab: cartVocab,
  storage: ram(cartVocab),
  plugins: [aliases(), keys(cartVocab)],
})
let shelf = await cartStore.apply(
  await Deno.readTextFile(new URL('seed/01-shirts.json', SHOP)).then(
    JSON.parse,
  ),
)

test('a cart off the shop page is an ask the checkout door can price', () => {
  let shirts = shelf.filter((row) => row.product) as {
    entity: { eid: string }
    doc: { title: string }
  }[]
  let tee = shirts.find((r) => r.doc.title.endsWith('Charcoal'))!
  let long = shirts.find((r) => r.doc.title.startsWith('Long'))!

  // The cart, built the way the page builds one, through the example's own
  // module: two of a shirt in M, and one long sleeve, which has no size.
  let cart = added(
    added([], { product: tee.entity.eid, options: 'M', qty: 2 }),
    { product: long.entity.eid },
  )
  let items = asked(cart)
  // What goes to the door names rows this store has, and says nothing about
  // money.
  assertEquals(items.map((i: { product: string }) => i.product), [
    tee.entity.eid,
    long.entity.eid,
  ])
  assertEquals(/price|amount|cent/.test(JSON.stringify(items)), false)
})

// Where the space stands with selling, read back off the directory.
let sold = async (env: Env) =>
  (await directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
    .space('ada'))?.seller

// A button on that page, as it writes `act` through the page graph's door
// (reach-door.ts), which reaches nothing that needs the kernel whole.
let pressed = async (env: Env, act: Record<string, unknown>, person = ADA) =>
  await apps.fetch(
    new Request(`https://yaks.app${REACH}/apply`, {
      method: 'POST',
      headers: {
        cookie: await as(person),
        [TAB_PERSON]: person,
        'content-type': 'application/json',
      },
      body: JSON.stringify([{ entity: { eid: crypto.randomUUID() }, ...act }]),
    }),
    env,
  )

// Where a button that leaves for the provider's page sends them.
let leaving = async (env: Env, space: string, door: string) => {
  let res = await pressed(env, { leave: { space, door } })
  assertEquals(res.status, 200)
  let [left] = await res.json() as { leave: { url: string } }[]
  return new URL(left.leave.url)
}

let WHSEC = 'whsec_a_connect_probe_secret'

let walletKey = 'rk_live_wallet_fixture'
let walletDomains = (next: typeof fetch) => {
  let domains: {
    account: string | null
    domain: string | null
    credential: string | null
  }[] = []
  let fetch: typeof globalThis.fetch = (url, init) => {
    let at = new URL(String(url))
    if (
      at.origin != 'https://api.stripe.com' ||
      at.pathname != '/v1/payment_method_domains'
    ) {
      return next(url, init)
    }
    if (init?.method != 'POST') {
      return Promise.resolve(Response.json({ data: [] }))
    }
    let headers = new Headers(init.headers)
    domains.push({
      account: headers.get('stripe-account'),
      domain: new URLSearchParams(String(init.body)).get('domain_name'),
      credential: headers.get('authorization'),
    })
    return Promise.resolve(Response.json({ id: 'pmd_probe' }))
  }
  return { domains, fetch }
}

// What the provider's Connect door did with one signed event about `on`'s
// account (payment-doors.ts), as Stripe would deliver it.
let connected = (env: Vars, path = '/stripe/connect', secret = WHSEC) =>
async (
  type: string,
  object: Record<string, unknown>,
  on: string,
  at?: number,
) =>
  (JSON.parse(
    await delivered(
      async (path, init) =>
        (await paymentDoor(
          new Request(`https://yaks.app${path}`, init),
          env as Env,
        ))!,
      path,
      secret,
      type,
      object,
      on,
      at,
    ),
  ) as { did: string }).did

// The one button a space can press without a Stripe key set is Stop, and it
// needs no Stripe call at all: forgetting an account is a write of ours.
test('a seller is updated by its events and stopped by its button', async () => {
  await using scenario = platform({
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
    STRIPE_KEY: 'rk_live_fixture',
    STRIPE_PUBLISHABLE_KEY: 'pk_live_fixture',
    STRIPE_WALLET_KEY: walletKey,
  })
  let { env } = scenario
  let { space } = await seeded(env, 'public', scenario.dir)
  let seller = { via: 'stripe', account: 'acct_probe', submitted: true }
  await stamp(env, {
    entities: [{
      entity: { eid: space.eid },
      seller: { ...seller, ready: false },
    }],
  })
  assertEquals(await sold(env), { ...seller, ready: false })
  let updated = (charges_enabled: boolean) =>
    connected(env)(
      'account.updated',
      { id: 'acct_probe', charges_enabled, details_submitted: true },
      'acct_probe',
    )
  let wallets = walletDomains(globalThis.fetch)
  using _ = stub(globalThis, 'fetch', wallets.fetch)
  assertEquals(await updated(false), 'unchanged')
  assertEquals(wallets.domains, [])
  assertEquals(await updated(true), 'ada can sell')
  assertEquals(await sold(env), { ...seller, ready: true })
  assertEquals(await updated(true), 'unchanged')
  assertEquals(wallets.domains, [{
    account: seller.account,
    domain: 'ada.yaks.app',
    credential: `Bearer ${walletKey}`,
  }])
  let stopped = await pressed(env, { sellStop: { space: space.eid } })
  assertEquals(stopped.status, 200)
  await stopped.body?.cancel()
  assertEquals(await sold(env), null)
  assertEquals(await updated(true), 'no space sells through that account')
})

// A draft's shop is walked to the payment page before its release: the price is
// the draft's own row, the account the sandbox's, and nothing reaches the live
// app, its seller's account included.
test('a draft checks out its own price in test and the live shop hears nothing', async () => {
  await using k = await shopping()
  await k.deploy()
  let [shirt] = await k.shirts()
  await stamp(k.env, {
    entities: [{
      entity: { eid: k.space.eid },
      plan: { tier: 'plus' },
      seller: { via: 'stripe', account: 'acct_shop', ready: true },
    }],
  })
  await call(k.ctx, 'app_files', {
    space: 'ada',
    app: 'shop',
    path: 'note.txt',
    content: 'drafted',
  })
  let made = await call(k.ctx, 'app_preview', {
    space: 'ada',
    app: 'shop',
    screenshot: false,
  })
  let link = String(made.value!.url)
  let live = {
    ...k.env,
    STRIPE_KEY: 'rk_live_fixture',
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
  }
  let env = {
    ...live,
    STRIPE_SANDBOX_KEY: 'rk_test_probe',
    STRIPE_SANDBOX_ACCOUNT: 'acct_sandbox',
  }
  let post = (path: string, body: unknown, on: typeof live = env) =>
    preview(
      new Request(new URL(path, link), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'null' },
        body: JSON.stringify(body),
      }),
      on,
    )
  let priced = await post('api/apply', [{
    entity: { eid: shirt.entity.eid },
    product: { price_cents: 1234 },
  }])
  assertEquals(priced.status, 200, await priced.text())

  let real = globalThis.fetch
  let sent: { on: string | null; key: string | null; body: URLSearchParams }[] =
    []
  using _ = stub(globalThis, 'fetch', (url, init) => {
    if (!String(url).startsWith('https://api.stripe.com/')) {
      return real(url, init)
    }
    let headers = new Headers(init?.headers)
    sent.push({
      on: headers.get('stripe-account'),
      key: headers.get('authorization'),
      body: new URLSearchParams(String(init?.body ?? '')),
    })
    return Promise.resolve(
      Response.json({ url: 'https://checkout.stripe.com/test' }),
    )
  })
  let cart = { items: [{ product: shirt.entity.eid, qty: 1 }] }
  let refused = await post('api/pay/checkout', cart, live)
  assertEquals(refused.status, 409, await refused.text())
  assertEquals(sent, [])

  let opened = await post('api/pay/checkout', cart)
  assertEquals(opened.status, 200, await opened.clone().text())
  assertEquals((await opened.json()).url, 'https://checkout.stripe.com/test')
  let [{ on, key, body }] = sent
  assertEquals(on, 'acct_sandbox')
  assertStringIncludes(key!, 'rk_test_probe')
  assertEquals(body.get('line_items[0][price_data][unit_amount]'), '1234')
  assert(body.get('success_url')!.startsWith(link.split('?')[0]))
  assertEquals(body.get('metadata[draft]'), k.app.eid)

  assertEquals(
    await connected(env)('checkout.session.completed', {
      id: 'cs_draft',
      payment_intent: 'pi_draft',
      payment_status: 'paid',
      amount_total: 1234,
      metadata: { space: k.space.eid, app: 'shop', draft: k.app.eid },
    }, 'acct_shop'),
    'a draft’s test payment',
  )
  assertEquals(
    (await k.shirts()).find((r) => r.entity.eid == shirt.entity.eid)!.product
      .price_cents,
    shirt.product.price_cents,
  )
})

// A buyer pays, the seller refunds part of it, and the buyer disputes the
// rest: each is one event from the seller's account, and each lands on the
// order the first one wrote in the app's own store. The dispute carries no
// metadata, so its charge is read back from Stripe on the seller's account.
test('both checkout modes file orders and a sale can be refunded or disputed', async () => {
  await using k = await shopping()
  await k.deploy()
  let [shirt] = await k.shirts()
  await stamp(k.env, {
    entities: [{
      entity: { eid: k.space.eid },
      plan: { tier: 'plus' },
      seller: { via: 'stripe', account: 'acct_shop', ready: true },
    }],
  })
  let env = {
    ...k.env,
    APEX: 'yaks.fyi',
    STRIPE_KEY: 'rk_test_probe',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_probe',
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
  }
  let tags = { space: k.space.eid, app: 'shop' }
  let charge = { payment_intent: 'pi_shop', metadata: tags }
  let provider = globalThis.fetch
  let requests: URLSearchParams[] = []
  let asked: string[] = []
  using _ = stub(globalThis, 'fetch', (url, init) => {
    let at = new URL(String(url))
    if (at.origin != 'https://api.stripe.com') {
      return provider(url, init)
    }
    if (at.pathname != '/v1/checkout/sessions') {
      asked.push(at.pathname)
      return Promise.resolve(Response.json(charge))
    }
    assertEquals(new Headers(init?.headers).get('stripe-account'), 'acct_shop')
    let fields = new URLSearchParams(String(init?.body))
    requests.push(fields)
    return Promise.resolve(Response.json(
      fields.get('ui_mode') == 'elements'
        ? { id: 'cs_shop_in_page', client_secret: 'cs_test_probe_secret' }
        : { url: 'https://checkout.stripe.com/shop' },
    ))
  })
  let items = [{ product: shirt.entity.eid, qty: 2 }]
  let checkout = (embedded = false) =>
    apps.fetch(
      new Request('https://ada.yaks.fyi/shop/api/pay/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items, embedded, success: '?ordered=1' }),
      }),
      env,
    )
  let hosted = await checkout()
  assertEquals(hosted.status, 200)
  assertEquals(await hosted.json(), {
    url: 'https://checkout.stripe.com/shop',
  })
  let inPage = await checkout(true)
  assertEquals(inPage.status, 200)
  assertEquals(await inPage.json(), {
    checkout: {
      id: 'cs_shop_in_page',
      clientSecret: 'cs_test_probe_secret',
      publishableKey: 'pk_test_probe',
      account: 'acct_shop',
    },
  })

  let shop = connected(env)
  let heard = (type: string, object: Record<string, unknown>) =>
    shop(type, object, 'acct_shop')
  let cents = shirt.product.price_cents
  for (let [i, fields] of requests.entries()) {
    assertEquals(
      fields.get(i ? 'return_url' : 'success_url'),
      'https://ada.yaks.fyi/shop/?ordered=1',
    )
    assertEquals(fields.get('line_items[0][quantity]'), '2')
    assertEquals(
      fields.get('line_items[0][price_data][unit_amount]'),
      String(cents),
    )
    let metadata = {
      space: fields.get('metadata[space]'),
      app: fields.get('metadata[app]'),
      items: fields.get('metadata[items]'),
    }
    assertEquals(metadata, { ...tags, items: packed(items) })
    assertEquals(
      await heard('checkout.session.completed', {
        id: i ? 'cs_shop_in_page' : 'cs_shop',
        payment_intent: i ? 'pi_shop_in_page' : 'pi_shop',
        payment_status: 'paid',
        amount_total: 2 * cents,
        customer_details: { email: 'ana@example.com' },
        metadata,
      }),
      `shop: paid ${2 * cents}`,
    )
  }
  // On the app's own domain the buyer comes back to that domain, and an
  // address off it is still refused.
  let onDomain = (success: string) =>
    apps.fetch(
      aim(
        new Request('https://shop.example/api/pay/checkout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items, success }),
        }),
        'shop.example',
        { space: { slug: k.space.slug }, app: { slug: 'shop' } },
        env,
      ),
      env,
    )
  assertEquals((await onDomain('thanks')).status, 200)
  assertEquals(
    requests.at(-1)?.get('success_url'),
    'https://shop.example/thanks',
  )
  let away = await onDomain('https://ada.yaks.fyi/elsewhere/')
  assertEquals(away.status, 400)
  assertStringIncludes(await away.text(), 'stay inside this app')
  let orders = await metaOf(appStore(env.STORE, k.space, k.app, env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  }).query(line`.order.status=paid`)
  assertEquals(orders.length, 2)
  assertEquals(
    await heard('charge.refunded', charge),
    'shop: partially_refunded',
  )
  assertEquals(
    await heard('checkout.session.completed', {
      id: 'cs_shop',
      payment_intent: 'pi_shop',
      payment_status: 'paid',
      amount_total: 2800,
      metadata: tags,
    }),
    'unchanged',
  )
  assertEquals(
    await heard('charge.dispute.created', { charge: 'ch_shop' }),
    'shop: disputed',
  )
  assertEquals(asked, ['/v1/charges/ch_shop'])
  assertEquals(
    await heard('charge.dispute.closed', { charge: 'ch_shop', status: 'won' }),
    'shop: paid',
  )
  // Decided again, it undoes nothing: the order is no longer disputed.
  assertEquals(
    await heard('charge.dispute.closed', { charge: 'ch_shop', status: 'lost' }),
    'unchanged',
  )
})

// A seller's quote is sold at the checkout it froze, and the letter its buyer
// gets is a receipt: what they bought, what it cost and what happens next,
// from the seller by name, with none of the platform's ids (T-7184).
test('a quoted sale sends its buyer a receipt they can read', async () => {
  await using k = await shopping()
  await k.deploy()
  await stamp(k.env, {
    entities: [{
      entity: { eid: k.space.eid },
      plan: { tier: 'plus' },
      seller: { via: 'stripe', account: 'acct_shop', ready: true },
    }],
  })
  let env = {
    ...k.env,
    APEX: 'yaks.fyi',
    STRIPE_KEY: 'rk_test_probe',
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
  }
  let store = metaOf(appStore(env.STORE, k.space, k.app, env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  })
  let quote: Quote = {
    id: mint(),
    buyer: mint(),
    source: k.app.eid,
    seller: k.app.eid,
    document: mint(),
    revision: 'a'.repeat(64),
    specification: '0900X0700.FC.PRE.CW.080CW444.GXX',
    name: 'The Little Lighthouse',
    quantity: 1,
    currency: 'usd',
    destination: {
      name: 'Ana Ruiz',
      phone: '303-555-0101',
      address: {
        line1: '800 Lincoln St',
        line2: 'Apt 5',
        city: 'Denver',
        state: 'CO',
        postal_code: '80203',
        country: 'US',
      },
    },
    shipping: {
      id: 'MAIL',
      name: 'Standard',
      cents: 569,
      estimate: { minimum: 9, maximum: 13 },
    },
    subtotal: 1881,
    tax: 150,
    total: 2600,
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    receipt: {
      format: '9×7 premium hardcover',
      image: 'preview?book=k&page=0&width=480',
      next: 'We check every page of your book by hand. Then the printer ' +
        'prints and binds it, and ships it to you.',
      contact: 'hello@printbound.example',
    },
  }
  await issueQuote(store, quote)
  let browser = mint()
  let sale = await checkoutQuote(store, quote, {
    via: browser,
    arrived: 'at=2026-12-09T14%3A42%3A14.000Z&landing=%2Fbook&utm_source=news',
    space: k.space.eid,
    app: 'shop',
    bps: 0,
    done: 'https://ada.yaks.fyi/shop/order?link=x',
    cancel: 'https://ada.yaks.fyi/shop/',
  })
  assertEquals(
    await connected(env)('checkout.session.completed', {
      id: 'cs_book',
      payment_intent: 'pi_book',
      payment_status: 'paid',
      amount_total: quote.total,
      currency: 'usd',
      customer_details: { email: 'ana@example.com' },
      metadata: sale.tags,
    }, 'acct_shop'),
    'shop: paid 2600',
  )
  let [order] = await store.query(
    line`.order.quote=${quote.id}&?created&?arrived`,
  )
  assertEquals((order.created as Comp).by, k.app.eid)
  assertEquals((order.created as Comp).via, browser)
  assertEquals((order.arrived as Comp).source, 'news')
  let [letter] = await store.query(line`.mail&.deliver&?doc`) as unknown as {
    doc: { title: string; body: string }
    mail: { name: string }
  }[]
  assertEquals(
    letter.doc.title,
    'Your order from The Shop: The Little Lighthouse',
  )
  assertEquals(letter.mail.name, 'The Shop')
  for (
    let said of [
      '![The Little Lighthouse](https://ada.yaks.fyi/shop/preview?book=k&page=0&width=480)',
      '9×7 premium hardcover',
      '| **Total paid** | **$26.00** |',
      '800 Lincoln St\nApt 5\nDenver, CO 80203',
      'Estimated delivery: ',
      '[See your order](https://ada.yaks.fyi/shop/order?link=x)',
      'Write to hello@printbound.example',
    ]
  ) assertStringIncludes(letter.doc.body, said)
  for (let id of [quote.id, quote.buyer, quote.document, quote.revision]) {
    assert(!letter.doc.body.includes(id), id)
  }
})

// ---- the fee (T-34554) -----------------------------------------------------

// The rate is a setting on the platform's own space row, not a number in the
// code, and this is the whole of what that has to mean: an owner of `yak` sets
// it, nobody else can, the next request is charged the new rate with nothing
// deployed, and the pricing page says what is being charged.
let feeAt = (env: Env, init: RequestInit = {}, space?: string) =>
  sell.fees(
    new Request(
      space == null
        ? 'https://yaks.app/api/fee'
        : `https://yaks.app/api/space-fee?space=${space}`,
      init,
    ),
    env,
    space != null,
  )

let setting = (cookie: string, bps: string): RequestInit => ({
  method: 'POST',
  headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
  body: `bps=${bps}`,
})

// A seat in the platform's own space, which is what owning the platform IS.
let seated = async (env: Env, dir: ReturnType<typeof directory>) =>
  await stamp(env, {
    entities: [{
      entity: { eid: '$seat' },
      member: {
        space: (await dir.space('yak'))!.eid,
        person: ADA,
        role: 'owner',
      },
    }],
  })

test('the fee is an owner’s to set, and is charged on the next request', async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env, 'public', scenario.dir)
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let cookie = await as(ADA)
  // Ada owns her own space and is nobody in `yak`, so the platform's rate is
  // not hers to read or to move.
  assertEquals((await feeAt(env, { headers: { cookie } })).status, 403)
  assertEquals((await feeAt(env)).status, 403, 'nor a stranger with no cookie')
  await seated(env, dir)
  // Unset reads as nothing taken.
  assertEquals(await (await feeAt(env, { headers: { cookie } })).json(), {
    bps: 0,
    rate: '0%',
  })
  assertEquals(await (await feeAt(env, setting(cookie, '250'))).json(), {
    bps: 250,
    rate: '2.5%',
  })
  // The next request, with no deploy and no waiting out the read cache — the
  // write went through `stamp`, which empties it.
  assertEquals(await sell.feeOf(dir), 250)
  let platformSpace = (await dir.space('yak'))!
  let [written] = await meta(env).query(line`.entity.eid=${platformSpace.eid}`)
  assertEquals((written.updated as { by: string }).by, ADA)
  assertEquals(typeof (written.updated as { via: string }).via, 'string')
  assertEquals(await (await feeAt(env, { headers: { cookie } })).json(), {
    bps: 250,
    rate: '2.5%',
  })
  let read = { headers: { cookie } }
  assertEquals(await (await feeAt(env, read, 'ada')).json(), {
    space: 'ada',
    bps: 250,
    rate: '2.5%',
  })
  assertEquals((await feeAt(env, setting(cookie, '0'), 'unknown')).status, 404)
  assertEquals(await (await feeAt(env, setting(cookie, '0'), 'ada')).json(), {
    space: 'ada',
    bps: 0,
    rate: '0%',
  })
  assertEquals(await (await feeAt(env, read, 'ada')).json(), {
    space: 'ada',
    bps: 0,
    rate: '0%',
  })
  assertEquals(await sell.feeOf(dir), 250)
  // And the page a seller reads says the number the checkout will take.
  let page = await sell.priceAt(
    dir,
    new Response('<p>We take <span class="Fee">0%</span> per sale.</p>'),
  )
  assertStringIncludes(await page.text(), 'We take <span class="Fee">2.5%<')
})

test('the fee is whole basis points, and never more than the sale', async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env, 'public', scenario.dir)
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let cookie = await as(ADA)
  await seated(env, dir)
  for (let no of ['-5', '2.5', '10001', 'lots', '']) {
    let res = await feeAt(env, setting(cookie, no))
    assertEquals(res.status, 400, no)
    assertEquals((await res.json()).error.code, 'bad_fee', no)
  }
  // The two ends that are not junk: nothing, and the whole sale.
  assertEquals((await feeAt(env, setting(cookie, '10000'))).status, 200)
  assertEquals((await feeAt(env, setting(cookie, '0'))).status, 200)
  assertEquals(await sell.feeOf(dir), 0)
})

// ---- how every Operator's calls are answered -------------------------------

// The same owner's door as the fee's, onto the base persona every Operator
// wears (@yaks/admin/calls).
let callsAt = (env: Env, init: RequestInit = {}) =>
  answer(new Request('https://yaks.app/api/operator-calls', init), env)
let answering = (cookie: string, body: string): RequestInit => ({
  method: 'POST',
  headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
  body,
})

test("how every Operator's calls are answered is an owner's to set, on the base persona", async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env, 'public', scenario.dir)
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let cookie = await as(ADA)
  let sonnet = `voice_model=${CALL_MODELS[1]}&voice_backend=operator`
  assertEquals((await callsAt(env, answering(cookie, sonnet))).status, 403)
  await seated(env, dir)
  assertEquals(await (await callsAt(env, { headers: { cookie } })).json(), {
    voice_model: null,
    voice_backend: null,
    voice_speaker: null,
  })
  assertEquals(await (await callsAt(env, answering(cookie, sonnet))).json(), {
    voice_model: CALL_MODELS[1],
    voice_backend: 'operator',
    voice_speaker: null,
  })
  let [base] = await meta(env).query(line`.entity.eid=${BASE}`)
  assertEquals(base.speech, {
    model: CALL_MODELS[1],
    backend: 'operator',
  })
  // The base persona is not yet seeded here, so the write makes it.
  assertEquals((base.created as { by: string }).by, ADA)
  // A way not on here (OpenAI's key is not) is no way to answer.
  let live = 'voice_model=gpt-live-1&voice_backend=operator'
  assertEquals((await callsAt(env, answering(cookie, live))).status, 400)
  // Nor is a speaker of a provider not on here.
  let flash = `${sonnet}&voice_speaker=eleven_flash_v2_5`
  assertEquals((await callsAt(env, answering(cookie, flash))).status, 400)
  assertEquals(await platformCalls(meta(env)), {
    voice_model: CALL_MODELS[1],
    voice_backend: 'operator',
    voice_speaker: null,
  })
})

// ---- an account its owner already has (T-2970) ----------------------------

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))

// Stripe, as far as connecting an existing account reaches it: the code
// traded for the account's id, and the account read back. Every other call
// goes where it was going.
let stripeLinks = (account: Record<string, unknown>) => {
  let real = globalThis.fetch
  let asked: string[] = []
  let fetch = stub(globalThis, 'fetch', (url, init) => {
    let at = new URL(String(url))
    if (!at.host.endsWith('stripe.com')) return real(url, init)
    asked.push(at.host + at.pathname)
    return Promise.resolve(Response.json(
      at.pathname == '/oauth/token' ? { stripe_user_id: account.id } : account,
    ))
  })
  return { asked, [Symbol.dispose]: () => fetch.restore() }
}

// The provider handing someone back to the callback with `query`, signed in
// as `who`.
let returned = async (env: Env, query: string, who = ADA) =>
  (await sell.callback({
    env,
    path: sell.CALLBACK,
    space: null,
    req: new Request(`https://yaks.app${sell.CALLBACK}?${query}`, {
      headers: { cookie: await as(who) },
    }),
  }))!

test('an account its owner already has is connected instead of a new one', async () => {
  await using scenario = platform({
    STRIPE_KEY: 'sk_probe',
    STRIPE_CLIENT_ID: 'ca_probe',
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let { env } = scenario
  let { space } = await seeded(env, 'public', scenario.dir)
  await stamp(env, {
    entities: [{ entity: { eid: space.eid }, plan: { tier: 'plus' } }],
  })
  let page = await (await apps.fetch(
    new Request('https://yaks.app/manage/ada/selling', {
      headers: { cookie: await as(ADA) },
    }),
    env,
  )).text()
  assertStringIncludes(page, 'Create a Stripe account')
  assertStringIncludes(page, 'data-door="link"')
  // Pressing it sends them to Stripe's own page, which hands them back to
  // the callback with the state it was sent with.
  let to = await leaving(env, space.eid, 'link')
  assertEquals(
    to.origin + to.pathname,
    'https://connect.stripe.com/oauth/authorize',
  )
  assertEquals(to.searchParams.get('client_id'), 'ca_probe')
  assertEquals(
    to.searchParams.get('redirect_uri'),
    `https://yaks.app${sell.CALLBACK}`,
  )
  let state = to.searchParams.get('state')!
  using s = stripeLinks({
    id: 'acct_mine',
    charges_enabled: true,
    details_submitted: true,
  })
  // Somebody else's browser cannot finish it, and the attempt is spent.
  let stranger = await returned(env, `code=ac_1&state=${state}`, 'someone')
  assertEquals(stranger.headers.get('location'), sell.backTo(space, env))
  assertEquals(await sold(env), null)
  assertEquals(s.asked, [])
  // Begun again and finished by its owner, the account is the space's seller,
  // ready as Stripe says, and nothing new was opened at Stripe.
  let again = (await leaving(env, space.eid, 'link')).searchParams.get(
    'state',
  )!
  let back = await returned(env, `scope=read_write&code=ac_2&state=${again}`)
  assertEquals(back.status, 303)
  assertEquals(back.headers.get('location'), sell.backTo(space, env))
  assertStringIncludes(
    decodeURIComponent(back.headers.get('set-cookie')!),
    'Your Stripe account is connected.',
  )
  assertEquals(await sold(env), {
    via: 'stripe',
    account: 'acct_mine',
    ready: true,
    submitted: true,
  })
  assertEquals(s.asked, [
    'connect.stripe.com/oauth/token',
    'api.stripe.com/v1/accounts/acct_mine',
  ])
  // The same return twice connects nothing twice, and brings them back to
  // the page it was begun from, told so; a bare visit to the address, to
  // their spaces.
  let replayed = await returned(env, `code=ac_2&state=${again}`)
  assertEquals(s.asked.length, 2)
  assertEquals(replayed.headers.get('location'), sell.backTo(space, env))
  assertStringIncludes(
    decodeURIComponent(replayed.headers.get('set-cookie')!),
    'already used or has expired',
  )
  assertEquals(
    (await returned(env, '')).headers.get('location'),
    'https://yaks.app/manage',
  )
  // A space already taking payments is not offered a second account.
  let twice = await pressed(env, { leave: { space: space.eid, door: 'link' } })
  assertEquals(
    [twice.status, (await twice.json()).message],
    [409, 'ada is already taking payments'],
  )
  assertEquals(
    await sell.linkable(env, (await scenario.dir.space('ada'))!),
    false,
  )
})

// ---- the house (T-2983) ----------------------------------------------------

// An owner of `yak` marks a space as the house, and it sells on the platform's
// own account: its checkout names no account and takes no fee, whatever the
// rate, and the platform's own door hears its sale, refund and dispute naming
// none, finding the space by the tags the checkout carried.
test('the house sells on the platform’s own account and hears its sales there', async () => {
  await using k = await shopping()
  await k.deploy()
  let [shirt] = await k.shirts()
  let env = {
    ...k.env,
    STRIPE_KEY: 'sk_probe',
    STRIPE_WEBHOOK_SECRET: WHSEC,
  } as Env
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let cookie = await as(ADA)
  let mark = (house: string) =>
    sell.houses(
      new Request('https://yaks.app/api/house', {
        ...setting(cookie, ''),
        body: `space=ada&house=${house}`,
      }),
      env,
    )
  assertEquals((await mark('true')).status, 403, 'only the platform’s owner')
  await seated(env, dir)
  await sell.fees(
    new Request('https://yaks.app/api/fee', setting(cookie, '250')),
    env,
  )
  assertEquals(await (await mark('true')).json(), {
    space: 'ada',
    house: true,
  })
  assertEquals(await sold(env), {
    via: 'stripe',
    account: '',
    ready: true,
    submitted: true,
    house: true,
  })

  let real = globalThis.fetch
  let asked: { path: string; on: string | null; body: string }[] = []
  let charge = {
    payment_intent: 'pi_house',
    metadata: { space: k.space.eid, app: 'shop', house: 'true' },
  }
  using _ = stub(globalThis, 'fetch', (url, init) => {
    if (!String(url).startsWith('https://api.stripe.com/')) {
      return real(url, init)
    }
    asked.push({
      path: new URL(String(url)).pathname,
      on: new Headers(init?.headers).get('stripe-account'),
      body: decodeURIComponent(String(init?.body ?? '')),
    })
    return Promise.resolve(
      Response.json({ url: 'https://checkout.stripe.com/c', ...charge }),
    )
  })
  let space = { ...(await dir.space('ada'))!, tier: 'plus' as const }
  let paying = await sell.buying(env, {
    space,
    app: 'shop',
    root: 'https://ada.yaks.app/shop/',
  }, { items: [{ product: shirt.entity.eid, qty: 1 }] })
  assertEquals(paying.status, 200)
  let [made] = asked
  assertEquals(made.on, null)
  assert(!made.body.includes('application_fee_amount'))
  assertStringIncludes(made.body, 'metadata[fee]=0')
  assertStringIncludes(made.body, 'statement_descriptor_suffix]=ADA')

  let heard = async (type: string, object: Record<string, unknown>) =>
    (JSON.parse(
      await delivered(
        async (path, init) =>
          (await paymentDoor(
            new Request(`https://yaks.app${path}`, init),
            env,
          ))!,
        '/stripe/webhook',
        WHSEC,
        type,
        object,
      ),
    ) as { did: string }).did
  let session = {
    id: 'cs_house',
    mode: 'payment',
    payment_intent: 'pi_house',
    payment_status: 'paid',
    amount_total: 2800,
    metadata: {
      ...charge.metadata,
      fee: '0',
      items: packed([{ product: shirt.entity.eid, qty: 1 }]),
    },
  }
  assertEquals(
    await heard('checkout.session.completed', session),
    'shop: paid 2800',
  )
  // Its order names the platform's own account, '', which a refund is made
  // on.
  let [order] = await metaOf(appStore(env.STORE, space, k.app, env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  }).query(line`.order.intent=pi_house`)
  assertEquals((order.order as { account: string }).account, '')
  assertEquals(
    await heard('charge.refunded', { ...charge, refunded: true }),
    'shop: refunded',
  )
  assertEquals(
    await heard('charge.dispute.created', { charge: 'ch_house' }),
    'shop: disputed',
  )
  assertEquals(asked.at(-1)!.on, null, 'its charge is read on our own account')

  // Unmarked, the platform's door believes none of it.
  assertEquals(await (await mark('false')).json(), {
    space: 'ada',
    house: false,
  })
  assertEquals(await sold(env), null)
  assertEquals(
    await heard('charge.dispute.closed', { charge: 'ch_house', status: 'won' }),
    'not a house sale',
  )
})

// ---- gifts (T-3630) --------------------------------------------------------

// A donor gives to a fund on the space's own account, once and monthly, with
// the fee covered: the checkout takes no platform fee, each payment is one
// gift row and one receipt, a monthly receipt opens the portal on the
// seller's account, and a year's statement goes to each donor once.
test('a gift is given, received, receipted, cancellable and stated', async () => {
  await using k = await shopping()
  await k.deploy()
  await stamp(k.env, {
    entities: [{
      entity: { eid: k.space.eid },
      seller: { via: 'stripe', account: 'acct_shop', ready: true },
      comped: { until: '2100-01-01T00:00:00.000Z' },
    }],
  })
  let store = metaOf(appStore(k.env.STORE, k.space, k.app, k.env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  })
  let FUND = '44444444-4444-4444-8444-444444444444'
  await store.apply([{
    entity: { eid: FUND },
    doc: { title: 'The Roof' },
    fund: { amounts_cents: '2500,10000', test: true },
    fund_receipt: { holder: 'Grace Hall Inc.' },
  }])

  let real = globalThis.fetch
  let asked: {
    path: string
    on: string | null
    key: string | null
    body: string
  }[] = []
  let answers: unknown[] = []
  using _ = stub(globalThis, 'fetch', (url, init) => {
    if (!String(url).startsWith('https://api.stripe.com/')) {
      return real(url, init)
    }
    let at = new URL(String(url))
    let headers = new Headers(init?.headers)
    asked.push({
      path: at.pathname + at.search,
      on: headers.get('stripe-account'),
      key: headers.get('authorization'),
      body: decodeURIComponent(String(init?.body ?? '')),
    })
    let answer = answers.shift() ?? { url: 'https://checkout.stripe.com/c' }
    return Promise.resolve(
      answer instanceof Response ? answer : Response.json(answer),
    )
  })
  let space = { ...(await k.dir.space('ada'))!, tier: 'plus' as const }
  let live = { ...k.env, STRIPE_KEY: 'rk_live_fixture' }
  let env = {
    ...live,
    STRIPE_SANDBOX_KEY: 'rk_test_probe',
    STRIPE_SANDBOX_ACCOUNT: 'acct_sandbox',
    STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_sandbox_test',
  }
  let page = await apps.fetch(visit('/shop/api/pay/give?fund=' + FUND), env)
  let html = await page.text()
  assertEquals(page.status, 200, html.slice(0, 500))
  assertStringIncludes(html, 'The Roof')
  assertStringIncludes(html, 'Test giving page.')
  assertStringIncludes(html, 'Cover estimated payment fees')
  assert(!html.includes('Grace Hall Inc.'))
  let rows = await apps.fetch(
    visit('/shop/api/query?q=' + encodeURIComponent('.fund&?fund_receipt')),
    env,
  )
  assert(!((await rows.text()).includes('Grace Hall Inc.')))

  let settings = '/shop/api/pay/donations'
  assertEquals((await apps.fetch(visit(settings), env)).status, 403)
  let owner = await as(ADA)
  let moved = await apps.fetch(
    visit(settings, { headers: { cookie: owner } }),
    env,
  )
  let selling = 'https://yaks.app/manage/ada/selling'
  let legacy = '?donations=shop'
  assertEquals(moved.status, 303)
  assertEquals(
    moved.headers.get('location'),
    selling + legacy + '#donation-funds',
  )
  let settingsPage = (init: RequestInit = {}, query = '') =>
    apps.fetch(
      new Request(selling + query, { headers: { cookie: owner }, ...init }),
      env,
    )
  // The page answers before its funds are read, and names where they are.
  let shown = await (await settingsPage({}, legacy + '&year=2020')).text()
  assertStringIncludes(shown, 'id="donation-funds"')
  assertStringIncludes(
    shown,
    'data-funds-from="/manage/ada/selling?donations=shop&amp;year=2020&amp;funds=1"',
  )
  assert(!shown.includes('The Roof'))
  let fundsOf = (query = '') =>
    settingsPage({}, query + (query ? '&' : '?') + 'funds=1')
  let ready = await fundsOf(legacy + '&year=2020')
  assertEquals(ready.status, 200, await ready.clone().text())
  let funds = await ready.text()
  assertStringIncludes(funds, 'The Roof')
  assertStringIncludes(funds, 'Giving totals')
  assertStringIncludes(funds, 'Add a fund')
  assertStringIncludes(funds, 'Test · 0 gifts')
  assert(!funds.includes('App for donation funds'))
  assert(!funds.includes('Used in The Shop'))
  assertStringIncludes(funds, 'Email year-end statements')
  let invalid = await settingsPage({
    method: 'POST',
    body: new URLSearchParams({
      act: 'save',
      fund: FUND,
      title: 'Roof repair',
      holder: 'Grace Hall Inc.',
      amounts: 'wrong',
    }),
  }, legacy)
  assertEquals(invalid.status, 400)
  let invalidPage = parseHTML(await invalid.text()).document
  let error = invalidPage.querySelector('#donation-funds [role=alert]')!
  let failedForm = error.closest('form')!
  assertEquals(
    failedForm.querySelector('[name=title]')?.getAttribute('value'),
    'Roof repair',
  )
  assertStringIncludes(error.textContent ?? '', 'six valid dollar amounts')
  assert(failedForm.closest('details[open]'))
  let changed = await settingsPage({
    method: 'POST',
    body: new URLSearchParams({
      act: 'save',
      fund: FUND,
      title: 'The Roof',
      holder: 'Grace Hall Inc.',
      amounts: '25, 75',
      mode: 'test',
    }),
  }, legacy)
  assertEquals(changed.status, 303, await changed.clone().text())
  assertEquals(
    changed.headers.get('location'),
    '/manage/ada/selling?donations=shop&saved=1#donation-funds',
  )
  let afterSave = await (await fundsOf(legacy + '&saved=1')).text()
  assertStringIncludes(afterSave, 'Fund saved.')
  assertStringIncludes(afterSave, 'value="25, 75"')
  let statements = await settingsPage({
    method: 'POST',
    body: new URLSearchParams({ act: 'statements', year: '2020' }),
  }, legacy)
  assertEquals(statements.status, 200)
  assertStringIncludes(await statements.text(), 'No new statements to send.')

  let submit = (fields: Record<string, string>) =>
    settingsPage({ method: 'POST', body: new URLSearchParams(fields) })
  let switchTo = (mode: string) =>
    submit({ act: 'mode', app: 'shop', fund: FUND, mode })
  assertEquals((await switchTo('live')).status, 303)
  let switched = await (await fundsOf()).text()
  assertStringIncludes(switched, 'Live · 0 gifts')
  assertStringIncludes(switched, 'Switch The Roof to Test')
  assertEquals((await switchTo('test')).status, 303)
  assertEquals(
    (await submit({
      act: 'save',
      title: 'General Fund',
      holder: 'Grace Hall Inc.',
      amounts: '25, 75',
    })).status,
    303,
  )
  assertEquals(
    ((await store.query(line`.fund&.doc.title=${'General Fund'}`))[0]
      .fund as Comp)?.test,
    true,
  )

  let cookbook = (await k.dir.app(k.space, 'cookbook'))!
  let second = metaOf(appStore(env.STORE, k.space, cookbook, env), KERNEL)
  await second.apply([{
    entity: { eid: mint() },
    doc: { title: 'Kitchen Fund' },
    fund: { test: true },
  }])
  let several = await (await fundsOf()).text()
  assertStringIncludes(several, 'Kitchen Fund')
  assertStringIncludes(several, 'Used in Cookbook')
  assertStringIncludes(several, 'Used in The Shop')

  let blocked = await sell.giving(live, {
    space,
    app: 'shop',
    root: 'https://ada.yaks.app/shop/',
  }, { fund: FUND, cents: 2500 })
  assertEquals(blocked.status, 409)
  assertEquals(asked.length, 0)

  let review = await apps.fetch(
    visit('/shop/api/pay/give', {
      method: 'POST',
      body: new URLSearchParams({
        fund: FUND,
        amount: '25.00',
        cover: 'on',
        frequency: 'month',
        key: '33333333-3333-4333-8333-333333333333',
        act: 'review',
      }),
    }),
    env,
  )
  let quote = await review.text()
  assertEquals(review.status, 200)
  assertStringIncludes(quote, '$26.24 per month')
  assertStringIncludes(quote, '$1.24 to cover estimated fees')
  assertEquals(asked.length, 0)

  let give = async (body: Record<string, unknown>) => {
    let res = await sell.giving(env, {
      space,
      app: 'shop',
      root: 'https://ada.yaks.app/shop/',
    }, { fund: FUND, ...body })
    return { status: res.status, body: await res.json() }
  }
  assertEquals(
    (await give({ cents: 10 })).body.error.message,
    'a gift is at least $0.50',
  )
  assertEquals((await give({ fund: 'nope', cents: 2500 })).status, 404)
  assertEquals(asked.length, 0)

  assertEquals((await give({ cents: 10000, cover: true })).status, 200)
  let once = asked.at(-1)!
  assertEquals(once.on, 'acct_sandbox')
  assertEquals(once.key, 'Bearer rk_test_probe')
  assertStringIncludes(once.body, 'mode=payment')
  assertStringIncludes(once.body, '[unit_amount]=10330')
  assertStringIncludes(once.body, '[name]=Gift+to+The+Roof')
  assertStringIncludes(once.body, 'metadata[covered]=330')
  assert(!once.body.includes('application_fee'))

  assertEquals((await give({ cents: 2500, monthly: true })).status, 200)
  let monthly = asked.at(-1)!
  assertStringIncludes(monthly.body, 'mode=subscription')
  assertStringIncludes(monthly.body, '[recurring][interval]=month')
  assertStringIncludes(
    monthly.body,
    'subscription_data[metadata][fund]=' + FUND,
  )
  assert(!monthly.body.includes('application_fee'))

  // Keep the one-time gift's event and the door that receives it in 2026.
  let eventAt = Date.parse('2026-02-15T12:00:00Z')
  let webhook = connected(
    { ...env, CLOCK: { ...kernelTime, now: () => eventAt } },
    '/stripe/connect-test',
    env.STRIPE_SANDBOX_WEBHOOK_SECRET,
  )
  let heard = (type: string, object: Record<string, unknown>) =>
    webhook(type, object, 'acct_sandbox', eventAt / 1000)
  let tags = { space: k.space.eid, app: 'shop', fund: FUND, gift_mode: 'test' }
  let paid = {
    id: 'cs_gift',
    payment_intent: 'pi_gift',
    payment_status: 'paid',
    amount_total: 10330,
    customer_details: { email: 'ana@example.com', name: 'Ana' },
    metadata: { ...tags, covered: '330' },
  }
  assertEquals(
    await heard('checkout.session.completed', { ...paid, livemode: true }),
    'not a test payment',
  )
  assertEquals(
    await heard('checkout.session.completed', paid),
    'shop: gift 10330',
  )
  assertEquals(await heard('checkout.session.completed', paid), 'unchanged')
  assertEquals(
    await heard('checkout.session.completed', {
      ...paid,
      id: 'cs_monthly',
      subscription: 'sub_1',
    }),
    'a monthly gift is recorded by its invoices',
  )
  let invoice = {
    id: 'in_1',
    customer: 'cus_1',
    customer_email: 'ana@example.com',
    amount_paid: 2500,
    status_transitions: { paid_at: Date.parse('2026-02-01') / 1000 },
    parent: {
      subscription_details: {
        subscription: 'sub_1',
        metadata: { ...tags, covered: '0' },
      },
    },
  }
  assertEquals(await heard('invoice.paid', invoice), 'shop: gift 2500')

  let gifts = await store.query(line`.gift`) as {
    entity: { eid: string }
    gift: Record<string, unknown>
  }[]
  assertEquals(
    gifts.map((g) => [g.gift.total_cents, g.gift.covered_cents, g.gift.per])
      .sort(),
    [[10330, 330, undefined], [2500, 0, 'month']],
  )
  let received = await (await fundsOf()).text()
  assertStringIncludes(
    received,
    'Test · Used in The Shop · 0 gifts · 2 test gifts',
  )
  assertStringIncludes(received, 'Test · Used in Cookbook · 0 gifts')
  let letters = (await store.query(line`.mail&?doc`) as unknown as {
    doc: { title: string; body: string }
  }[]).map((l) => l.doc)
  let [one, month] = ['$103.30', '$25.00'].map((m) =>
    letters.find((l) => l.body.includes(m))!
  )
  assertEquals(one.title, 'Test receipt: Your gift to The Roof')
  assertStringIncludes(one.body, 'No money moved.')
  assertStringIncludes(one.body, 'Grace Hall Inc. received your gift of')
  assertStringIncludes(
    one.body,
    'It includes $3.30 you added to cover the fee.',
  )
  assertStringIncludes(one.body, 'No goods or services were provided')
  assert(!one.body.includes('cancel'))

  // The monthly receipt's link opens the portal for its payer, on the
  // seller's account, and nothing for another gift.
  let link = new URL(/\((https:[^)]+)\)/.exec(month.body)![1])
  let id = link.pathname.split('/').at(-1)!
  let ticket = link.searchParams.get('ticket')!
  let at = { space, app: k.app }
  let other = gifts.find((g) => g.entity.eid != id)!.entity.eid
  let ended = () => new Response('ended')
  assertEquals(
    (await sell.giftPortal(env, at, other, ticket, ended)).status,
    404,
  )
  answers.push({ data: [] }, { id: 'bpc_1' }, {
    url: 'https://billing.stripe.com/p/session/1',
  })
  let portal = await sell.giftPortal(env, at, id, ticket, ended)
  assertEquals(portal.status, 303)
  assertEquals(
    portal.headers.get('location'),
    'https://billing.stripe.com/p/session/1',
  )
  let [, made, session] = asked.slice(-3)
  assertEquals(made.path, '/v1/billing_portal/configurations')
  assertStringIncludes(session.body, 'customer=cus_1')
  assertStringIncludes(session.body, 'configuration=bpc_1')
  assertEquals(session.on, 'acct_sandbox')
  assertEquals(session.key, 'Bearer rk_test_probe')

  // Opened again once the gift was cancelled, the link says it has ended.
  answers.push(
    { data: [{ id: 'bpc_1', metadata: { yaks: 'yaks.app monthly gifts' } }] },
    Response.json({
      error: {
        type: 'invalid_request_error',
        message:
          'This PortalSession cannot cancel subscription `sub_1` with status `canceled`. Its status must be in one of `["active", "past_due", "unpaid", "paused"]`.',
      },
    }, { status: 400 }),
  )
  let again = await sell.giftPortal(env, at, id, ticket, ended)
  assertEquals(await again.text(), 'ended')

  // One statement per donor and year, sent once.
  let onlySandbox = { ...env, STRIPE_KEY: 'rk_test_probe' }
  let stated = async (year: number) =>
    await (await sell.statements(onlySandbox, at, { year })).json()
  assertEquals(await (await sell.statements(env, at, { year: 2026 })).json(), {
    year: 2026,
    letters: 0,
  })
  assertEquals(await stated(2026), { year: 2026, letters: 1 })
  assertEquals(await stated(2026), { year: 2026, letters: 0 })
  let statement = (await store.query(line`.mail&?doc`) as unknown as {
    doc: { title: string; body: string }
  }[]).find((l) => l.doc.title.startsWith('Your 2026'))!
  assertStringIncludes(statement.doc.body, 'February 15, 2026: $103.30')
  assertStringIncludes(statement.doc.body, 'February 1, 2026: $25.00')
  assertStringIncludes(statement.doc.body, '**Total for 2026: $128.30**')
})

test('Selling adds a test fund when a space has no public app', async () => {
  await using k = platform()
  let { dir, space } = await seeded(k.env, 'private', k.dir)
  let owner = await as(ADA)
  let env = { ...k.env, STRIPE_KEY: 'rk_test_probe' }
  let selling = (body?: URLSearchParams) =>
    apps.fetch(
      new Request('https://yaks.app/manage/ada/selling', {
        headers: { cookie: owner },
        ...(body && { method: 'POST', body }),
      }),
      env,
    )
  let empty = await apps.fetch(
    new Request('https://yaks.app/manage/ada/selling?funds=1', {
      headers: { cookie: owner },
    }),
    env,
  )
  assertEquals(empty.status, 200)
  assertStringIncludes(await empty.text(), 'No donation funds yet.')
  assertEquals(await dir.app(space, 'give'), null)
  let made = await selling(
    new URLSearchParams({
      act: 'save',
      title: 'Garden Fund',
      holder: 'Example Inc.',
      amounts: '10, 20',
    }),
  )
  assertEquals(made.status, 303, made.status == 303 ? '' : await made.text())
  let give = (await dir.app(space, 'give'))!
  let store = metaOf(appStore(env.STORE, space, give, env), KERNEL)
  let [fund] = await store.query(line`.fund&?doc`)
  assertEquals((fund.fund as Comp)?.test, true)
  let link = '/give/api/pay/give?fund=' + fund.entity.eid
  let donor = await apps.fetch(visit(link), env)
  assertEquals(donor.status, 200)
  assertStringIncludes(await donor.text(), 'Garden Fund')
  let refused = await selling(
    new URLSearchParams({
      act: 'mode',
      app: 'give',
      fund: fund.entity.eid,
      mode: 'live',
    }),
  )
  assertEquals(refused.status, 409)
  assertStringIncludes(await refused.text(), 'before enabling live gifts')
  assertEquals(((await store.query(line`.fund`))[0].fund as Comp)?.test, true)
})

test('a page reads what covering the fee adds before the donor chooses', async () => {
  let at = async (cents: string) =>
    await (await sell.covered(
      { STRIPE_KEY: 'sk_probe' } as unknown as Env,
      cents,
    )).json()
  assertEquals(await at('5000'), { cents: 5000, covered: 180, total: 5180 })
  assertEquals(await at('x'), {
    error: {
      code: 'refused',
      message: 'cents: the gift in whole cents, such as 2500 for $25',
    },
  })
})

test('a buyer subscribes, renews and manages their paid term', async () => {
  await using k = await shopping()
  await k.deploy()
  let [plan, shirt] = await k.shirts()
  let product = plan.entity.eid
  let account = 'acct_subscriber_shop'
  await stamp(k.env, {
    entities: [{
      entity: { eid: k.space.eid },
      plan: { tier: 'plus' },
      seller: { via: 'stripe', account, ready: true },
    }],
  })
  let store = metaOf(appStore(k.env.STORE, k.space, k.app, k.env), {
    ...KERNEL,
    'x-yak-person': ADA,
    'x-yak-role': 'owner',
  })
  await store.apply([{
    entity: { eid: product },
    product: { interval: 'month' },
  }])

  let buyer = crypto.randomUUID()
  await stamp(k.env, { entities: [{ entity: { eid: buyer }, person: {} }] })
  let [cookie, owner] = await Promise.all([as(buyer), as(ADA)])
  let env = {
    ...k.env,
    STRIPE_KEY: 'sk_test_probe',
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
  }
  let event = (type: string, object: Record<string, unknown>) =>
    connected(env)(type, object, account)
  let send = (path: string, init: RequestInit = {}, as = cookie) =>
    apps.fetch(
      visit('/shop/api/pay/' + path, {
        ...init,
        headers: { cookie: as, ...init.headers },
      }),
      env,
    )
  let checkout = (...products: string[]) =>
    send('checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: products.map((product) => ({ product })) }),
    })
  let status = async (what = product, as = cookie, suffix = '') => {
    let answer = await send('subscription?product=' + what + suffix, {}, as)
    assertEquals(answer.status, 200, await answer.clone().text())
    return await answer.json()
  }
  let empty = { active: false, until: null, order: null }
  assertEquals(await status(), empty)
  let end = Math.floor(Date.now() / 1000) + 30 * 86400
  let renewed = end + 30 * 86400
  let iso = (unix: number) => new Date(unix * 1000).toISOString()
  let bill = (unix: number) => ({
    status: 'paid',
    lines: { data: [{ type: 'subscription', period: { end: unix } }] },
  })
  let subscription: Record<string, unknown> = {
    id: 'sub_shop',
    status: 'active',
    latest_invoice: bill(end),
  }
  let prior = bill(renewed)
  let calls: { path: string; body: Record<string, string> }[] = []
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (url, init) => {
    let at = new URL(String(url))
    if (at.hostname != 'api.stripe.com') return real(url, init)
    assertEquals(new Headers(init?.headers).get('stripe-account'), account)
    let path = at.pathname
    let body = Object.fromEntries(
      new URLSearchParams(String(init?.body ?? '')),
    )
    calls.push({ path, body })
    return Promise.resolve(Response.json(
      path == '/v1/checkout/sessions'
        ? { url: 'https://checkout.stripe.com/c' }
        : path == '/v1/subscriptions/sub_shop'
        ? subscription
        : path == '/v1/invoices'
        ? { data: [prior] }
        : path == '/v1/billing_portal/configurations'
        ? init?.method == 'GET' ? { data: [] } : { id: 'bpc_shop' }
        : path == '/v1/billing_portal/sessions'
        ? { url: 'https://billing.stripe.com/p/session/shop' }
        : null,
    ))
  })
  assertEquals((await checkout(product, shirt.entity.eid)).status, 400)
  assertEquals(calls.length, 0)
  assertEquals((await checkout(shirt.entity.eid)).status, 200)
  assertEquals(calls.at(-1)?.body.mode, 'payment')
  let started = await checkout(product)
  assertEquals(started.status, 200, await started.clone().text())
  assertEquals(await started.json(), { url: 'https://checkout.stripe.com/c' })
  let made = calls.at(-1)!.body
  assertEquals(made.mode, 'subscription')
  assertEquals(made['line_items[0][price_data][recurring][interval]'], 'month')
  assertEquals(
    made['line_items[0][price_data][unit_amount]'],
    String(plan.product.price_cents),
  )
  assertEquals(
    made['subscription_data[metadata][app_subscription]'],
    k.app.eid,
  )
  let metadata = Object.fromEntries(
    Object.entries(made).flatMap(([key, value]) => {
      let name = /^metadata\[(.+)\]$/.exec(key)?.[1]
      return name ? [[name, value]] : []
    }),
  )
  let invoice = {
    parent: { subscription_details: { subscription: 'sub_shop', metadata } },
  }
  // A paid invoice can arrive ahead of its Checkout Session.
  assertEquals(
    await event('invoice.paid', invoice),
    'no order for that subscription',
  )
  let session = {
    id: 'cs_subscriber_shop',
    customer: 'cus_shop',
    subscription: 'sub_shop',
    payment_status: 'paid',
    amount_total: plan.product.price_cents,
    metadata,
  }
  await event('checkout.session.completed', session)
  let order = sell.orderEid(session.id)
  assertEquals(await status(), { active: true, until: iso(end), order })
  assertEquals(await status(shirt.entity.eid), empty)
  assertEquals(await status(product, owner, '&buyer=' + buyer), {
    active: true,
    until: iso(end),
    order,
  })
  assertEquals(await status(product, owner), empty)
  assertEquals((await send('subscription?buyer=' + ADA)).status, 403)
  let portal = 'subscriptions/' + order + '/portal'
  assertEquals((await send(portal, { method: 'POST' }, owner)).status, 404)
  let manage = await send(portal, { method: 'POST' })
  assertEquals(manage.status, 200, await manage.clone().text())
  assertEquals(await manage.json(), {
    url: 'https://billing.stripe.com/p/session/shop',
  })
  assertEquals(calls.at(-1)?.body.customer, 'cus_shop')
  assertEquals(
    calls.at(-2)?.body['features[subscription_cancel][mode]'],
    'at_period_end',
  )

  subscription.latest_invoice = bill(renewed)
  await event('invoice.paid', invoice)
  assertEquals(await status(), { active: true, until: iso(renewed), order })
  subscription.status = 'past_due'
  subscription.latest_invoice = { status: 'open' }
  await event('invoice.payment_failed', invoice)
  assertEquals(await status(), { active: true, until: iso(renewed), order })

  let stopped = end - 31 * 86400
  subscription.status = 'canceled'
  subscription.ended_at = stopped
  await event('customer.subscription.deleted', { id: 'sub_shop', metadata })
  // An older delivery rereads the same current provider term.
  await event('checkout.session.completed', session)
  await event('invoice.paid', invoice)
  assertEquals(await status(), { active: false, until: iso(stopped), order })
  let rows = await store.query(line`.order.subscription=${'sub_shop'}`)
  assertEquals(rows.length, 1)
  assertEquals((rows[0].order as { until: string }).until, iso(stopped))
})

test('an owner lends a donation account and withdrawals preserve issued gifts', async () => {
  await using k = await shopping()
  await k.deploy()
  let owner = crypto.randomUUID()
  let lender = crypto.randomUUID()
  let account = 'acct_lender'
  let sandbox = 'acct_sandbox'
  let env = {
    ...k.env,
    STRIPE_KEY: 'rk_live_fixture',
    STRIPE_PUBLISHABLE_KEY: 'pk_live_fixture',
    STRIPE_WALLET_KEY: walletKey,
    STRIPE_CONNECT_WEBHOOK_SECRET: WHSEC,
    STRIPE_SANDBOX_KEY: 'rk_test_fixture',
    STRIPE_SANDBOX_PUBLISHABLE_KEY: 'pk_test_fixture',
    STRIPE_SANDBOX_WEBHOOK_SECRET: WHSEC,
    STRIPE_SANDBOX_ACCOUNT: sandbox,
  }
  await seated(env, k.dir)
  let cookie = await as(ADA)
  assertEquals((await feeAt(env, setting(cookie, '100'))).status, 200)
  await stamp(env, {
    entities: [
      { entity: { eid: owner }, person: {} },
      {
        entity: { eid: lender },
        doc: { title: 'Community Trust' },
        space: { slug: 'trust', store: 'trust' },
        seller: { via: 'stripe', account, ready: true },
        fee: { bps: 200 },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { space: lender, person: owner, role: 'owner' },
      },
      {
        entity: { eid: k.space.eid },
        doc: { title: 'Community Pantry' },
        comped: { until: '2100-01-01T00:00:00.000Z' },
      },
      friendSide(owner, ADA, { decided: { verdict: 'approved' } }),
      friendSide(ADA, owner, { decided: { verdict: 'approved' } }),
    ],
  })
  let store = metaOf(appStore(env.STORE, k.space, k.app, env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  })
  let fund = crypto.randomUUID()
  let testFund = crypto.randomUUID()
  let autoFund = crypto.randomUUID()
  await store.apply([{
    entity: { eid: fund },
    doc: { title: 'Food relief' },
    fund: { amounts_cents: '2500' },
    fund_receipt: { holder: 'Community Trust' },
  }, {
    entity: { eid: testFund },
    doc: { title: 'Sandbox food relief' },
    fund: { amounts_cents: '2500', test: true },
  }, {
    entity: { eid: autoFund },
    doc: { title: 'Relief when the account is live' },
    fund: { amounts_cents: '2500', test: true, auto_live: true },
  }])
  let fundStatus = async (id: string) =>
    (await apps.fetch(visit(`/shop/api/pay/give?status=1&fund=${id}`), env))
      .json()
  assertEquals((await fundStatus(autoFund)).test, true)
  let selling = async (slug: string, person: string) =>
    await (await apps.fetch(
      new Request('https://yaks.app/manage/' + slug + '/selling', {
        headers: { cookie: await as(person) },
      }),
      env,
    )).text()
  // A friend's space is one to pick, until it is shared with.
  let pantry = `<option value="${k.space.eid}"`
  assertStringIncludes(await selling('trust', owner), pantry)
  let wallets = walletDomains(globalThis.fetch)
  let grant = { space: lender, borrower: 'ada', withdraw: false }
  assertEquals((await pressed(env, { donationLoan: grant })).status, 403)
  let grantAsOwner = { env, dir: k.dir, person: owner } as Ctx
  let listed
  {
    using _ = stub(globalThis, 'fetch', wallets.fetch)
    listed = await call(grantAsOwner, 'space_donation_account', {
      space: 'trust',
      borrower: 'ada',
    })
  }
  assertEquals(wallets.domains, [{
    account,
    domain: 'ada.yaks.app',
    credential: `Bearer ${walletKey}`,
  }])
  assertStringIncludes(listed.text!, 'ada — designated Community Pantry')
  assertEquals((await fundStatus(autoFund)).test, false)
  assertEquals((await fundStatus(testFund)).test, true)
  let lent = await selling('trust', owner)
  assertStringIncludes(lent, 'Stop sharing this account with Community Pantry')
  assert(!lent.includes(pantry))
  assertStringIncludes(
    await selling('ada', ADA),
    'Donations go to Community Trust’s account, designated Community Pantry.',
  )

  let requests: { account: string | null; form: URLSearchParams }[] = []
  let reported: Record<string, unknown> = {}
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (url, init) => {
    if (
      String(url).startsWith(
        'https://api.stripe.com/v1/checkout/sessions/cs_bank?',
      )
    ) {
      return Promise.resolve(Response.json(reported))
    }
    if (
      String(url).startsWith(
        'https://api.stripe.com/v1/checkout/sessions/cs_old_test?',
      )
    ) {
      let on = new Headers(init?.headers).get('stripe-account')
      return Promise.resolve(
        on == sandbox
          ? Response.json({
            payment_status: 'paid',
            metadata: { space: k.space.eid, app: 'shop', fund: autoFund },
          })
          : Response.json({ error: { code: 'resource_missing' } }, {
            status: 404,
          }),
      )
    }
    if (String(url) != 'https://api.stripe.com/v1/checkout/sessions') {
      return real(url, init)
    }
    requests.push({
      account: new Headers(init?.headers).get('stripe-account'),
      form: new URLSearchParams(String(init?.body)),
    })
    let elements = requests.at(-1)!.form.get('ui_mode') == 'elements'
    return Promise.resolve(
      Response.json(
        elements
          ? { client_secret: 'cs_test_connected_secret' }
          : { url: 'https://checkout.stripe.com/test' },
      ),
    )
  })
  let checkout = (
    id: string,
    monthly = false,
    embedded = false,
    test?: boolean,
  ) =>
    apps.fetch(
      visit('/shop/api/pay/give', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fund: id,
          cents: 2500,
          monthly,
          embedded,
          bankDebit: embedded,
          test,
        }),
      }),
      env,
    )
  let metadata = (form: URLSearchParams) =>
    Object.fromEntries([...form].flatMap(([key, value]) => {
      let match = /^metadata\[(.+)\]$/.exec(key)
      return match ? [[match[1], value]] : []
    }))

  let live = await checkout(fund)
  assertEquals(live.status, 200, await live.text())
  let once = requests.at(-1)!
  assertEquals((await checkout(autoFund, false, false, true)).status, 409)
  assertEquals((await checkout(autoFund, false, false, false)).status, 200)
  assertEquals(requests.at(-1)!.account, account)
  assertEquals(metadata(requests.at(-1)!.form).gift_mode, 'live')
  let oldStatus = await apps.fetch(
    visit(`/shop/api/pay/give?fund=${autoFund}&payment=cs_old_test`),
    env,
  )
  assertEquals(await oldStatus.json(), { status: 'succeeded' })
  assertEquals(once.account, account)
  assertEquals(
    once.form.get('payment_intent_data[application_fee_amount]'),
    null,
  )
  assertEquals(
    once.form.get('line_items[0][price_data][product_data][name]'),
    'Gift to Community Pantry',
  )
  assertEquals(
    once.form.get('line_items[0][price_data][product_data][description]'),
    'Food relief',
  )
  assertEquals(
    once.form.get('payment_intent_data[statement_descriptor_suffix]'),
    'COMMUNITY PANTRY',
  )
  assertEquals(
    once.form.get('payment_intent_data[description]'),
    'Designated: Community Pantry',
  )
  assertEquals(
    once.form.get('payment_intent_data[metadata][designation]'),
    'Community Pantry',
  )
  let monthly = await checkout(fund, true)
  assertEquals(monthly.status, 200, await monthly.text())
  let recurring = requests.at(-1)!
  assertEquals(
    recurring.form.get('line_items[0][price_data][product_data][name]'),
    'Monthly gift to Community Pantry',
  )
  assertEquals(
    recurring.form.get('subscription_data[description]'),
    'Designated: Community Pantry',
  )
  assertEquals(
    recurring.form.get('subscription_data[metadata][designation]'),
    'Community Pantry',
  )

  assertEquals(
    recurring.form.get('subscription_data[application_fee_percent]'),
    null,
  )
  let trial = await checkout(testFund, false, true)
  assertEquals(trial.status, 200)
  assertEquals(await trial.json(), {
    checkout: {
      clientSecret: 'cs_test_connected_secret',
      publishableKey: 'pk_test_fixture',
      account: sandbox,
    },
  })
  let trialRequest = requests.at(-1)!
  assertEquals(trialRequest.account, sandbox)
  assertEquals(
    trialRequest.form.get('payment_intent_data[application_fee_amount]'),
    null,
  )
  assertEquals(trialRequest.form.get('ui_mode'), 'elements')
  assertEquals(trialRequest.form.get('payment_method_types[0]'), 'card')
  assertEquals(trialRequest.form.get('payment_method_types[1]'), 'link')
  assertEquals(
    trialRequest.form.get('payment_method_types[2]'),
    'us_bank_account',
  )
  assertEquals(
    trialRequest.form.get(
      'payment_method_options[us_bank_account][verification_method]',
    ),
    'instant',
  )
  assert(
    trialRequest.form.get('return_url')?.startsWith('https://ada.yaks.app/'),
  )
  assertEquals(trialRequest.form.get('success_url'), null)
  assertEquals(
    trialRequest.form.get('name_collection[individual][enabled]'),
    'true',
  )
  let status = await apps.fetch(
    visit(`/shop/api/pay/give?status=1&fund=${testFund}`),
    env,
  )
  assertEquals(await status.json(), {
    fund: testFund,
    title: 'Sandbox food relief',
    test: true,
    embedded: true,
  })

  let withdraw = await pressed(
    env,
    { donationLoan: { space: lender, borrower: k.space.eid, withdraw: true } },
    owner,
  )
  assertEquals(withdraw.status, 200, await withdraw.text())
  assertEquals((await checkout(fund)).status, 409)
  assertEquals((await fundStatus(autoFund)).test, true)
  let completed = (
    id: string,
    tags: Record<string, string>,
    livemode: boolean,
  ) => ({
    id,
    payment_status: 'paid',
    amount_total: 2500,
    livemode,
    customer_details: { email: 'donor@example.invalid' },
    metadata: tags,
  })
  let heard = connected(env)
  let tags = metadata(once.form)
  let paid = completed('cs_lent', tags, true)
  assertEquals(
    await heard('checkout.session.completed', {
      ...paid,
      metadata: { ...tags, space: lender },
    }, account),
    'not a platform donation route',
  )
  assertEquals(
    await heard('checkout.session.completed', paid, sandbox),
    'not a platform donation route',
  )
  assertEquals(
    await heard('checkout.session.completed', paid, account),
    'shop: gift 2500',
  )
  assertEquals(
    await heard('checkout.session.completed', paid, account),
    'unchanged',
  )
  assertEquals(
    await heard('invoice.paid', {
      id: 'in_lent',
      customer: 'cus_lent',
      customer_email: 'donor@example.invalid',
      amount_paid: 2500,
      livemode: true,
      parent: {
        subscription_details: {
          subscription: 'sub_lent',
          metadata: metadata(recurring.form),
        },
      },
    }, account),
    'shop: gift 2500',
  )

  let testEvent = connected(env, '/stripe/connect-test', WHSEC)
  let bank = {
    ...completed('cs_bank', metadata(trialRequest.form), false),
    status: 'complete',
    payment_status: 'unpaid',
  }
  let outcome = async (intent: string, payment = 'unpaid') => {
    reported = {
      ...bank,
      payment_status: payment,
      payment_intent: { status: intent },
    }
    let response = await apps.fetch(
      visit(`/shop/api/pay/give?fund=${testFund}&payment=cs_bank`),
      env,
    )
    return await response.json()
  }
  assertEquals(await outcome('processing'), { status: 'processing' })
  assertEquals(
    await testEvent('checkout.session.completed', bank, sandbox),
    'not paid yet (unpaid)',
  )
  assertEquals((await store.query(line`.gift`)).length, 2)
  assertEquals((await store.query(line`.mail`)).length, 2)
  assertEquals(await outcome('succeeded', 'paid'), { status: 'succeeded' })
  let settled = { ...bank, payment_status: 'paid' }
  assertEquals(
    await testEvent(
      'checkout.session.async_payment_succeeded',
      settled,
      sandbox,
    ),
    'shop: gift 2500',
  )
  assertEquals(
    await testEvent(
      'checkout.session.async_payment_succeeded',
      settled,
      sandbox,
    ),
    'unchanged',
  )
  let gifts = await store.query(line`.gift`)
  assertEquals(gifts.length, 3)
  assertEquals(
    gifts.map((row) => (row.gift as { designation: string }).designation),
    Array(3).fill('Community Pantry'),
  )
  let receipts = await store.query(line`.mail&?doc`)
  assertEquals(receipts.length, 3)
  for (let row of receipts) {
    let doc = row.doc as { title: string; body: string }
    assertStringIncludes(doc.title, 'Your gift to Community Pantry')
    assertStringIncludes(doc.body, 'Designated: Community Pantry')
  }
  assertEquals(await outcome('requires_payment_method'), { status: 'failed' })
  let failed = { ...bank, id: 'cs_bank_failed' }
  assertEquals(
    await testEvent('checkout.session.async_payment_failed', failed, sandbox),
    'shop: bank gift failed',
  )
  assertEquals(
    await testEvent('checkout.session.async_payment_failed', failed, sandbox),
    'unchanged',
  )
  assertEquals((await store.query(line`.gift`)).length, 3)
  let letters = await store.query(line`.mail&?doc`)
  assertEquals(letters.length, 4)
  assert(
    letters.some((row) =>
      (row.doc as { title: string }).title == 'Test bank donation failed'
    ),
  )

  await call(grantAsOwner, 'space_donation_account', {
    space: 'trust',
    borrower: 'ada',
  })
  await stamp(env, {
    entities: [{
      entity: { eid: k.space.eid },
      seller: { via: 'stripe', account: 'acct_own', ready: true },
    }],
  })
  assertEquals((await checkout(fund)).status, 200)
  assertEquals(requests.at(-1)!.account, 'acct_own')
  assertEquals(requests.at(-1)!.form.get('metadata[designation]'), null)
  assertEquals(
    requests.at(-1)!.form.get(
      'payment_intent_data[statement_descriptor_suffix]',
    ),
    null,
  )
})

test('fundraisers reserve a place once, use the saved gift portion and hide buyer details', async () => {
  await using k = await shopping()
  await k.deploy()
  let env = {
    ...k.env,
    STRIPE_SANDBOX_KEY: 'rk_test_fixture',
    STRIPE_SANDBOX_PUBLISHABLE_KEY: 'pk_test_fixture',
    STRIPE_SANDBOX_WEBHOOK_SECRET: WHSEC,
    STRIPE_SANDBOX_ACCOUNT: 'acct_sandbox',
  }
  let store = metaOf(appStore(env.STORE, k.space, k.app, env), {
    ...KERNEL,
    'x-yak-person': k.app.eid,
    'x-yak-role': 'editor',
  })
  let event = crypto.randomUUID()
  let campaign = crypto.randomUUID()
  let brick = crypto.randomUUID()
  let at = new Date().toISOString()
  await store.apply([{
    entity: { eid: event },
    fundraiser_page: { title: 'Dinner', body: 'A ticketed evening' },
    fundraiser_published: { at },
    fundraiser_offer: {
      page: event,
      name: 'Team ticket',
      capacity: 1,
      names: 2,
      price_cents: 2500,
      gift_cents: 1000,
      test: true,
    },
  }, {
    entity: { eid: campaign },
    fundraiser_page: { title: 'Brick drive', body: 'An ongoing fundraiser' },
    fundraiser_published: { at },
  }, {
    entity: { eid: brick },
    fundraiser_offer: {
      page: campaign,
      name: 'Named brick',
      capacity: 1,
      inscription_limit: 12,
      price_cents: 1500,
      gift_cents: 0,
      test: true,
    },
  }])
  let sessions: Map<string, Record<string, unknown>> = new Map()
  let requests: URLSearchParams[] = []
  let regular = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (url, init) => {
    let where = new URL(String(url))
    if (where.hostname !== 'api.stripe.com') return regular(url, init)
    if (init?.method === 'POST' && where.pathname === '/v1/checkout/sessions') {
      let form = new URLSearchParams(String(init.body))
      requests.push(form)
      let id = 'cs_test_fundraiser_' + requests.length
      let metadata = Object.fromEntries(
        [...form].flatMap(([key, value]) =>
          key.startsWith('metadata[') ? [[key.slice(9, -1), value]] : []
        ),
      )
      sessions.set(id, {
        id,
        metadata,
        status: 'open',
        payment_status: 'unpaid',
        client_secret: id + '_secret',
      })
      return Promise.resolve(Response.json(sessions.get(id)))
    }
    if (where.pathname.startsWith('/v1/checkout/sessions/')) {
      return Promise.resolve(
        Response.json(sessions.get(where.pathname.split('/').at(-1)!)),
      )
    }
    return Promise.resolve(Response.json({ id: 'pmd_test' }))
  })
  let buy = (body: Record<string, unknown>) =>
    apps.fetch(
      visit('/shop/api/pay/fundraiser', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
    )
  let send = (type: string, object: Record<string, unknown>) =>
    connected(env, '/stripe/connect-test', WHSEC)(type, object, 'acct_sandbox')
  let select = {
    offer: event,
    key: crypto.randomUUID(),
    names: ['Ada Guest', 'Bo Guest'],
    success: 'events?returned=1',
  }
  let first = await buy({ ...select, cents: 50, gift_cents: 2499 })
  assertEquals(first.status, 200, await first.clone().text())
  let opened = await first.json()
  let session = sessions.get(opened.checkout.id)!
  assertEquals(opened.total, 2500)
  assertEquals(opened.gift, 1000)
  assertEquals(requests[0].get('metadata[event]'), 'Dinner')
  assertEquals(
    requests[0].get('metadata[fund]'),
    k.space.title || k.space.slug,
  )
  assertEquals(
    requests[0].get('line_items[0][price_data][unit_amount]'),
    '2500',
  )
  assertEquals(
    (await buy({ ...select, key: crypto.randomUUID() })).status,
    409,
  )
  assertEquals((await (await buy(select)).json()).checkout, opened.checkout)
  assertEquals(requests.length, 1)
  assertEquals(
    await send('checkout.session.completed', {
      ...session,
      payment_status: 'paid',
      currency: 'usd',
      amount_total: 2500,
      payment_intent: 'pi_ticket',
    }),
    'fundraiser paid',
  )
  assertEquals(
    (await (await buy({ ...select, status: true })).json()).confirmed,
    true,
  )
  let inscription = {
    offer: brick,
    key: crypto.randomUUID(),
    inscription: 'In memory',
  }
  assertEquals(
    (await buy({ ...inscription, inscription: 'This inscription is too long' }))
      .status,
    400,
  )
  let bought = await buy(inscription)
  assertEquals(bought.status, 200, await bought.clone().text())
  let held = sessions.get((await bought.json()).checkout.id)!
  assertEquals(
    await send('checkout.session.expired', { ...held, status: 'expired' }),
    'fundraiser released',
  )
  assertEquals(
    (await buy({ ...inscription, key: crypto.randomUUID() })).status,
    200,
  )
  assertEquals(
    (await store.query(line`.fundraiser_confirmed&?fundraiser_purchase`))
      .length,
    1,
  )
  let outside = await apps.fetch(
    visit(
      '/shop/api/query?' + new URLSearchParams({
        q: '.fundraiser_purchase&?fundraiser_confirmed',
      }),
    ),
    env,
  )
  assert(!JSON.stringify(await outside.json()).includes('Ada Guest'))
})
