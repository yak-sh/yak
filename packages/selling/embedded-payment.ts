import { caught } from '@yaks/client/caught'
import { part } from '@yaks/effects/progress'
import type { PaymentSession } from '@yaks/host/payments'
import { BANK_FIRST, bankSavings, type GiftRates } from './gift-savings.ts'

type Appearance = {
  theme?: 'stripe' | 'night'
  variables?: Record<string, string>
}

type Outcome = { type: 'success' } | {
  type: 'error'
  error: { message: string }
}

type Checkout = {
  email: string | null
  total: { total: { amount: string } }
}

type Actions = {
  getSession: () => Checkout
  updateIndividualName: (name: string) => Promise<Outcome>
  confirm: (options: {
    redirect: 'if_required'
    email?: string
    billingAddress?: { name: string; address: { country: 'US' } }
    expressCheckoutConfirmEvent?: unknown
  }) => Promise<Outcome>
}
type Element<Event extends Record<string, unknown>> = {
  mount: (at: HTMLElement) => void
  on: <Name extends keyof Event>(
    name: Name,
    fn: (event: Event[Name]) => void,
  ) => void
}
type Stripe = (
  publishableKey: string,
  scope?: { stripeAccount: string },
) => {
  initCheckoutElementsSdk: (options: {
    clientSecret: string
    elementsOptions?: { appearance?: Appearance }
  }) => {
    on: (name: 'change', update: (session: Checkout) => void) => void
    loadActions: () => Promise<
      | { type: 'success'; actions: Actions }
      | { type: 'error'; error: { message: string } }
    >
    createPaymentElement: (options: object) => Element<{
      ready: unknown
      change: { value: { type?: string } }
      loaderror: { error: { message?: string } }
    }>
    createExpressCheckoutElement: () => Element<{
      ready: { availablePaymentMethods?: Record<string, boolean> }
      confirm: unknown
    }>
  }
}

let stripeWindow = () =>
  (globalThis as typeof globalThis & { Stripe?: Stripe }).Stripe
let loading: Promise<Stripe> | undefined

let stripeScript = () =>
  loading ??= new Promise<Stripe>((resolve, reject) => {
    let existing = stripeWindow()
    if (existing) return resolve(existing)
    let script = document.createElement('script')
    script.src = 'https://js.stripe.com/endive/stripe.js'
    script.onload = () => {
      let init = stripeWindow()
      if (init) resolve(init)
      else reject(new Error('Stripe did not load.'))
    }
    script.onerror = () => reject(new Error('Stripe did not load.'))
    document.head.append(script)
  }).catch((error) => {
    loading = undefined
    throw error
  })

/** Read a gift checkout's outcome, exposing only its payment status. */
export let giftPaymentStatus = async (
  api: URL,
  fund: string,
  checkout: string,
): Promise<'processing' | 'succeeded' | 'failed' | 'open'> => {
  let url = new URL(api)
  url.searchParams.set('fund', fund)
  url.searchParams.set('payment', checkout)
  let response = await fetch(url)
  if (!response.ok) throw new Error('Gift payment status is unavailable.')
  return (await response.json()).status
}

/** Update the fee comparison beside a gift amount as the donor changes it. */
export let giftSavingsAt = (
  api: URL,
  line: HTMLElement,
): (cents: number) => Promise<void> => {
  let rates: Promise<GiftRates> | undefined
  let latest = 0
  let amount = line.querySelector<HTMLElement>('[data-copy-slot="savings"]')!
  let dollars = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  })
  return async (cents: number) => {
    latest = cents
    line.hidden = true
    if (!Number.isInteger(cents) || cents < BANK_FIRST) return
    rates ??= fetch(new URL('?rates=1', api)).then(async (response) => {
      if (!response.ok) {
        throw new Error('Gift processing rates are unavailable.')
      }
      return await response.json()
    })
    try {
      let saved = bankSavings(cents, await rates)
      if (latest != cents || !saved) return
      amount.textContent = dollars.format(saved / 100)
      line.hidden = false
    } catch (error) {
      caught(error, 'read gift processing rates')
      rates = undefined
    }
  }
}

/** Start a gift's on-page payment and keep the status link through redirects. */
export let openGiftPayment = async (
  api: URL,
  choice: {
    fund: string
    cents: number
    monthly?: boolean
    bankDebit?: boolean
    test?: boolean
  },
  form: HTMLFormElement,
  options?: Parameters<typeof mountPayment>[3],
): Promise<void> => {
  let back = new URL(location.href)
  back.searchParams.set('fund', choice.fund)
  back.searchParams.set('payment', '{CHECKOUT_SESSION_ID}')
  let response = await fetch(api, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...choice,
      embedded: true,
      key: crypto.randomUUID(),
      success: back.pathname + back.search,
    }),
  })
  let { checkout, error } = await response.json()
  if (!response.ok || !checkout?.id) throw new Error(error?.message)
  form.hidden = false
  let bankFirst = choice.bankDebit === true && choice.cents >= BANK_FIRST
  await mountPayment(form, checkout, () => {
    back.searchParams.set('payment', checkout.id)
    location.replace(back.href)
  }, { ...options, bankFirst })
}

