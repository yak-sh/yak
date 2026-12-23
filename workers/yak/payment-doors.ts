// Bind the platform's payment doors to this Worker's lenders and stores.
import type { Heard } from '@yaks/host/payments'
import {
  applied as apply,
  paymentDoor as door,
  type PaymentHost,
} from '@yaks/platform/payment-doors'
import { billingAt } from './billing.ts'
import type { Env } from './env.ts'
import { via } from './payments.ts'
import { sellingAt } from './sell.ts'

export let PREFIX = `/${via}/`

let host = (env: Env): PaymentHost => ({
  billing: billingAt(env),
  selling: sellingAt(env),
})

export let applied = (env: Env, heard: Heard): Promise<string> =>
  apply(host(env), heard)

export let paymentDoor = (req: Request, env: Env): Promise<Response | null> =>
  door(req, host(env))
