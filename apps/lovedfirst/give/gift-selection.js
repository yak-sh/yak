const defaultAmount = '50'
const presets = new Set(['25', '50', '100'])
const dollar = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})
const validAmount = /^(?:\d{1,12}(?:\.\d{1,2})?|\.\d{1,2})$/

export function giftSelection(amount, frequency, choice) {
  if (
    typeof amount !== 'string' || amount.length > 12 ||
    !validAmount.test(amount) || Number(amount) <= 0 ||
    !['once', 'monthly'].includes(frequency)
  ) return null
  const key = choice !== 'other' && presets.has(amount) ? amount : 'other'
  return {
    amount,
    frequency,
    choice: key,
    formatted: dollar.format(Number(amount)),
  }
}

export function fromURL(url = new URL(location.href)) {
  return giftSelection(
    url.searchParams.get('gift'),
    url.searchParams.get('frequency'),
    url.searchParams.get('choice'),
  )
}

export function giftURL(path, selection) {
  const url = new URL(path, document.baseURI)
  const lang = new URL(location.href).searchParams.get('lang')
  if (lang) url.searchParams.set('lang', lang)
  url.searchParams.set('gift', selection.amount)
  url.searchParams.set('frequency', selection.frequency)
  if (selection.choice === 'other') url.searchParams.set('choice', 'other')
  return url.href
}

export { defaultAmount }
