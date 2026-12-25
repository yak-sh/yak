// The annual renewal of a registered domain: what its space owes past its
// plan's credit, what its owners are told, and the receipt a payment leaves.
import {
  chosen,
  covered,
  creditFor,
  DAY,
  remaining,
  RENEWAL_WINDOW,
  stuck,
} from '@yaks/domains'
import { domainCredit, planTier } from './plans.ts'
import { amount, perUnit } from '@yaks/text/money'
import { managePath } from './routes.ts'
import { day } from '@yaks/ui/relative'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { type Built, line } from '@yaks/query'
import { token } from '@yaks/graph/sha256'
import { derivedEid } from '@yaks/graph/identity'
import type {
  BillingDirectory as Directory,
  Crediting,
  DomainPurchase as Purchase,
  Renewing,
} from './billing-host.ts'
import type { Role, Space } from './directory-types.ts'

export let creditOf = async (
  host: Crediting,
  { plan }: Space,
): Promise<number> => {
  let tier = planTier(plan, host.CLOCK?.now() ?? Date.now())
  let monthly = domainCredit(tier, 'month')
  let yearly = domainCredit(tier, 'year')
  if (monthly == yearly) return monthly
  if (plan?.per) return domainCredit(tier, plan.per)
  if (!plan?.subscription) return 0
  let provider = await host.plans()
  if (!provider.on()) return 0
  let subscription = await provider.subscription(plan.subscription)
  if (!subscription?.per) {
    throw new Error(`No billing interval for subscription ${plan.subscription}`)
  }
  return domainCredit(tier, subscription.per)
}

export let choiceOf = async (
  host: Crediting,
  space: Space,
  orders: Purchase[],
): Promise<{
  choice: Purchase | undefined
  credit: number
  for: (purchase: Purchase, expires: string | null | undefined) => number
}> => {
  let choice = chosen(orders, space.domainChoice)
  let credit = choice ? await creditOf(host, space) : 0
  return {
    choice,
    credit,
    for: (purchase: Purchase, expires: string | null | undefined) =>
      creditFor(purchase, choice?.eid, credit, space.domainCreditUsed, expires),
  }
}

export let chooseDomain = async (
  dir: Directory,
  space: Space,
  role: Role | null,
  name: string,
  headers: Record<string, string>,
): Promise<void> => {
  if (role != 'owner') {
    throw new CallError(
      'access',
      'Only a space owner can choose its included domain.',
    )
  }
  let order = (await dir.domainOrders(space)).find((r) =>
    r.registered && r.order.name == name
  )
  if (!order) {
    throw new CallError(
      'missing',
      'The domain does not belong to the selected space.',
    )
  }
  await dir.stamp({
    entities: [{
      entity: { eid: order.eid },
      $was: { domain_order: { space: token(space.eid) } },
    }, {
      entity: { eid: space.eid },
      domain_choice: { order: order.eid },
    }],
  }, headers)
}

// Tell the owners' Operators of a renewal, once for each `key`: a line that
// waits, or, where the domain lapses unless someone acts (`needs`), a turn
// that decides whether its owner hears of it.
let tell = async (
  host: Renewing,
  dir: Directory,
  space: Space,
  purchase: Pick<Purchase, 'eid'> & { order: { name: string } },
  key: string,
  words: string,
  needs?: true,
) => {
  let owners = await dir.owners(space)
  let path = managePath('domains', space.slug) + '#' + purchase.order.name
  await Promise.all(owners.map((to) =>
    host.recordEvent(space.eid, {
      to,
      words: `${words} [Manage domain](${path})`,
      id: `domain-renewal|${key}|${purchase.eid}`,
      ...needs ? { needs } : {},
    })
  ))
}

let mark = async (
  dir: Directory,
  purchase: Purchase,
  part: string,
  value: Record<string, unknown> | null,
) =>
  await dir.stamp({
    entities: [{
      entity: { eid: purchase.eid },
      [part]: value,
      $was: { domain_order: { space: token(purchase.order.space) } },
    }],
  })