/** Mount Stripe's secured card fields and eligible wallets inside a payment form. */
export let mountPayment = async (
  form: HTMLFormElement,
  session: PaymentSession,
  complete: () => void,
  options: {
    appearance?: Appearance
    load?: () => Promise<Stripe>
    copy?: { failed?: string; processing?: string }
    bankFirst?: boolean
    report?: typeof caught
  } = {},
): Promise<void> => {
  let cards = form.querySelector<HTMLElement>('[data-payment-element]')!
  let wallets = form.querySelector<HTMLElement>('[data-wallets]')!
  let status = form.querySelector<HTMLElement>('[data-payment-status]')!
  let submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  let report = options.report ?? caught
  let failed = options.copy?.failed ||
    'We couldn’t load the payment fields. No payment was submitted. Reload to try again.'
  let confirm: (() => void) | undefined
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    confirm?.()
  })
  try {
    let init = await (options.load ?? stripeScript)()
    let checkout = init(
      session.publishableKey,
      session.account ? { stripeAccount: session.account } : undefined,
    ).initCheckoutElementsSdk({
      clientSecret: session.clientSecret,
      elementsOptions: {
        appearance: options.appearance ?? {
          theme: matchMedia('(prefers-color-scheme: dark)').matches
            ? 'night'
            : 'stripe',
        },
      },
    })
    let ready = await checkout.loadActions()
    if (ready.type == 'error') throw new Error(ready.error.message)
    let { actions } = ready
    let saved = actions.getSession()
    let email = form.querySelector<HTMLInputElement>('[name="email"]')!
    let name = form.querySelector<HTMLInputElement>('[name="name"]')!
    if (saved.email) {
      email.value = saved.email
      email.readOnly = true
    }
    let total = form.querySelector<HTMLElement>('[data-payment-total]') ??
      form.ownerDocument.createElement('output')
    if (!total.parentNode) submit.before(total)
    let showTotal = ({ total: price }: Checkout) => {
      total.textContent = price.total.amount
    }
    showTotal(saved)
    checkout.on('change', showTotal)
    let active = false
    let entered = false
    let method: string | undefined
    let walletNotice = ''
    let retry = (message: string) => {
      status.textContent = message
      entered = false
      submit.disabled = !active
    }
    let pay = async (wallet?: unknown) => {
      if (entered) return
      entered = true
      submit.disabled = true
      status.textContent = options.copy?.processing || 'Processing payment…'
      let donor = name.value.trim()
      if (!wallet) {
        let saved = await part(
          () => actions.updateIndividualName(donor),
          (error) => report(error, 'update checkout name'),
        )
        if (!saved.ok) {
          return retry(
            'We couldn’t save your name. No payment was submitted. Try again.',
          )
        }
        if (saved.value.type == 'error') return retry(saved.value.error.message)
      }
      // Once confirmation starts, a lost response or failed redirect
      // must never invite another charge.
      let result = await part(() =>
        actions.confirm({
          redirect: 'if_required',
          ...(wallet
            ? { expressCheckoutConfirmEvent: wallet }
            : saved.email
            ? {}
            : { email: email.value.trim() }),
          ...(!wallet && method == 'us_bank_account'
            ? { billingAddress: { name: donor, address: { country: 'US' } } }
            : {}),
        }), (error) => report(error, 'confirm payment'))
      if (!result.ok) {
        status.textContent =
          'We lost contact with the payment provider. Do not pay again. Check your receipt or contact the seller to confirm payment.'
        return
      }
      if (result.value.type == 'error') return retry(result.value.error.message)
      try {
        await complete()
      } catch (error) {
        status.textContent =
          'The provider accepted your payment, but the next page didn’t open. Do not pay again. Contact the seller if you need a receipt.'
        report(error, 'open payment receipt')
      }
    }
    let contact = { name: 'never', email: 'never' }
    let payment = checkout.createPaymentElement({
      fields: {
        billingDetails: contact,
        us_bank_account: {
          billingDetails: { ...contact, address: { country: 'never' } },
        },
      },
      ...(options.bankFirst
        ? { paymentMethodOrder: ['us_bank_account', 'card', 'link'] }
        : {}),
    })
    if (options.bankFirst) cards.after(wallets)
    payment.on('change', ({ value }) => method = value.type)
    confirm = () => {
      if (active) void pay()
    }
    payment.on('ready', () => {
      active = true
      submit.disabled = entered
      if (!entered) status.textContent = walletNotice
    })
    payment.on('loaderror', ({ error }) => {
      active = false
      submit.disabled = true
      if (!entered) status.textContent = failed
      report(error, 'load card fields')
    })
    payment.mount(cards)
    try {
      let express = checkout.createExpressCheckoutElement()
      express.on('ready', ({ availablePaymentMethods }) => {
        wallets.hidden = !Object.values(availablePaymentMethods ?? {}).some(
          Boolean,
        )
      })
      express.on('confirm', (event) => void pay(event))
      express.mount(wallets)
    } catch (error) {
      wallets.hidden = true
      walletNotice = 'Digital wallets couldn’t load. You can still pay by card.'
      if (active && !entered) status.textContent = walletNotice
      report(error, 'load digital wallets')
    }
  } catch (error) {
    status.textContent = failed
    report(error, 'load payment fields')
  }
}
