import { InputError } from './fields.js'
import { el, field } from './fields.js'

export let copy = (key) =>
  document.querySelector(`#fundraiser-copy [data-word="${key}"]`)?.textContent
    .trim() ?? ''

export let input = (key, value, props = {}) =>
  field(copy(key), key, value, {
    ...(props.placeholder ? { placeholder: copy(props.placeholder) } : {}),
    ...Object.fromEntries(
      Object.entries(props).filter(([name]) => name !== 'placeholder'),
    ),
  })

export let check = (key, checked, value = 'yes', name = key) =>
  el(
    'label',
    { cls: 'Fundraisers_Check' },
    el('input', { type: 'checkbox', name, checked, value }),
    copy(key),
  )

let parts = (date, timeZone) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map(({ type, value }) => [type, value]),
  )

export let local = (at, zone) => {
  if (!at) return ''
  let t = parts(new Date(at), zone)
  return `${t.year}-${t.month}-${t.day}T${t.hour}:${t.minute}`
}

export let instant = (written, zone) => {
  let guess = Date.parse(written + 'Z')
  if (!Number.isFinite(guess)) throw new InputError(copy('invalidDate'))
  let offsets = new Set([-86400000, 0, 86400000].map((delta) => {
    let probe = guess + delta
    return Date.parse(local(probe, zone) + 'Z') - probe
  }))
  let matches = [...offsets].map((offset) => guess - offset)
    .filter((at) => local(at, zone) === written)
  if (matches.length !== 1) throw new InputError(copy('invalidDate'))
  return new Date(matches[0]).toISOString()
}

export let cents = (value) => Math.round(100 * Number(value))
export let unit = (value) => value == null ? '' : (value / 100).toFixed(2)
export let moneyField = (word, amount, required = true) =>
  input(word, unit(amount), {
    type: 'number',
    min: 0,
    max: 10000,
    step: '.01',
    required,
  })

export let limits = (offer, nameDefault = 1) => [
  input('ticketName', offer?.name, {
    required: true,
    maxLength: 160,
    placeholder: 'ticketNameHint',
  }),
  moneyField('price', offer?.price_cents),
  moneyField('gift', offer?.gift_cents),
  input('capacity', offer?.capacity, {
    type: 'number',
    min: 1,
    max: 100000,
    step: 1,
  }),
  input('names', offer?.names ?? nameDefault, {
    type: 'number',
    min: 1,
    max: 30,
    step: 1,
    required: true,
  }),
  check('test', !!offer?.test),
]

export let priceFields = (data) => {
  let price_cents = cents(data.price)
  let gift_cents = cents(data.gift)
  if (gift_cents > price_cents) throw new InputError(copy('giftTooHigh'))
  return {
    price_cents,
    gift_cents,
    test: data.test === 'yes',
    capacity: data.capacity ? Number(data.capacity) : null,
  }
}

export let heading = (key) => el('h3', { text: copy(key) })
export let statusLine = (text) => el('p', { cls: 'Status', text })
