import { equal, match, ok, test } from '@yaks/testing'
import { mailDoc } from '@yaks/mail/vocab'
import { appsDoc } from '@yaks/platform/app-vocab'
import { memory, released } from './storefront_fixture.ts'
import { fetchApp } from '../crayonbloom/worker.ts'
import crayonbloom from '../crayonbloom/vocab.json' with { type: 'json' }
import vocab from './vocab.json' with { type: 'json' }
import worker from './worker.ts'

type Row = Record<string, Record<string, unknown> | undefined>
type App = (request: Request, env: never) => Promise<Response | null>

// A shipped order in a shop whose payment provider answers `refund`, and the
// doors a seller, a buyer and the platform's scheduled step knock on.
let shop = async (
  { app = worker.fetch as App, manifest = vocab, preview = false, refund }: {
    app?: App
    manifest?: { $defs: object }
    preview?: boolean
    refund?: 'succeeded' | 'failed' | 'pending' | 'refused'
  } = {},
) => {
  let { db, binding, g } = memory({
    $defs: {
      ...manifest.$defs,
      ...mailDoc.$defs,
      order: appsDoc.$defs!.order,
      service_quote: appsDoc.$defs!.service_quote,
    },
  } as never)
  let order = crypto.randomUUID(), sale = crypto.randomUUID()
  let asked: { request: string; order: string }[] = []
  let answer = {
    succeeded: { completed: {}, refund_sent: { reference: 're_1' } },
    pending: { refund_sent: { reference: 're_1' } },
    refused: {},
    failed: { refund_failed: {}, refund_sent: { reference: 're_1' } },
  }
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (path === '/pay/refunds') {
        asked.push(JSON.parse(String(init!.body)))
        return Promise.resolve(Response.json({}))
      }
      return path.startsWith('/pay/refunds/')
        ? Promise.resolve(Response.json(answer[refund ?? 'succeeded']))
        : binding.fetch(path, init)
    },
  }
  let receipt = {
    id: order,
    reference: order,
    status: 'SHIPPED',
    changed: '2026-12-29T19:16:16Z',
    message: '',
    tracking: ['https://track.example/1'],
  }
  // The platform writes the quote and the sale.
  await g.apply([
    {
      entity: { eid: crypto.randomUUID() },
      print_service: {
        preview,
        margin: 2000,
        product: 'picture',
        contact: 'hello@shop.example',
      },
    },
    { entity: { eid: crypto.randomUUID() }, tool: { name: 'print_step' } },
    {
      entity: { eid: order },
      service_quote: {
        snapshot: JSON.stringify({
          total: 8953,
          currency: 'usd',
          buyer: 'buyer',
          revision: 'r',
        }),
      },
      print_order: {
        quote: order,
        person: 'buyer',
        document: crypto.randomUUID(),
        preview,
        manifest: { revision: 'r' },
        print: {
          title: 'The Fox’s Den',
          quantity: 1,
          address: { name: 'Ada Lane' },
        },
      },
      print_paid: {
        checkout: 'c',
        payment: 'pi_1',
        total: 8953,
        currency: 'usd',
      },
      print_receipt: receipt,
    },
    ...preview ? [] : [{
      entity: { eid: sale },
      order: {
        quote: order,
        status: 'paid',
        intent: 'pi_1',
        total_cents: 8953,
        tax_cents: 380,
        currency: 'usd',
      },
    }],
  ], { trusted: true })
  let env = { APP, STORE: binding, FILES: released }
  let ask = async (path: string, init: RequestInit = {}) =>
    ok(await app(new Request(path, init), env as never))
  let home = 'https://shop.example/'
  let service = (name: string, body: object, headers: HeadersInit) =>
    ask(home + 'service/' + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  let offer = (more = {}, role = 'editor') =>
    service('refund_offer', { order, ...more }, { 'x-yak-role': role })
  let read = async (id = order) =>
    (await db.query(`.entity.eid=${id} *`))[0] as unknown as Row
  return {
    db,
    order,
    asked,
    receipt,
    offer,
    ask,
    read,
    sale: () => read(sale),
    link: async () => (await (await offer()).json()).url as string,
    press: (url: string, origin = 'https://shop.example') =>
      ask(url, { method: 'POST', headers: { origin } }),
    step: () => service('step', { order }, { 'x-yak-command-call': 'call' }),
    letters: async () =>
      (await db.query<{
        doc: { title: string }
        mail: { reply_address?: string }
      }>('.mail&?doc&?deliver')).map((row) => [
        row.doc.title,
        row.mail.reply_address,
      ]),
  }
}

