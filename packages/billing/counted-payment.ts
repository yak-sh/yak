// The funnel's `paid` step: money received for a plan, not a change of tier.
// The provider may deliver one paid invoice many times, so the first delivery
// leaves a mark found by the invoice alone, and a later one finds it and
// counts nothing. Neither the mark nor the step says who paid.
import type { Changed, PlanPayment } from '@yaks/host/payments'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { caught } from '@yaks/workerd/defects'
import type { Billing, BillingDirectory } from './billing-host.ts'

/** Whether an event says real money was received for a plan: never a trial or
 * a comp (nothing charged), a refund, or a payment in the sandbox. */
export let received = (
  heard: Pick<Changed, 'live' | 'payment'>,
  payment: PlanPayment,
): boolean =>
  heard.live && heard.payment?.kind == 'paid' && payment.cents > 0 &&
  (payment.tier == 'plus' || payment.tier == 'pro')

type Counting = Pick<Billing, 'step'> & {
  directory: () => Pick<BillingDirectory, 'bots'>
}

// Whether every owner of the space that paid is a test account.
let tested = async (host: Counting, owners: string[]) => {
  let bots = await host.directory().bots(owners)
  return owners.length > 0 && owners.every((o) => bots.has(o))
}

/** Count a payment recorded by hand, for a space `owners` hold, apart when
 * they are all tests. The payment is already kept, so a failure here is
 * reported and never asks for it to be recorded again. */
export let countPayment = async (
  host: Counting,
  owners: string[],
): Promise<void> => {
  try {
    host.step('paid', undefined, { test: await tested(host, owners) })
  } catch (e) {
    caught(e, { request: 'count a plan payment' })
  }
}

/** Count a payment the provider told of, once for each of its invoices. */
export let countInvoice = async (
  host: Counting & Pick<Billing, 'stamp'>,
  owners: string[],
  invoice: string,
  at: string,
): Promise<void> => {
  // Read before the mark is left: a delivery that fails here is sent again.
  let test = await tested(host, owners)
  let eid = derivedEid(`payment-counted|${invoice}`)
  try {
    await host.stamp({
      entities: [{
        entity: { eid },
        $was: { payment_counted: { at: null } },
        payment_counted: { at },
      }],
    })
  } catch (e) {
    if (e instanceof Stale && e.eid == eid) return
    throw e
  }
  host.step('paid', undefined, { test })
}
