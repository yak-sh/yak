// Buying and renewing a domain for a space: its checkout, opened for an owner
// at the registry's price with no markup, and what the payment being heard
// does. A bought domain is one order by its checkout's derived eid; a renewal
// that no longer matches what is due is refunded. The host lends the payment
// provider's plans and the registrar (./billing-host.ts).
import type { Bought } from '@yaks/host/payments'
import {
  dollars as price,
  offerLine,
  type Order,
  ordered,
  remaining,
  sold as onSale,
} from '@yaks/domains'
import { HOST, others } from '@yaks/domains/attach'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { CallError } from '@yaks/tools/errors'
import { defect } from '@yaks/workerd/defects'
import { elsewhere } from './billing.ts'
import type { DomainBilling as Billing } from '@yaks/platform/billing-host'
import type { Space } from '@yaks/platform/directory-types'
import {
  boughtRenewal,
  choiceOf,
  paidReceipt,
  refuseRenewal,
  renewalRefunded,
} from '@yaks/platform/domain-renewal'
import { apex } from '@yaks/platform/host'
import * as news from '@yaks/platform/owner-news'
import { json, payerFor, tagsOf, whose } from './plan-billing.ts'
import { CURRENCY, planName } from '@yaks/platform/plans'
import { manageAt } from '@yaks/platform/routes'
import { domainsFull, domainsIncluded } from './standing.ts'

/** A domain's checkout, paid once at the price the registry asked for its
 * first year (@yaks/domains), with no markup, opened for the space that
 * orders it. Later years come with the space's paid plan, as its name on
 * the checkout says. Its paid event writes the order (`domainBought`); the address
 * is the caller's to hand on. */
export let domainCheckout = async (
  host: Billing,
  space: Space,
  email: string,
  person: string,
  order: Omit<Order, 'space' | 'live'>,
): Promise<string> => {
  let lent = await host.plans()
  if (!lent.on()) throw new Error('payments are not set up here')
  let back = manageAt(space.slug, 'domains', host)
  return await lent.once({
    payer: await payerFor(host, lent, space, email, host.directory()),
    name: `${order.name} · first year`,
    cents: order.cents,
    currency: CURRENCY,
    done: `${back}?domain=${encodeURIComponent(order.name)}`,
    cancel: `${back}?q=${encodeURIComponent(order.name)}`,
    reference: space.eid,
    tags: {
      ...tagsOf(host, space),
      person,
      domain: order.name,
      cents: String(order.cents),
      ...order.renews != null ? { renews: String(order.renews) } : {},
    },
  })
}

// Buy a domain for a space: the provider's checkout at the
// registry's price, opened only for the owner of a space whose plan includes
// domains, for a name the registry will register now. Answers the URL, as
// `checkout` does, from a signed-in page only: a tool never opens a checkout
// (C-33033), it sends the person to Domains.
export let buyDomain = async (
  host: Billing,
  req: Request,
  space: Space,
  form: FormData,
): Promise<Response> => {
  let person = await host.buyer(req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let dir = host.directory()
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      `only an owner of ${space.slug} may buy its domains`,
    )
  }
  if (!domainsIncluded(space)) {
    return json(409, 'not_included', `domains come with ${planName('plus')}`)
  }
  let name = String(form.get('domain') ?? '').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
  if (!HOST.test(name)) {
    return json(400, 'bad_domain', 'a domain like herbusiness.com')
  }
  if (await dir.hostname(name)) {
    return json(409, 'taken', `${name} is already held on yaks.app`)
  }
  let full = domainsFull(space, others(await dir.hosts(space), name), host)
  if (full) return json(409, 'not_included', full)
  let lent = await host.plans()
  if (!lent.on()) return json(503, 'no_billing', 'domains are not on sale here')
  try {
    let [offer] = (await host.registry().check([name])).map(onSale)
    if (!offer?.registrable || offer.cents == null) {
      return json(
        409,
        'not_registrable',
        offer ? offerLine(offer) : `${name} can't be bought here`,
      )
    }
    let quoted = form.get('cents')
    let renewal = form.get('renews')
    if (
      (quoted != null && Number(quoted) != offer.cents) ||
      (renewal != null && Number(renewal) != offer.renews)
    ) {
      return json(
        409,
        'price_changed',
        `${name}'s price changed. Search again to see the latest price.`,
      )
    }
    let email = await dir.emailAt(person) ?? ''
    let url = await domainCheckout(host, space, email, person, {
      name,
      cents: offer.cents,
      renews: offer.renews,
    })
    return Response.json({ url, price: price(offer.cents) })
  } catch (e) {
    if (e instanceof CallError) return json(503, e.code, e.message)
    defect(e, { request: 'buy a domain' })
    return json(
      502,
      'checkout_failed',
      'We couldn’t open checkout for this domain. You haven’t placed an order. Try opening checkout again.',
    )
  }
}

