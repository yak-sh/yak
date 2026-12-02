import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { mountPayment } from './embedded-payment.ts'

test('payment details stay on the page when Stripe cannot load', async () => {
  let { document, Event } = parseHTML(`
    <form>
      <div data-payment-element></div><div data-wallets></div>
      <p data-payment-status></p><button type="submit" disabled>Pay</button>
    </form>
  `)
  let form = document.querySelector('form') as unknown as HTMLFormElement
  let unavailable = new Error('Stripe did not load.')
  let mounting = mountPayment(form, {
    clientSecret: 'test',
    publishableKey: 'test',
  }, () => {
    throw new Error('Unexpected payment')
  }, {
    load: () => Promise.reject(unavailable),
  })
  let submit = new Event('submit', { cancelable: true })
  form.dispatchEvent(submit)
  equal(submit.defaultPrevented, true)
  await mounting
  equal(
    form.querySelector('[data-payment-status]')?.textContent,
    unavailable.message,
  )
  equal(form.querySelector('button')?.disabled, true)
})
