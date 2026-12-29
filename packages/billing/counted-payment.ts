// The funnel's payment is separate from the tier a space holds. A space’s
// payment counts for the known payer, not for every owner who shares its plan.
import type { Changed, PlanPayment } from '@yaks/host/payments'
import { caught } from '@yaks/workerd/defects'
import type { Billing, BillingDirectory } from './billing-host.ts'

export let livePlanPayment = (
  heard: Pick<Changed, 'live' | 'payment'>,
  payment: PlanPayment,
): boolean =>
  heard.live && heard.payment?.kind == 'paid' && payment.cents > 0 &&
  (payment.tier == 'plus' || payment.tier == 'pro')

export let countedPayment = async (
  host: Pick<Billing, 'step'>,
  directory: Pick<BillingDirectory, 'stepper'>,
  owners: string[],
  at: string,
  payer?: string,
): Promise<void> => {
  // The subscription's checkout identifies its buyer; an unattributed bill
  // can only name a person when there is exactly one owner.
  let person = payer && owners.includes(payer)
    ? payer
    : owners.length == 1
    ? owners[0]
    : undefined
  if (!person) return
  try {
    let { who, test } = await directory.stepper(person)
    host.step('plan_payment', undefined, { person, who, test, at })
  } catch (e) {
    caught(e, { request: 'count a plan payment' })
  }
}
