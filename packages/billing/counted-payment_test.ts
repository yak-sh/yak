import { equal, test } from '@yaks/testing'
import type { PlanPayment } from '@yaks/host/payments'
import { countPayment, received } from './counted-payment.ts'

let payment: PlanPayment = {
  invoice: 'in',
  cents: 12000,
  currency: 'usd',
  tier: 'plus',
}
let read = () => Promise.resolve(payment)

test('only real money received for a plan is a payment', () => {
  let paid = { live: true, payment: { kind: 'paid', read } } as const
  equal(received(paid, payment), true)
  equal(received(paid, { ...payment, cents: 0 }), false)
  equal(received(paid, { ...payment, tier: undefined }), false)
  equal(received({ ...paid, live: false }, payment), false)
  equal(received({ live: true }, payment), false)
  equal(
    received({ live: true, payment: { kind: 'refunded', read } }, payment),
    false,
  )
})

test("a payment is a test's only when every owner is, and names nobody", async () => {
  let steps: unknown[] = []
  let host = {
    directory: () => ({ bots: () => Promise.resolve(new Set(['bot'])) }),
    step: (...said: unknown[]) => void steps.push(said),
  }
  for (let owners of [['bot'], ['bot', 'ada'], []]) {
    await countPayment(host, owners)
  }
  equal(
    steps,
    [true, false, false].map((test) => ['paid', undefined, { test }]),
  )
})
