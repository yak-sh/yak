import {
  actionError,
  button,
  clearActionError,
  el,
  pageError,
} from './fields.js'
import { copy, statusLine } from './fundraiser-fields.js'

let pageSize = 100
let list = (store, id, after) =>
  store.readOnce(
    '.fundraiser_purchase.page=' + id + '&.fundraiser_confirmed' +
      '&.fundraiser_purchase&.fundraiser_confirmed&.limit=' + pageSize +
      (after ? '&.after=' + after : ''),
  )

let columns = [
  'item',
  'attendees',
  'inscription',
  'sharedName',
  'date',
  'total',
  'giftAmount',
  'mode',
]

let cell = (value) => {
  let text = String(value ?? '')
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
export let csv = (rows) =>
  rows.map((row) => row.map(cell).join(',')).join('\r\n')

let saleOf = ({ fundraiser_purchase: order, fundraiser_confirmed: paid }) => [
  order.item,
  order.names?.join('\n'),
  order.inscription,
  order.public_name,
  paid.at,
  (order.price_cents / 100).toFixed(2),
  (order.gift_cents / 100).toFixed(2),
  copy(order.test ? 'testMode' : 'liveMode'),
]

let downloaded = (rows) => {
  let data = csv([columns.map(copy), ...rows.map(saleOf)])
  let address = URL.createObjectURL(
    new Blob(['\uFEFF', data], { type: 'text/csv;charset=utf-8' }),
  )
  let link = el('a', { href: address, download: 'loved-first-fundraiser.csv' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), 30000)
}

export let showSales = (store, row) => {
  let dialog = document.querySelector('#fundraiser-sales')
  document.querySelector('#sales-title').textContent = row.fundraiser_page.title
  let body = document.querySelector('#sales-body')
  let title = el('h3', {
    text: copy(row.lovedfirst_event ? 'attendees' : 'inscriptions'),
  })
  let sales = el('ul', { cls: 'Fundraisers_SaleList' })
  let status = statusLine(copy('loading'))
  status.setAttribute('role', 'status')
  let next
  let add = (rows) =>
    sales.append(
      ...rows.map(({ fundraiser_purchase: order }) =>
        el('li', {
          text: [
            order.item,
            ...(order.names ?? []),
            order.inscription,
            order.public_name,
            ...(order.test ? [copy('testMode')] : []),
          ].filter(Boolean).join(' · '),
        })
      ),
    )
  let load = async () => {
    let page = await list(store, row.entity.eid, next)
    add(page)
    next = page.length === pageSize ? page.at(-1).entity.eid : null
    more.hidden = !next
    exportButton.disabled = !sales.children.length
    status.textContent = sales.children.length ? '' : copy('noSales')
  }
  let run = (work) => async (event) => {
    let action = event?.currentTarget
    if (action) {
      clearActionError(action)
      action.disabled = true
    }
    try {
      await work()
    } catch (error) {
      if (action) actionError(action, error, copy('loadFailed'))
      else pageError(status, error, copy('loadFailed'))
    } finally {
      if (action) action.disabled = false
    }
  }
  let more = button(copy('more'), run(load))
  more.hidden = true
  let exportButton = button(
    copy('export'),
    run(async () => {
      let rows = []
      let after
      do {
        let page = await list(store, row.entity.eid, after)
        rows.push(...page)
        after = page.length === pageSize ? page.at(-1).entity.eid : null
      } while (after)
      downloaded(rows)
    }),
  )
  exportButton.disabled = true
  body.replaceChildren(
    title,
    status,
    sales,
    el('div', { cls: 'Fundraisers_Actions' }, more, exportButton),
  )
  dialog.showModal()
  run(load)()
}
