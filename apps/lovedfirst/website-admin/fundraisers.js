import { store as graph } from './api/client.js'
import { button, el, patch } from './fields.js'
import { editCampaign, editEvent, editItem } from './fundraiser-edit.js'
import { copy, statusLine } from './fundraiser-fields.js'
import { showSales } from './fundraiser-sales.js'

let locale = document.documentElement.lang || 'en'
let currency = new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'USD',
})
let money = (cents) => currency.format(cents / 100)
let query =
  '(.fundraiser_page|.fundraiser_offer)&?fundraiser_page&?fundraiser_offer' +
  '&?fundraiser_published&?lovedfirst_event&?lovedfirst_campaign&.limit=1000'

let reports = (status) => (work) => async (event) => {
  let action = event.currentTarget
  action.disabled = true
  try {
    await work()
  } catch (e) {
    status.textContent = e?.message || copy('saveFailed')
  } finally {
    action.disabled = false
  }
}

let children = (store, items, changed, run) =>
  el(
    'ul',
    { cls: 'Fundraisers_ItemList' },
    ...items.map((row) => {
      let offer = row.fundraiser_offer
      return el(
        'li',
        { cls: 'Fundraisers_Item' },
        el('span', {
          text: [
            offer.name,
            money(offer.price_cents),
            offer.test ? copy('testMode') : '',
          ]
            .filter(Boolean).join(' · '),
        }),
        button(
          copy('editItem'),
          run(() => editItem(store, offer.page, row, changed)),
        ),
      )
    }),
  )

let card = (store, row, items, status) => {
  let id = row.entity.eid
  let event = row.lovedfirst_event
  let published = !!row.fundraiser_published
  let run = reports(status)
  let changed = () => status.textContent = copy('saved')
  let edit = () =>
    event ? editEvent(store, row, changed) : editCampaign(store, row, changed)
  let toggle = () => {
    if (!published && event && !(event.starts && event.place && event.zone)) {
      throw new Error(copy('publishEventMissing'))
    }
    if (!published && !event && !row.lovedfirst_campaign.goal_cents) {
      throw new Error(copy('publishGoalMissing'))
    }
    return store.apply(patch(
      id,
      'fundraiser_published',
      published ? null : {
        at: new Date().toISOString(),
      },
    )).then(changed)
  }
  let date = event?.starts && event.zone
    ? new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: event.zone,
    }).format(new Date(event.starts))
    : row.lovedfirst_campaign?.goal_cents
    ? money(row.lovedfirst_campaign.goal_cents)
    : ''
  return el(
    'article',
    { cls: 'Card' },
    el('p', {
      cls: 'Card_Info',
      text: [
        copy(event ? 'event' : 'campaign'),
        copy(published ? 'published' : 'hidden'),
        date,
      ].filter(Boolean).join(' · '),
    }),
    el('h2', { cls: 'Card_Title', text: row.fundraiser_page.title }),
    ...(event ? [] : [children(store, items, changed, run)]),
    el(
      'div',
      { cls: 'Card_Actions' },
      button(copy('edit'), run(edit)),
      button(copy(published ? 'hide' : 'publish'), run(toggle)),
      button(
        copy(event ? 'signups' : 'inscriptions'),
        () => showSales(store, row),
      ),
      ...(event ? [] : [
        button(
          copy('newItem'),
          run(() => editItem(store, id, null, changed)),
        ),
      ]),
    ),
  )
}

let draw = (store, rows, list, status) => {
  let pages = rows.filter((row) =>
    row.fundraiser_page && (row.lovedfirst_event || row.lovedfirst_campaign)
  )
    .sort((a, b) =>
      a.fundraiser_page.title.localeCompare(b.fundraiser_page.title, locale)
    )
  let offers = Map.groupBy(
    rows.filter((row) => row.fundraiser_offer),
    (row) => row.fundraiser_offer.page,
  )
  list.replaceChildren(
    ...(pages.length
      ? pages.map((row) =>
        card(store, row, offers.get(row.entity.eid) ?? [], status)
      )
      : [statusLine(copy('empty'))]),
  )
  if (status.textContent === copy('loading')) status.textContent = ''
}

export let fundraisers = async () => {
  let status = document.querySelector('#fundraiser-status')
  let list = document.querySelector('#fundraiser-list')
  status.textContent = copy('loading')
  try {
    let env = await fetch(new URL('api/env', document.baseURI)).then((
      response,
    ) => response.json())
    if (!env.WEBSITE) throw new Error(copy('loadFailed'))
    let store = graph(env.WEBSITE)
    let changed = () => status.textContent = copy('saved')
    let run = reports(status)
    document.querySelector('#new-event').onclick = run(() =>
      editEvent(store, null, changed)
    )
    document.querySelector('#new-campaign').onclick = run(() =>
      editCampaign(store, null, changed)
    )
    await store.subscribe(query, (rows) => draw(store, rows, list, status))
      .ready
  } catch {
    status.textContent = copy('loadFailed')
  }
}
