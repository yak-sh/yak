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

test('the in-page form displays Stripe’s total and uses the checkout email', async () => {
  for (let saved of ['buyer@example.com', null]) {
    let { document, Event } = parseHTML(`
      <form>
        <input name="name" value="Ticket Buyer">
        <input name="email" value="entered@example.com">
        <div data-payment-element></div><div data-wallets></div>
        <p data-payment-status></p><button type="submit" disabled>Pay</button>
      </form>
    `)
    let form = document.querySelector('form') as unknown as HTMLFormElement
    let completed = Promise.withResolvers<void>()
    let checkout = (amount: string) => ({
      email: saved,
      total: { total: { amount } },
    })
    let changed = (_session: ReturnType<typeof checkout>) => {}
    let confirmed: unknown
    let elementOptions: unknown
    let method = saved ? 'card' : 'us_bank_account'
    let succeed = () => Promise.resolve({ type: 'success' as const })
    await mountPayment(
      form,
      {
        clientSecret: 'test',
        publishableKey: 'test',
      },
      completed.resolve,
      {
        appearance: { theme: 'stripe' },
        load: () =>
          Promise.resolve(() => ({
            initCheckoutElementsSdk: () => ({
              on: (_event, update) => changed = update,
              loadActions: () =>
                Promise.resolve({
                  type: 'success',
                  actions: {
                    getSession: () => checkout('$5.00'),
                    updateIndividualName: succeed,
                    confirm: (input) => {
                      confirmed = input
                      return succeed()
                    },
                  },
                }),
              createPaymentElement: (options) => {
                elementOptions = options
                return {
                  on: (event, notify) => {
                    if (event == 'ready') notify(undefined as never)
                    if (event == 'change') {
                      notify({ value: { type: method } } as never)
                    }
                  },
                  mount: () => {},
                }
              },
              createExpressCheckoutElement: () => ({
                on: () => {},
                mount: () => {},
              }),
            }),
          })),
      },
    )
    let email = form.querySelector<HTMLInputElement>('[name=email]')!
    equal(email.value, saved ?? 'entered@example.com')
    equal(!!email.readOnly, !!saved)
    equal(form.querySelector('output')?.textContent, '$5.00')
    changed(checkout('$6.00'))
    equal(form.querySelector('output')?.textContent, '$6.00')
    equal(form.querySelector('button')?.disabled, false)
    equal(elementOptions, {
      fields: {
        billingDetails: { name: 'never', email: 'never' },
        us_bank_account: {
          billingDetails: {
            name: 'never',
            email: 'never',
            address: { country: 'never' },
          },
        },
      },
    })
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await completed.promise
    equal(confirmed, {
      redirect: 'if_required',
      ...(saved ? {} : { email: 'entered@example.com' }),
      ...(method == 'us_bank_account'
        ? {
          billingAddress: { name: 'Ticket Buyer', address: { country: 'US' } },
        }
        : {}),
    })
  }
})
