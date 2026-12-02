import { pay } from './api/client.js'

let locale = document.documentElement.lang || undefined
let money = new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'USD',
})
let usd = (cents) => money.format(cents / 100)
let word = (key) =>
  document.querySelector(`#event-copy [data-word="${key}"]`)?.textContent
    .trim() ?? ''

for (let time of document.querySelectorAll('time[data-zone]')) {
  let format = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: time.dataset.zone,
  })
  let start = new Date(time.dateTime)
  let zone = new Intl.DateTimeFormat(locale, {
    timeZone: time.dataset.zone,
    timeZoneName: 'short',
  })
    .formatToParts(start).find((part) => part.type === 'timeZoneName')?.value
  time.textContent = (time.dataset.ends
    ? format.formatRange(start, new Date(time.dataset.ends))
    : format.format(start)) + (zone ? ' ' + zone : '')
}
for (let amount of document.querySelectorAll('[data-usd]')) {
  amount.textContent = usd(Number(amount.dataset.usd))
}

let launch = (panel) => {
  let offer = panel.dataset.offer
  let saved = 'loved-first-checkout:' + offer
  let selection = panel.querySelector('#event-selection')
  let form = panel.querySelector('#event-card')
  let receipt = panel.querySelector('#event-receipt')
  let status = panel.querySelector('#event-status')
  let submit = selection?.querySelector('button')
  let limit = Number(panel.dataset.limit)
  let key = sessionStorage.getItem(saved)
  let inscription = selection?.elements.inscription
  panel.querySelector('#event-again')?.addEventListener(
    'click',
    () => sessionStorage.removeItem(saved),
  )

  let updateCount = () => {
    let count = [...inscription.value.trim().replace(/\s+/g, ' ')].length
    panel.querySelector('#inscription-count').value = count
    inscription.setCustomValidity(count > limit ? word('limit') : '')
  }
  if (inscription) inscription.addEventListener('input', updateCount)

  let fail = (error) => {
    if (form && !form.hidden) {
      form.querySelector('[data-payment-status]').textContent = word('failed')
    } else {status.textContent = error?.status === 404
        ? word('unavailable')
        : word('failed')}
  }

  let answer = (done) => {
    if (selection) selection.hidden = true
    if (form) form.hidden = true
    receipt.hidden = false
    status.textContent = ''
    receipt.querySelector('#receipt-event').textContent = done.title + ' · ' +
      done.item
    receipt.querySelector('#receipt-fund').textContent = word('fund') + ' ' +
      done.designation
    if (done.total) {
      receipt.querySelector('#receipt-totals').textContent = [
        word('total') + ' ' + usd(done.total),
        word('giftPortion') + ' ' + usd(done.gift),
        word('value') + ' ' + usd(done.total - done.gift),
      ].join(' · ')
    }
  }

  let state = async (body) => {
    let done = await pay('fundraiser', { offer, key, ...body })
    if (done.expired) {
      sessionStorage.removeItem(saved)
      key = null
      if (form) form.hidden = true
      if (selection) selection.hidden = false
      status.textContent = word('expired')
    } else if (done.confirmed) {
      answer(done)
    }
    return done
  }

  let refresh = async () => {
    status.textContent = word('checking')
    let done = await state({ status: true })
    if (!done.confirmed && !done.expired) status.textContent = word('pending')
    return done
  }

  let mount = async (done) => {
    if (!done.checkout) return
    selection.hidden = true
    form.hidden = false
    status.textContent = ''
    let { mountPayment } = await import(
      new URL('api/embedded-payment.js', document.baseURI).href
    )
    await mountPayment(form, done.checkout, () => {
      form.hidden = true
      refresh().catch(fail)
    }, {
      appearance: {
        variables: {
          colorPrimary: '#153d2a',
          colorText: '#1c201b',
          colorBackground: '#fdfdfa',
          borderRadius: '7px',
          fontFamily: 'system-ui, sans-serif',
        },
      },
      copy: { failed: word('failed'), processing: word('checking') },
    })
  }

  if (!selection) {
    if (key) refresh().catch(fail)
    return
  }

  selection.addEventListener('submit', async (event) => {
    event.preventDefault()
    submit.disabled = true
    status.textContent = word('loading')
    key ??= crypto.randomUUID()
    sessionStorage.setItem(saved, key)
    let fields = new FormData(selection)
    let success = new URL(location.href)
    success.search = '?returned=1'
    try {
      await mount(
        await state({
          names: fields.getAll('attendee'),
          inscription: fields.get('inscription'),
          public_name: fields.get('public_name'),
          success: success.pathname + success.search,
        }),
      )
    } catch (error) {
      fail(error)
    } finally {
      submit.disabled = false
    }
  })

  if (key) {
    let returned = new URL(location.href).searchParams.has('returned')
    submit.disabled = true
    ;(returned ? refresh() : state({ status: true }).then((held) => {
      if (!returned && !held.confirmed && !held.expired) {
        return state({}).then(mount)
      }
    })).catch((error) => {
      if (error?.status !== 404) fail(error)
    }).finally(() => {
      submit.disabled = false
    })
  }
}

let panel = document.querySelector('#event-payment')
if (panel) launch(panel)
