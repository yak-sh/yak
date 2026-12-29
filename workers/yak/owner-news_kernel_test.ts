// yaks.app's owners hear of people: a sign-up, an invitation sent and one
// accepted, a friend asked and one accepted, a plan paid for, renewed and
// ended (owner-news.ts), each told to the `yak` space's Operator; and of a bot
// account, nothing.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { stub } from '@std/testing/mock'
import {
  accepted,
  apexPost,
  connector,
  fresh,
  type Kernel,
  kernel,
  seed,
  signIn,
  tagged,
  unique,
  WEBHOOK_SECRET,
} from './probe.ts'
import { delivered, fakeSub } from '@yaks/stripe/testing'
import { FUNNEL } from '@yaks/visits/view-point'
import { events } from '../../packages/operator/testing-events.ts'

let k = await kernel()
let heard = async (k: Kernel) => {
  let platform = (await k.dir.platform())!
  // A sign-up is told by the directory's pool, behind the answer.
  await k.settled()
  await k.deliveries()
  let { lines, updates } = await events(k, platform.eid, k.owner.person)
  assertEquals(updates, [])
  return lines.join('\n')
}
let tool = (p: { cookie: string }, name: string, args = {}) =>
  connector(k, p.cookie).tool(name, args)

test("a person's sign-up, invitation and friend request reach the owner", async () => {
  let ann = await signIn(k)
  assertStringIncludes(await heard(k), `${ann.email} joined yaks.app`)

  let her = await signIn(k), bo = her.email
  await tool(ann, 'member_add', { email: bo })
  assertStringIncludes(await heard(k), `invited ${bo} to `)
  await accepted(k, bo, her.cookie)
  assertStringIncludes(await heard(k), `${bo} accepted ${ann.email}`)

  await tool(ann, 'friend_add', { person: her.person })
  assertStringIncludes(await heard(k), `${bo} to be friends`)
  await tool(her, 'friend_add', { person: ann.person })
  let page = await heard(k)
  assertStringIncludes(
    page,
    `${bo} accepted ${ann.email}'s invitation to be friends`,
  )
})

test("a bot account's sign-up and invitation reach nobody", async () => {
  let before = await heard(k)
  let bot = await signIn(
    k,
    `probe-${crypto.randomUUID().slice(0, 8)}@bot.yak.sh`,
  )
  let friend = `${crypto.randomUUID().slice(0, 8)}@example.com`
  await tool(bot, 'member_add', { email: friend })
  let after = await heard(k)
  assert(!after.includes(bot.email), 'the bot signing up is told')
  assert(!after.includes(friend), "the bot's invitation is told")
  assertStringIncludes(after, 'joined yaks.app')
  assert(after.length >= before.length)
})

