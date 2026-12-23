// Bind the platform's payment doors to this Worker's lenders and consumers.
import type { Heard } from '@yaks/host/payments'
import {
  applied as apply,
  paymentDoor as door,
  type PaymentHost,
} from '@yaks/platform/payment-doors'
import {
  apply as subscribed,
  domainBought,
  namedPayer,
  renewalBought,
} from './billing.ts'
import { apply as shopped, sandboxGift } from './sell.ts'
import { payments, sandboxPayments, via } from './payments.ts'
import { defect } from '@yaks/workerd/defects'
import type { Env } from './env.ts'

export let PREFIX = `/${via}/`

let host = (env: Env): PaymentHost => ({
  via,
  primary: () => payments(env),
  sandbox: () => sandboxPayments(env),
  namedPayer: (heard) => namedPayer(env, heard),
  subscribed: (heard) => subscribed(env, heard),
  renewalBought: (heard) => renewalBought(env, heard),
  domainBought: (heard) => domainBought(env, heard),
  shopped: (heard) => shopped(env, heard),
  sandboxGift: (heard) => sandboxGift(env, heard),
  defect,
})

export let applied = (env: Env, heard: Heard): Promise<string> =>
  apply(host(env), heard)

export let paymentDoor = (req: Request, env: Env): Promise<Response | null> =>
  door(req, host(env))