export let renewDomain = async (
  host: Billing,
  req: Request,
  space: Space,
  form: FormData,
): Promise<Response> => {
  let person = await host.buyer(req)
  if (!person) return json(401, 'unauthorized', 'Sign in first.')
  let dir = host.directory()
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      'Only a space owner can pay for its domain renewal.',
    )
  }
  let orders = await dir.domainOrders(space)
  let purchase = orders.find((r) =>
    r.order.name == form.get('renew_domain') && r.registered
  )
  let renewal = purchase?.renewal
  if (!purchase || !renewal) {
    return json(409, 'no_renewal', 'No renewal is due for this domain.')
  }
  let name = purchase.order.name
  let lent = await host.plans()
  if (!lent.on()) {
    return json(503, 'no_billing', 'Checkout is currently unavailable.')
  }
  let status = await host.registration(name)
  if (
    status?.expires_at !== renewal.expires ||
    Date.parse(renewal.expires) <= (host.CLOCK?.now() ?? Date.now())
  ) {
    return json(409, 'no_renewal', 'No renewal is due for this domain.')
  }
  let terms = await choiceOf(host, space, orders)
  let cents = remaining(
    purchase,
    renewal.cents,
    terms.for(purchase, renewal.expires),
    renewal.expires,
  )
  if (
    cents <= 0 || Number(form.get('cents')) != cents ||
    form.get('expires') != renewal.expires
  ) {
    return json(
      409,
      'price_changed',
      'The renewal changed. Review it in Domains.',
    )
  }
  let email = await dir.emailAt(person)
  if (!email) {
    return json(409, 'no_email', 'Add an email address to pay for your domain.')
  }
  let back = manageAt(space.slug, 'domains', host)
  let charged = Math.max(cents, lent.minimum?.(CURRENCY) ?? 0)
  let extra = charged - cents
  let url = await lent.once({
    payer: await payerFor(host, lent, space, email, dir),
    name: `${name} · annual renewal${
      extra ? ` · ${price(extra)} refunded automatically` : ''
    }`,
    cents: charged,
    currency: CURRENCY,
    done: `${back}?renewed=${encodeURIComponent(name)}#${name}`,
    cancel: `${back}#${name}`,
    reference: purchase.eid,
    tags: {
      ...tagsOf(host, space),
      person,
      renewal: purchase.eid,
      expires: renewal.expires,
      cents: String(cents),
      ...extra ? { extra: String(extra) } : {},
    },
  })
  return Response.json({ url })
}

// A refund the provider could not make is a failure.
let checkRefund = (
  heard: Bought,
  refund: { id: string; status: string },
) => {
  if (refund.status == 'failed' || refund.status == 'canceled') {
    throw new Error(
      `Refund ${refund.id} for the domain renewal payment ${heard.checkout} ${refund.status}`,
    )
  }
}

// Checkout providers can impose a minimum for a standalone payment. Settle
// the difference with the same refund key on every delivery, including a
// delivery retried after the renewal receipt committed.
let settleRenewal = async (host: Billing, heard: Bought, answer: string) => {
  let extra = Number(heard.tags.extra)
  if (!(extra > 0)) return answer
  checkRefund(
    heard,
    await (await host.plans()).refunded({
      key: `domain-renewal-excess|${heard.checkout}`,
      checkout: heard.checkout,
      cents: extra,
      tags: { renewal: heard.tags.renewal },
    }),
  )
  return answer
}

