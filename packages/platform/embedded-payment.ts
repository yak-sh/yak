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
export let giftSavingsAt = (api: URL, line: HTMLElement) => {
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
    } catch {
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
  } = {},
): Promise<void> => {
  let cards = form.querySelector<HTMLElement>('[data-payment-element]')!
  let wallets = form.querySelector<HTMLElement>('[data-wallets]')!
  let status = form.querySelector<HTMLElement>('[data-payment-status]')!
  let submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  let failed = options.copy?.failed ||
    'Payment is unavailable. Please try again.'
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
    let pay = async (wallet?: unknown) => {
      if (entered) return
      entered = true
      submit.disabled = true
      status.textContent = options.copy?.processing || 'Processing payment…'
      try {
        let donor = name.value.trim()
        if (!wallet) {
          let result = await actions.updateIndividualName(donor)
          if (result.type == 'error') throw new Error(result.error.message)
        }
        let result = await actions.confirm({
          redirect: 'if_required',
          ...(wallet
            ? { expressCheckoutConfirmEvent: wallet }
            : saved.email
            ? {}
            : { email: email.value.trim() }),
          ...(!wallet && method == 'us_bank_account'
            ? { billingAddress: { name: donor, address: { country: 'US' } } }
            : {}),
        })
        if (result.type == 'error') throw new Error(result.error.message)
        complete()
        return
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : failed
      }
      entered = false
      submit.disabled = !active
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
      if (!entered) status.textContent = ''
    })
    payment.on('loaderror', ({ error }) => {
      status.textContent = error.message || failed
    })
    payment.mount(cards)
    let express = checkout.createExpressCheckoutElement()
    express.on('ready', ({ availablePaymentMethods }) => {
      wallets.hidden = !Object.values(availablePaymentMethods ?? {}).some(
        Boolean,
      )
    })
    express.on('confirm', (event) => void pay(event))
    express.mount(wallets)
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : failed
  }
}
