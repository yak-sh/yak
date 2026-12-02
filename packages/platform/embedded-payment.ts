import type { PaymentSession } from '@yaks/host/payments'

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

/** Mount Stripe's secured card fields and eligible wallets inside a payment form. */
export let mountPayment = async (
  form: HTMLFormElement,
  session: PaymentSession,
  complete: () => void,
  options: {
    appearance?: Appearance
    load?: () => Promise<Stripe>
    copy?: { failed?: string; processing?: string }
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
    let pay = async (wallet?: unknown) => {
      if (entered) return
      entered = true
      submit.disabled = true
      status.textContent = options.copy?.processing || 'Processing payment…'
      try {
        if (!wallet) {
          let result = await actions.updateIndividualName(name.value.trim())
          if (result.type == 'error') throw new Error(result.error.message)
        }
        let result = await actions.confirm({
          redirect: 'if_required',
          ...(wallet
            ? { expressCheckoutConfirmEvent: wallet }
            : saved.email
            ? {}
            : { email: email.value.trim() }),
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
    let payment = checkout.createPaymentElement({
      fields: { billingDetails: { name: 'never', email: 'never' } },
    })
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
