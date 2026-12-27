// A space's payments (@yaks/selling/payment-reads), over this Worker's
// payment provider, directory and sign-in.
import * as reads from '@yaks/selling/payment-reads'
import { reachableSpaces } from '@yaks/friends/friend-reads'
import { shelf } from '@yaks/serving/app-serving'
import { billingAt } from './billing.ts'
import type { Env } from './env.ts'
import { sellingAt } from './sell.ts'
export { ownedSpace } from '@yaks/billing/plan-reads'

let paymentsAt = (env: Env): reads.PaymentHost => ({
  ...sellingAt(env),
  billing: () => billingAt(env),
  reachable: reachableSpaces,
  apps: async (dir, space, person) =>
    shelf(await dir.live(space), { person, role: 'owner' }).all.length,
})

let at = <A extends unknown[], R>(
  run: (host: reads.PaymentHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R => run(paymentsAt(env), ...args)

export let paymentRead = at(reads.paymentRead)
export let paymentRows = at(reads.paymentRows)
export let paymentDrawn = at(reads.paymentDrawn)
export let paymentApply = (
  act: Parameters<typeof reads.paymentApply>[0],
  env: Env,
  ...rest: Parameters<typeof reads.paymentApply> extends
    [unknown, unknown, ...infer R] ? R : never
) => reads.paymentApply(act, paymentsAt(env), ...rest)