test('paid invoices and refunds reach the owner independently of plan state', async () => {
  let k = await fresh({
    STRIPE_KEY: 'sk_test_probe',
    STRIPE_PRICE: 'price_plus_month',
    STRIPE_PRICE_KEPT: ['price_plus_legacy'],
    STRIPE_PRICE_PRO_YEAR: 'price_pro_year',
  })
  try {
    let slug = unique('payer')
    let { eids } = await seed(k, [{ slug, apps: [] }])
    let post = (type: string, object: unknown, at: number) =>
      delivered(
        apexPost(k),
        '/stripe/webhook',
        WEBHOOK_SECRET,
        type,
        object,
        '',
        at,
      )
    let tags = tagged(eids[slug])
    let now = Math.floor(Date.now() / 1000)
    let legacy = { id: 'price_plus_legacy', recurring: { interval: 'month' } }
    let yearly = { id: 'price_pro_year', recurring: { interval: 'year' } }
    let sub = fakeSub(tags, { items: { data: [{ price: legacy }] } })
    let bill = (id: string, reason: string, cents: number, price: string) => ({
      id,
      livemode: true,
      billing_reason: reason,
      amount_paid: cents,
      total: 1200,
      currency: 'usd',
      parent: {
        subscription_details: { subscription: sub.id, metadata: tags },
      },
      lines: {
        data: [{
          id: 'il_plan',
          amount: 1200,
          pricing: { price_details: { price } },
        }],
      },
    })
    let started = {
      ...bill('in_start', 'subscription_create', 675, legacy.id),
      parent: undefined,
      subscription: sub.id,
      subscription_details: { metadata: tags },
      lines: { data: [{ id: 'il_legacy', amount: 900, price: legacy }] },
    }
    let renewed = bill('in_renewed', 'subscription_cycle', 900, legacy.id)
    let upgraded = bill('in_upgrade', 'subscription_update', 3421, yearly.id)
    upgraded.lines.data.unshift({
      id: 'il_credit',
      amount: -450,
      pricing: { price_details: { price: legacy.id } },
    })
    let current = sub
    let fetch = globalThis.fetch
    using _ = stub(globalThis, 'fetch', async (input, init) => {
      let url = new URL(String(input instanceof Request ? input.url : input))
      if (url.hostname != 'api.stripe.com') return await fetch(input, init)
      assertEquals(init?.method, 'GET')
      if (url.pathname == `/v1/subscriptions/${sub.id}`) {
        return Response.json(current)
      }
      if (url.pathname == '/v1/subscriptions') {
        return Response.json({ data: [], has_more: false })
      }
      if (url.pathname == `/v1/prices/${legacy.id}`) {
        return Response.json(legacy)
      }
      if (url.pathname == `/v1/prices/${yearly.id}`) {
        return Response.json(yearly)
      }
      if (url.pathname == '/v1/invoice_payments') {
        assertEquals(
          url.searchParams.get('payment[payment_intent]'),
          'pi_upgrade',
        )
        return Response.json({
          data: [{ id: 'inpay_upgrade', invoice: upgraded.id }],
        })
      }
      if (url.pathname == `/v1/invoices/${upgraded.id}`) {
        return Response.json(upgraded)
      }
      if (url.pathname == `/v1/invoices/${upgraded.id}/lines`) {
        return Response.json(upgraded.lines)
      }
      throw new Error(`Unexpected Stripe request: ${url.pathname}`)
    })

    await post('customer.subscription.updated', sub, now)
    assert(!(await heard(k)).includes(`started the Plus plan for ${slug}`))
    await post('invoice.paid', started, now + 1)
    assertStringIncludes(
      await heard(k),
      `started the Plus plan for ${slug}: $6.75 paid (billed per month)`,
    )

    current = {
      ...sub,
      items: { data: [{ price: yearly }] },
      current_period_end: sub.current_period_end + 365 * 86400,
    }
    await post('customer.subscription.updated', current, now + 3)
    // A late renewal is still a payment, and the older invoice's price is
    // independent of the customer's current yearly subscription.
    await post('invoice.paid', renewed, now + 2)
    let updates = await heard(k)
    let renewal =
      `renewed the Plus plan for ${slug}: $9 paid (billed per month)`
    assertStringIncludes(updates, renewal)
    await post('invoice.paid', renewed, now + 2)
    assertEquals(
      (await heard(k)).split(renewal).length,
      updates.split(renewal).length,
    )

    await post('invoice.paid', {
      ...upgraded,
      lines: { data: upgraded.lines.data.slice(0, 1), has_more: true },
    }, now + 4)
    assertStringIncludes(
      await heard(k),
      `paid for a change to the Pro plan for ${slug}: $34.21 paid (billed per year)`,
    )
    await post(
      'invoice.paid',
      bill('in_free', 'subscription_cycle', 0, yearly.id),
      now + 5,
    )
    assertStringIncludes(
      await heard(k),
      `renewed the Pro plan for ${slug}: $0 charged (billed per year)`,
    )

    // The funnel counts the three invoices money was paid on, once each: not
    // the plan's changes, the invoice told twice again, nor the free one.
    let counted = k.views.points.filter((p) =>
      p.indexes?.[0] == FUNNEL && p.blobs![1] == 'paid'
    )
    assertEquals(counted.length, 3)

    let refund = {
      id: 're_partial',
      status: 'pending',
      amount: 421,
      payment_intent: 'pi_upgrade',
    }
    let refunded =
      `received a $4.21 refund on the $34.21 invoice for the Pro plan for ${slug}`
    await post('refund.created', refund, now + 6)
    assert(!(await heard(k)).includes(refunded))
    await post('refund.updated', { ...refund, status: 'succeeded' }, now + 7)
    assertStringIncludes(await heard(k), `${refunded} (billed per year)`)
    assertEquals((await k.dir.at(eids[slug]))?.plan?.tier, 'pro')

    await post('customer.subscription.updated', {
      ...current,
      cancel_at_period_end: true,
    }, now + 8)
    assertStringIncludes(await heard(k), `cancelled the Pro plan for ${slug}`)
    await post('customer.subscription.deleted', {
      ...current,
      status: 'canceled',
      ended_at: now + 9,
    }, now + 9)
    assertStringIncludes(
      await heard(k),
      `The Pro plan for ${slug} ended; it is on the free plan.`,
    )
  } finally {
    await k.stop()
  }
})