/** A domain's renewal work threw: its owners hear of it once it lasts
 * (`stuck`), and never of a passing error. */
export let renewalFailed = async (
  host: Renewing,
  dir: Directory,
  space: Space,
  purchase: Purchase,
  now: number,
): Promise<void> => {
  let expires = [purchase.renewal?.expires, purchase.registered?.expires]
    .filter((at): at is string => !!at).sort().at(-1)
  let next = stuck(purchase.failing, expires, now)
  if (next.tell) {
    await tell(
      host,
      dir,
      space,
      purchase,
      `failed|${expires}`,
      `Renewal for ${purchase.order.name}, registered until ${
        day(expires!, 'UTC')
      }, keeps failing. yaks.app will try again. Open Domains to check it.`,
      true,
    )
  }
  // Written after the telling, so one that fails is told on the next throw.
  if (!purchase.failing || next.tell) {
    await mark(dir, purchase, 'domain_renewal_failing', next.mark)
  }
}

export let renewalRecovered = async (
  dir: Directory,
  purchase: Purchase,
): Promise<void> => {
  if (purchase.failing) {
    await mark(dir, purchase, 'domain_renewal_failing', null)
  }
}

/** Tell the owners who paid that a renewal payment went back. */
export let renewalRefunded = async (
  host: Renewing,
  dir: Directory,
  space: Space,
  eid: string,
  checkout: string,
) => {
  let name = await dir.domainName(eid)
  if (!name) return
  await tell(
    host,
    dir,
    space,
    { eid, order: { name } },
    `refunded|${checkout}`,
    `A payment to renew ${name} no longer matched the renewal, so it is being refunded. Open Domains to see whether it is still due.`,
    true,
  )
}

/** A checkout's payment marked as going back, unless it already paid. */
export let refuseRenewal = (
  dir: Directory,
  checkout: string,
): Promise<unknown> =>
  dir.stamp({
    entities: [{
      entity: { eid: paidReceipt(checkout) },
      domain_renewal_refused: { at: new Date().toISOString() },
      $was: { domain_renewal_paid: { order: null } },
    }],
  })

/** Give an existing monthly subscriber one last covered renewal. The receipt
 * stays with the original owner even if the domain moves. */
let grandfather = async (
  host: Renewing,
  dir: Directory,
  space: Space,
  purchase: Purchase,
  expires: string,
  on: boolean,
) => {
  if (
    purchase.order.renewalTerms || purchase.courtesy || !on ||
    !space.plan || !domainCredit(planTier(space.plan), 'year') ||
    domainCredit(planTier(space.plan), 'month') || await creditOf(host, space)
  ) return purchase
  let courtesy = { expires, space: space.eid }
  await mark(dir, purchase, 'domain_courtesy', courtesy)
  return { ...purchase, courtesy }
}

let courtesyNotice = (
  host: Renewing,
  dir: Directory,
  space: Space,
  purchase: Purchase,
  expires: string,
) =>
  tell(
    host,
    dir,
    space,
    purchase,
    'terms',
    `Your next renewal for ${purchase.order.name}, due by ${
      day(expires, 'UTC')
    }, is still covered. ` +
      'After that, it renews at the registrar’s price with no markup. ' +
      `The Plus plan covers up to ${
        perUnit(amount(domainCredit('plus', 'year')), 'year')
      } toward one domain renewal when you pay yearly.`,
  )