export let renewalBought = async (
  host: Billing,
  heard: Bought,
): Promise<string> => {
  if (elsewhere(heard.tags, apex(host))) return 'elsewhere'
  if (!heard.paid) return 'not paid yet'
  let { space: owner, renewal: eid, expires } = heard.tags
  let dir = host.directory()
  let receipt = paidReceipt(heard.checkout)
  if (await dir.renewalPaid(receipt)) {
    return await settleRenewal(host, heard, 'already renewed')
  }
  // Once a payment is going back it stays so, whatever its delivery is told.
  let refused = await dir.renewalRefused(receipt)
  let space = owner ? await dir.at(owner) : null
  let orders = space ? await dir.domainOrders(space) : []
  let purchase = orders.find((r) => r.eid == eid)
  if (
    !refused && heard.live && space && purchase?.renewal?.expires == expires &&
    !purchase.renewal.checkout
  ) {
    let terms = await choiceOf(host, space, orders)
    let price = purchase.renewal.cents
    let due = remaining(purchase, price, terms.for(purchase, expires), expires)
    let status = await host.registration(purchase.order.name)
    if (
      due > 0 && due == Number(heard.tags.cents) &&
      status?.expires_at == expires
    ) {
      try {
        await boughtRenewal(
          dir,
          space,
          purchase,
          expires,
          price - due,
          heard.checkout,
        )
        let owners = await dir.owners(space)
        host.told(owners, (rows) =>
          news.paid(
            `renewal|${heard.checkout}`,
            news.namedOf(rows.get(owners[0])!),
            due,
            `to renew ${purchase.order.name} (${space.slug})`,
          ))
        return await settleRenewal(host, heard, 'renewal paid')
      } catch (error) {
        if (!(error instanceof Stale)) throw error
        if (await dir.renewalPaid(paidReceipt(heard.checkout))) {
          return await settleRenewal(host, heard, 'already renewed')
        }
      }
    }
  }
  if (!refused) {
    try {
      await refuseRenewal(dir, heard.checkout)
    } catch (error) {
      // Another delivery of this payment applied it meanwhile.
      if (!(error instanceof Stale) || !await dir.renewalPaid(receipt)) {
        throw error
      }
      return await settleRenewal(host, heard, 'already renewed')
    }
  }
  let refund = await (await host.plans()).refunded({
    key: `domain-renewal-refund|${heard.checkout}`,
    checkout: heard.checkout,
    tags: { space: owner, renewal: eid },
  })
  // Told before a failed refund throws: the domain is unrenewed either way.
  if (space && heard.live) {
    await renewalRefunded(host, dir, space, eid, heard.checkout)
  }
  checkRefund(heard, refund)
  return 'renewal payment refunded'
}

// A domain's checkout heard: the order written once its money is there, by
// the checkout's own derived eid, so a payment told twice orders once. The
// directory's `register_domain` effect takes it from there.
export let domainBought = async (
  host: Billing,
  heard: Bought,
): Promise<string> => {
  let here = apex(host)
  if (elsewhere(heard.tags, here)) return 'elsewhere'
  if (!heard.paid) return 'not paid yet'
  let { domain: name, serves, renews } = heard.tags
  let dir = host.directory()
  let space = await whose(dir, { space: heard.tags.space || heard.reference })
  if (!space) {
    if (!heard.live && heard.tags.apex != here) return 'elsewhere'
    defect(new Error(`no space owns the domain bought at ${heard.checkout}`), {
      request: 'a purchase heard',
    })
    return 'unattributed'
  }
  let eid = derivedEid('domain-order|' + heard.checkout)
  try {
    await host.stamp({
      entities: [ordered(eid, heard.checkout, {
        name,
        space: space.eid,
        ...serves ? { serves } : {},
        ...renews ? { renews: Number(renews) } : {},
        cents: Number(heard.tags.cents) || 0,
        renewalTerms: true,
        live: heard.live,
      })],
    })
  } catch (e) {
    if (e instanceof Stale && e.eid == eid) return 'already ordered'
    throw e
  }
  let owners = await dir.owners(space)
  host.told(owners, (rows) =>
    news.paid(
      `domain|${heard.checkout}`,
      news.namedOf(rows.get(owners[0])!),
      Number(heard.tags.cents) || 0,
      `for ${name} (${space.slug})`,
    ))
  return `${space.slug} bought ${name}`
}
