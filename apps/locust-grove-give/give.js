let at = (selector) => document.querySelector(selector)
let api = new URL('api/pay/give', document.baseURI)
let here = new URL(location.href)
let amount = at('#gift-amount')
let form = at('#gift-payment')
let again = at('#new-gift')
let detail = () =>
  import(new URL('api/embedded-payment.js', document.baseURI).href)
let words = (key) => at(`[data-copy="online.${key}"]`).textContent
let say = (status) => {
  for (let note of document.querySelectorAll('[data-gift-note]')) {
    note.hidden = note.dataset.giftNote != status
  }
}

let start = async () => {
  let payment = here.searchParams.get('payment')
  if (payment) {
    say('')
    let { giftPaymentStatus } = await detail()
    let state = await giftPaymentStatus(
      api,
      here.searchParams.get('fund'),
      payment,
    )
    say(state)
    again.hidden = state == 'processing'
    return
  }
  let response = await fetch(new URL('?status=1', api))
  if (!response.ok) throw new Error('Gift fund unavailable')
  let status = await response.json()
  if (!status.embedded || status.test) return
  at('#give-methods').hidden = false
  say('')
  amount.hidden = false
  let cents = () => Math.round(amount.elements.amount.valueAsNumber * 100)
  let estimate = detail().then(({ giftSavingsAt }) =>
    giftSavingsAt(api, at('[data-gift-savings]'))
  ).catch(() => undefined)
  amount.addEventListener('input', async () => {
    let value = cents()
    let show = await estimate
    await show?.(value)
  })
  amount.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (amount.hidden) return
    amount.hidden = true
    say('')
    try {
      let { openGiftPayment } = await detail()
      await openGiftPayment(
        api,
        {
          fund: status.fund,
          cents: cents(),
          bankDebit: true,
        },
        form,
        {
          copy: {
            failed: words('unavailable'),
            processing: words('submitting'),
          },
          appearance: {
            theme: 'stripe',
            variables: { colorPrimary: '#2d5a3d', colorBackground: '#fffdf7' },
          },
        },
      )
    } catch {
      say('unavailable')
      amount.hidden = false
    }
  })
}

start().catch(() => say('unavailable'))