export let prepareRenewal = async (
  host: Renewing,
  dir: Directory,
  space: Space,
  purchase: Purchase,
  now: number,
) => {
  let current = await host.registration(purchase.order.name)
  let expires = current?.expires_at ?? purchase.registered?.expires
  if (!expires || Date.parse(expires) <= now) return
  // Kept current, so a renewal the registrar can't be asked about still knows
  // when it is due.
  if (purchase.registered && purchase.registered.expires != expires) {
    await mark(dir, purchase, 'domain_registered', { expires })
    purchase = { ...purchase, registered: { ...purchase.registered, expires } }
  }
  purchase = await grandfather(
    host,
    dir,
    space,
    purchase,
    expires,
    !!current?.auto_renew,
  )
  if (covered(purchase, expires)) {
    await courtesyNotice(host, dir, space, purchase, expires)
  }
  if (Date.parse(expires) - now > RENEWAL_WINDOW) return
  if (purchase.renewal?.expires != expires) {
    let cents = await host.renewalPrice(purchase.order.name)
    await dir.stamp({
      entities: [{
        entity: { eid: purchase.eid },
        domain_renewal: {
          expires,
          cents,
          checkout: null,
          credit: null,
        },
        $was: {
          domain_order: { space: token(purchase.order.space) },
          domain_renewal: { expires: token(purchase.renewal?.expires) },
        },
      }],
    })
    purchase = { ...purchase, renewal: { expires, cents } }
  }
  let terms = await choiceOf(host, space, await dir.domainOrders(space))
  let price = purchase.renewal!.cents
  let credit = terms.for(purchase, expires)
  let due = remaining(purchase, price, credit, expires)
  if (
    credit > 0 && due == 0 && !covered(purchase, expires) &&
    !purchase.renewal?.checkout && !purchase.renewal?.credit &&
    Date.parse(expires) - now <= 32 * DAY
  ) {
    await funded(dir, space, purchase, expires, price)
  }
  if (due > 0) {
    await tell(
      host,
      dir,
      space,
      purchase,
      expires,
      `Renewal for ${purchase.order.name} is due by ${
        day(expires, 'UTC')
      }. Open Domains to review and pay.`,
      true,
    )
  }
}

export let optedIn = (
  purchase: Purchase,
  credit: number,
  expires: string | null | undefined,
  now: number,
): boolean => {
  let price = purchase.renewal?.expires == expires
    ? purchase.renewal?.cents
    : purchase.order.renews
  if (covered(purchase, expires)) return true
  let prepared = purchase.renewal?.expires == expires
    ? purchase.renewal
    : undefined
  if (
    prepared?.checkout ||
    prepared?.credit && prepared.credit >= prepared.cents
  ) return true
  return !!expires && Date.parse(expires) - now > 32 * DAY &&
    price != null && remaining(purchase, price, credit, expires) == 0
}

let allocation = (
  space: Space,
  purchase: Purchase,
  expires: string,
): Bundle => ({
  entity: { eid: space.eid },
  domain_credit_used: { order: purchase.eid, expires },
  $was: {
    domain_credit_used: { expires: token(space.domainCreditUsed?.expires) },
    domain_choice: { order: token(space.domainChoice) },
    plan: { tier: token(space.plan?.tier), per: token(space.plan?.per) },
  },
})

let funded = (
  dir: Directory,
  space: Space,
  purchase: Purchase,
  expires: string,
  credit: number,
  checkout?: string,
): Promise<unknown> =>
  dir.stamp({
    entities: [
      ...credit > 0 ? [allocation(space, purchase, expires)] : [],
      {
        entity: { eid: purchase.eid },
        domain_renewal: {
          ...credit > 0 ? { credit } : {},
          ...checkout ? { checkout } : {},
        },
        $was: {
          domain_order: { space: token(space.eid) },
          domain_renewal: {
            expires: token(expires),
            credit: null,
            checkout: null,
          },
        },
      },
      ...checkout
        ? [{
          entity: { eid: paidReceipt(checkout) },
          domain_renewal_paid: { order: purchase.eid, expires },
          $was: {
            domain_renewal_paid: { order: null },
            domain_renewal_refused: { at: null },
          },
        }]
        : [],
    ],
  })

export let paidReceipt = (checkout: string): string =>
  derivedEid(`domain-renewal-paid|${checkout}`)

export let boughtRenewal = funded

export let nextRenewal: Built = line`.domain_registered&.domain_order`
