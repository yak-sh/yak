import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/guard'
import type { Paid, Sale } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import { markdown } from '@yaks/text'
import { day, money } from './giving.ts'

export type Offer = {
  page: string
  name: string
  price_cents: number
  gift_cents: number
  capacity?: number
  names?: number
  inscription_limit?: number
  test?: boolean
  closes?: string
}

export type Details = {
  names?: string[]
  inscription?: string
  public_name?: string
}

export type Purchase = Details & {
  offer: string
  page: string
  title: string
  item: string
  designation: string
  price_cents: number
  gift_cents: number
  checkout?: string
  account?: string
  test?: boolean
  expires?: string
}

export type FundraisingRow = Bundle & {
  fundraiser_page?: { title: string; body?: string }
  fundraiser_offer?: Offer
  fundraiser_published?: { at: string }
  fundraiser_revision?: { key: string }
  fundraiser_purchase?: Purchase
  fundraiser_confirmed?: { at: string; payment?: string; email?: string }
  fundraiser_released?: { at: string }
}

export let identity = (app: string, offer: string, key: string): string =>
  derivedEid(JSON.stringify(['fundraiser purchase', app, offer, key]))

let short = (value: unknown) =>
  typeof value == 'string' ? value.trim().replace(/\s+/g, ' ') : ''

export let details = (offer: Offer, body: Record<string, unknown>): Details => {
  if (offer.gift_cents < 0 || offer.gift_cents > offer.price_cents) {
    throw new CallError('conflict', 'The gift amount exceeds the ticket price.')
  }
  if (offer.names) {
    let names = Array.isArray(body.names) ? body.names.map(short) : []
    if (
      names.length != offer.names ||
      names.some((name) => !name || name.length > 120)
    ) {
      throw new CallError('arguments', 'Enter the name of everyone coming.')
    }
    return { names }
  }
  let inscription = short(body.inscription)
  let name = short(body.public_name)
  if (
    !offer.inscription_limit || !inscription ||
    [...inscription].length > offer.inscription_limit
  ) {
    throw new CallError(
      'arguments',
      'Enter an inscription within the item’s character limit.',
    )
  }
  if (name.length > 120) {
    throw new CallError('arguments', 'Use up to 120 characters for your name.')
  }
  return { inscription, ...(name ? { public_name: name } : {}) }
}

export let saleFor = (
  order: Purchase,
  tags: Sale['tags'],
  done: string,
  bps: number,
): Sale => ({
  lines: [{
    name: order.names ? order.title + ' · ' + order.item : order.item,
    cents: order.price_cents,
    qty: 1,
  }],
  bps,
  currency: 'usd',
  cardOnly: true,
  expires: order.expires,
  description: `Designated: ${order.designation} · ${order.title}`,
  statementSuffix: order.designation,
  done,
  cancel: done,
  tags: {
    ...tags,
    fund: order.designation,
    designation: order.designation,
    [order.names ? 'event' : 'campaign']: order.title,
  },
})

/** The offer's contract and the last reservation are checked in the same write. */
export let reserve = (
  page: FundraisingRow,
  offer: FundraisingRow,
  eid: string,
  purchase: Purchase,
  at: string,
): Bundle[] => [
  {
    entity: offer.entity,
    $was: {
      fundraiser_offer: { '': token(offer.fundraiser_offer) },
      fundraiser_revision: {
        key: token(offer.fundraiser_revision?.key ?? null),
      },
    },
    fundraiser_revision: { key: eid },
  },
  {
    entity: page.entity,
    $was: {
      fundraiser_published: {
        at: token(page.fundraiser_published?.at ?? null),
      },
      fundraiser_page: { title: token(page.fundraiser_page?.title ?? null) },
    },
  },
  {
    entity: { eid },
    $was: { entity: { eid: null } },
    fundraiser_purchase: purchase,
    ...(purchase.price_cents === 0 ? { fundraiser_confirmed: { at } } : {}),
  },
]

export let paymentPatch = (
  row: FundraisingRow,
  payment: Paid,
  at: string,
): Bundle | null => {
  let order = row.fundraiser_purchase
  if (
    !order || row.fundraiser_confirmed || row.fundraiser_released ||
    payment.checkout !== order.checkout
  ) return null
  let guard = {
    entity: row.entity,
    $was: {
      fundraiser_confirmed: { at: null },
      fundraiser_released: { at: null },
    },
  }
  if (payment.paid) {
    if (
      payment.currency !== 'usd' || payment.total !== order.price_cents ||
      !payment.payment
    ) {
      throw new Error(
        'Fundraiser payment does not match the reserved purchase.',
      )
    }
    return {
      ...guard,
      fundraiser_confirmed: {
        at,
        payment: payment.payment,
        ...(payment.email ? { email: payment.email } : {}),
      },
    }
  }
  return payment.expired ? { ...guard, fundraiser_released: { at } } : null
}

export let receipt = (
  order: Purchase,
  at: string,
  words: Readonly<Record<string, unknown>> = {},
): {
  title: string
  body: string
} => {
  let text = (key: string, fallback: string) => {
    let value = words['events.receipt.' + key]
    return typeof value == 'string' && value ? value : fallback
  }
  return {
    title: `${
      order.test ? text('testPrefix', 'Test receipt') + ': ' : ''
    }${order.title} — ${order.designation}`,
    body: [
      ...(order.test
        ? [text('test', 'This was a test payment. No money moved.')]
        : []),
      markdown(text('fund', 'Fund') + ': ' + order.designation),
      markdown(`${order.title} · ${order.item}`),
      `${text('date', 'Payment received')} · ${day(at)}`,
      `${text('total', 'Paid')}: ${money(order.price_cents)} USD`,
      `${text('gift', 'Gift portion')}: ${money(order.gift_cents)} USD`,
      `${text('value', 'Value of goods or services')}: ${
        money(order.price_cents - order.gift_cents)
      } USD`,
    ].join('\n\n'),
  }
}