let opened = await shop()
let openedAt = await opened.link()
test('opening a refund link shows the book and the whole sum, and refunds nothing', async () => {
  let page = await opened.ask(openedAt)
  equal(page.status, 200)
  match(page.headers.get('cache-control'), 'private, no-store')
  let html = await page.text()
  ok(html.includes('The Fox’s Den') && html.includes('Refund my $89.53'))
  await opened.ask(openedAt, { method: 'HEAD' })
  let row = await opened.read()
  equal([row.print_refund_taken, row.wake, opened.asked], [
    undefined,
    undefined,
    [],
  ])
  equal(await opened.link(), openedAt)
})

let twice = await shop()
let twiceAt = await twice.link()
test('pressing twice refunds once, and leaves the shipment and sale alone', async () => {
  let sale = await twice.sale()
  await Promise.all([twice.press(twiceAt), twice.press(twiceAt)])
  equal((await twice.step()).status, 200)
  await twice.press(twiceAt)
  await twice.step()
  equal(twice.asked.length, 1)
  let row = await twice.read()
  equal(row.print_refunded?.id, 're_1')
  equal(row.print_receipt, twice.receipt)
  equal(row.wake, undefined)
  equal(await twice.sale(), sale)
  equal(await twice.letters(), [[
    'Refund taken: “The Fox’s Den” for Ada Lane',
    'noreply@shop.example',
  ]])
  let html = await (await twice.ask(twiceAt)).text()
  ok(html.includes('Your refund is on its way.'))
  ok(!html.includes('<form'))
})

let failing = await shop({ refund: 'failed' })
let failingAt = await failing.link()
test('a refund the provider cannot send says so and asks the seller once', async () => {
  await failing.press(failingAt)
  await failing.step()
  await failing.step()
  let html = await (await failing.ask(failingAt)).text()
  ok(html.includes('Your refund didn’t go through.'))
  equal((await failing.read()).print_refunded, undefined)
  equal(
    (await failing.letters()).filter(([title]) =>
      title!.startsWith('Refund failed')
    ),
    [['Refund failed: “The Fox’s Den” for Ada Lane', undefined]],
  )
})

let refused = await shop({ refund: 'refused' })
let refusedAt = await refused.link()
test('a refund the provider never accepts is failed after an hour', async () => {
  await refused.press(refusedAt)
  await refused.step()
  equal((await refused.read()).print_refund_failed, undefined)
  await refused.db.apply([{
    entity: { eid: refused.order },
    print_refund_taken: { at: new Date(Date.now() - 3_700_000).toISOString() },
  }])
  await refused.step()
  let html = await (await refused.ask(refusedAt)).text()
  ok(html.includes('Your refund didn’t go through.'))
  equal((await refused.read()).wake, undefined)
})

let pending = await shop({ refund: 'pending' })
let pendingAt = await pending.link()
test('a refund still on its way is looked at again', async () => {
  await pending.press(pendingAt)
  await pending.step()
  let row = await pending.read()
  equal(row.print_refunded, undefined)
  equal(row.wake?.every, '1m')
})

let withdrawn = await shop()
let withdrawnAt = await withdrawn.link()
test('a withdrawn, guessed or foreign press takes nothing', async () => {
  equal(
    (await withdrawn.press(withdrawnAt, 'https://evil.example')).status,
    403,
  )
  equal((await withdrawn.offer({}, 'viewer')).status, 403)
  await withdrawn.press(
    withdrawnAt.replace(/offer=.*/, 'offer=' + crypto.randomUUID()),
  )
  await withdrawn.offer({ withdraw: true })
  await withdrawn.press(withdrawnAt)
  equal((await withdrawn.ask(withdrawnAt)).status, 410)
  equal((await withdrawn.read()).print_refund_taken, undefined)
})

let bloom = await shop({
  app: fetchApp as App,
  manifest: crayonbloom,
  preview: true,
})
let bloomAt = await bloom.link()
test('CrayonBloom refunds a preview order the same way, with no payment', async () => {
  ok((await (await bloom.ask(bloomAt)).text()).includes('This is a test order'))
  await bloom.press(bloomAt)
  await bloom.step()
  ok((await bloom.read()).print_refunded)
  equal(bloom.asked, [])
})
