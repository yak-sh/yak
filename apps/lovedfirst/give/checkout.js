import { fromURL, giftURL } from './gift-selection.js'

let at = (selector) => document.querySelector(selector)
let here = new URL(location.href)
let selection = fromURL(here)
let api = new URL('api/pay/give', document.baseURI)
let preview = /\/~[^/]+\//.test(api.pathname)
let form = at('#live-payment')
let words = (key) => at(`[data-copy="${key}"]`).textContent
let say = (status) => {
  for (let note of document.querySelectorAll('[data-gift-note]')) {
    note.hidden = note.dataset.giftNote != status
  }
}
let example = at('#payment-example')
let demo = at('.demo')
let detail = () =>
  import(new URL('api/embedded-payment.js', document.baseURI).href)

let payment = async (monthly) => {
  let status = await fetch(new URL('?status=1', api)).then((res) => res.json())
  if (!status.embedded) return
  let { openGiftPayment } = await detail()
  example.hidden = true
  demo.hidden = !status.test
  if (status.test) {
    demo.querySelector('strong').textContent = words('checkout.testTitle')
    demo.querySelector('strong + span').textContent = words('checkout.testBody')
  }
  at('#bank-info').hidden = monthly
  at('#gift-fund').textContent = status.title
  at('#gift-fund').hidden = false
  await openGiftPayment(
    api,
    {
      fund: status.fund,
      test: status.test,
      cents: Math.round(Number(selection.amount) * 100),
      monthly,
      bankDebit: !monthly,
    },
    form,
    {
      copy: {
        failed: words('checkout.unavailable'),
        processing: words('checkout.submitting'),
      },
      appearance: {
        variables: {
          colorPrimary: '#153d2a',
          colorText: '#1c201b',
          colorBackground: '#fdfdfa',
          borderRadius: '7px',
          fontFamily: 'system-ui, sans-serif',
        },
      },
    },
  )
}

let check = async () => {
  demo.hidden = true
  let { giftPaymentStatus } = await detail()
  say(
    await giftPaymentStatus(
      api,
      here.searchParams.get('fund'),
      here.searchParams.get('payment'),
    ),
  )
}

if (selection) {
  let monthly = selection.frequency == 'monthly'
  at('#checkout-amount').textContent = `${selection.formatted} USD`
  at('#checkout-frequency').textContent = words(
    monthly ? 'giving.monthly' : 'giving.once',
  )
  at('#example-pay').textContent = words('checkout.donate')
  at('#edit-gift').href = giftURL('./#give', selection)
  at('#no-selection').hidden = true
  at('#gift-total').hidden = false
  if (!monthly && !preview) {
    detail().then(({ giftSavingsAt }) =>
      giftSavingsAt(api, at('[data-gift-savings]'))(
        Math.round(Number(selection.amount) * 100),
      )
    ).catch(() => {})
  }
  if (here.searchParams.has('payment')) check().catch(() => say('unavailable'))
  else if (here.searchParams.has('returned')) {
    demo.hidden = true
    say('returned')
  } else {
    example.hidden = false
    if (!preview) payment(monthly).catch(() => say('unavailable'))
  }
}
