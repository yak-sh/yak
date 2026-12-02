import {
  defaultAmount,
  fromURL,
  giftSelection,
  giftURL,
} from './gift-selection.js'

const form = document.querySelector('#gift-form')
const custom = document.querySelector('#gift-custom')
const value = document.querySelector('#gift-value')
const error = document.querySelector('#gift-error')
const next = form.querySelector('button[type="submit"]')

function clearError() {
  error.hidden = true
  value.removeAttribute('aria-invalid')
}
function syncAmount(moveFocus = false) {
  const isOther = form.elements.amount.value === 'other'
  custom.hidden = !isOther
  value.disabled = !isOther
  clearError()
  if (isOther && moveFocus) value.focus()
}

const previous = fromURL()
if (previous) {
  form.elements.frequency.value = previous.frequency
  form.elements.amount.value = previous.choice
  if (previous.choice === 'other') value.value = previous.amount
}
form.addEventListener('change', (event) => {
  if (event.target.name === 'amount') syncAmount()
})
// Leave keyboard focus on the radio group so arrow keys can cycle through it.
form.querySelector('input[value="other"]').addEventListener(
  'click',
  (event) => {
    if (event.detail > 0) syncAmount(true)
  },
)
value.addEventListener('input', clearError)
const savings = document.querySelector('[data-gift-savings]')
const api = new URL('api/pay/give', document.baseURI)
let estimate
async function showSavings() {
  const choice = form.elements.amount.value
  const monthly = form.elements.frequency.value === 'monthly'
  const gift = giftSelection(
    choice === 'other' ? value.value.trim() : choice,
    'once',
    choice,
  )
  const cents = !monthly && gift ? Math.round(Number(gift.amount) * 100) : 0
  estimate ??= import(new URL('api/embedded-payment.js', document.baseURI).href)
    .then(({ giftSavingsAt }) => giftSavingsAt(api, savings))
    .catch(() => undefined)
  const show = await estimate
  await show?.(cents)
}
form.addEventListener('input', showSavings)
globalThis.addEventListener('pageshow', showSavings)

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const choice = form.elements.amount.value || defaultAmount
  const amount = choice === 'other' ? value.value.trim() : choice
  const selection = giftSelection(amount, form.elements.frequency.value, choice)
  if (!selection) {
    error.hidden = false
    value.setAttribute('aria-invalid', 'true')
    value.focus()
    return
  }
  location.assign(giftURL('./checkout', selection))
})
globalThis.addEventListener('pageshow', () => syncAmount())
syncAmount()
next.disabled = false

if (!/\/~[^/]+\//.test(new URL(document.baseURI).pathname)) {
  fetch(new URL('api/pay/give?status=1', document.baseURI))
    .then((response) => response.json())
    .then((fund) => {
      if (fund.embedded && !fund.test) {
        document.querySelector('.preview').hidden = true
        document.querySelector('.demo-note').hidden = true
      }
    })
    .catch(() => {})
}
