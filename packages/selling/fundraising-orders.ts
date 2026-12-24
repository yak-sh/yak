import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { type Line, line } from '@yaks/query'
import type { Paid, PaymentSession, Sale, Shops } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import {
  details,
  type FundraisingRow,
  identity,
  paymentPatch,
  type Purchase,
  reserve,
  saleFor,
} from './fundraising.ts'

type Graph = {
  query: (q: Line) => Promise<unknown>
  apply: (rows: Bundle[]) => Promise<unknown>
}

type Payment = {
  account: string
  shops: Shops
  designation?: string
  bps: number
}

export type FundraisingDoor = {
  graph: Graph
  app: string
  space: string
  designation: string
  target: (test: boolean) => Promise<Payment | null>
  provider: (test: boolean) => Promise<Shops>
  sign: (account: string, tags: Sale['tags']) => Promise<string>
  checkout: (target: Payment, sale: Sale) => Promise<PaymentSession>
  back: (success: unknown) => string
  mail: (
    address: string,
    id: string,
    order: Purchase,
    at: string,
  ) => Promise<Bundle[]>
  now?: () => number
}

let uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
let now = (door: FundraisingDoor) => door.now?.() ?? Date.now()
let rowAt = async (graph: Graph, id: string) =>
  (await graph.query(line`.entity.eid=${id}`) as FundraisingRow[])[0]

let stale = (e: unknown) =>
  e instanceof Stale || e instanceof Error && e.name.toLowerCase() === 'stale'

export let confirmFundraiser = async (
  door: Pick<FundraisingDoor, 'graph' | 'mail'>,
  account: string,
  payment: Paid,
  at: string,
  test: boolean,
): Promise<
  | 'fundraiser paid'
  | 'fundraiser released'
  | 'not a fundraiser payment'
  | 'not a fundraiser purchase'
  | 'unchanged'
> => {
  let eid = payment.tags.fundraiser
  if (!eid || !uuid.test(eid)) return 'not a fundraiser purchase'
  let row = await rowAt(door.graph, eid)
  let order = row?.fundraiser_purchase
  if (!order || order.account !== account || !!order.test !== test) {
    return 'not a fundraiser payment'
  }
  let patch = paymentPatch(row, payment, at)
  if (!patch) return 'unchanged'
  let letter = payment.paid && !test && payment.email
    ? await door.mail(payment.email, eid, order, at)
    : []
  try {
    await door.graph.apply([patch, ...letter])
    return payment.paid ? 'fundraiser paid' : 'fundraiser released'
  } catch (e) {
    if (stale(e)) return 'unchanged'
    throw e
  }
}

let seePayment = async (door: FundraisingDoor, row: FundraisingRow) => {
  let held = row.fundraiser_purchase!
  if (
    !held.checkout || !held.account || row.fundraiser_confirmed ||
    row.fundraiser_released
  ) {
    return row
  }
  let provider = await door.provider(!!held.test)
  let payment = await provider.paid(held.account, held.checkout)
  if (!payment?.paid && !payment?.expired) return row
  await confirmFundraiser(
    door,
    held.account,
    payment,
    new Date(now(door)).toISOString(),
    !!held.test,
  )
  return (await rowAt(door.graph, row.entity.eid))!
}

let result = (row: FundraisingRow) => {
  let order = row.fundraiser_purchase!
  return {
    confirmed: !!row.fundraiser_confirmed,
    expired: !!row.fundraiser_released,
    test: !!order.test,
    title: order.title,
    item: order.item,
    designation: order.designation,
    total: order.price_cents,
    gift: order.gift_cents,
  }
}

let resume = async (
  door: FundraisingDoor,
  held: FundraisingRow,
  status: boolean,
) => {
  let row = await seePayment(door, held)
  let state = result(row)
  let { account, checkout, test } = row.fundraiser_purchase!
  if (status || state.confirmed || state.expired || !account || !checkout) {
    return state
  }
  let provider = await door.provider(!!test)
  let session = await provider.embedded?.resume?.(account, checkout)
  return session ? { ...state, checkout: session } : state
}

let inStock = async (
  door: FundraisingDoor,
  offer: FundraisingRow,
  at: string,
) => {
  let { capacity, test } = offer.fundraiser_offer!
  if (capacity == null) return true
  let id = offer.entity.eid
  let count = async () =>
    (await door.graph.query(
      line`.fundraiser_purchase.offer=${id}&.fundraiser_purchase.test=${
        String(!!test)
      }&!fundraiser_released&.count`,
    ) as { count: number }).count
  if (await count() < capacity) return true
  let old = await door.graph.query(
    line`.fundraiser_purchase.offer=${id}&.fundraiser_purchase.test=${
      String(!!test)
    }&.fundraiser_purchase.expires<=${at}&!fundraiser_confirmed&!fundraiser_released&?fundraiser_purchase&?fundraiser_confirmed&?fundraiser_released&.limit=6`,
  ) as FundraisingRow[]
  if (!old.length) return false
  await Promise.all(old.map((row) => seePayment(door, row)))
  return await count() < capacity
}

let missing = () => new CallError('missing', 'This fundraiser is unavailable.')

let offered = async (door: FundraisingDoor, id: string, at: string) => {
  let row = await rowAt(door.graph, id)
  let offer = row?.fundraiser_offer
  if (!offer || offer.closes && offer.closes <= at) throw missing()
  let page = offer.page === id ? row : await rowAt(door.graph, offer.page)
  if (!page?.fundraiser_published?.at || !page.fundraiser_page) throw missing()
  if (!await inStock(door, row, at)) {
    throw new CallError(
      'conflict',
      'No places or items are available right now.',
    )
  }
  return { row, offer, page, title: page.fundraiser_page.title }
}

let proposed = async (
  door: FundraisingDoor,
  id: string,
  eid: string,
  asked: Record<string, unknown>,
  at: string,
) => {
  let { offer, page, title, row } = await offered(door, id, at)
  let order: Purchase = {
    ...details(offer, asked),
    offer: id,
    page: page.entity.eid,
    title,
    item: offer.name,
    designation: door.designation,
    price_cents: offer.price_cents,
    gift_cents: offer.gift_cents,
    test: !!offer.test,
  }
  if (offer.price_cents === 0) return { order, row, page }
  let target = await door.target(!!offer.test)
  if (!target) {
    throw new CallError(
      'conflict',
      'Payments are unavailable for this fundraiser.',
    )
  }
  if (offer.price_cents < target.shops.minimum('usd')) {
    throw new CallError('conflict', 'The price is below the payment minimum.')
  }
  order.designation = target.designation || door.designation
  order.account = target.account
  order.expires = new Date(now(door) + 35 * 60_000).toISOString()
  let sale = saleFor(
    order,
    {
      space: door.space,
      app: door.app,
      gift_app: door.app,
      gift_mode: offer.test ? 'test' : 'live',
      fundraiser: eid,
    },
    door.back(asked.success),
    target.bps,
  )
  sale.tags.donation_route = await door.sign(target.account, sale.tags)
  // The client secret is disclosed only after this session holds inventory.
  let checkout = await door.checkout(target, { ...sale, key: mint() })
  if (!checkout.id) {
    throw new Error('The payment provider returned no checkout identity.')
  }
  return { order: { ...order, checkout: checkout.id }, checkout, row, page }
}

/** Only a checkout with a committed reservation is ever returned to a buyer. */
export let fundraiserCheckout = async (
  door: FundraisingDoor,
  input: unknown,
): Promise<
  {
    confirmed: boolean
    expired: boolean
    test: boolean
    title: string
    item: string
    designation: string
    total: number
    gift: number
  } | {
    expired: boolean
    test: boolean
    title: string
    item: string
    designation: string
    total: number
    gift: number
    confirmed: boolean
    checkout: PaymentSession | undefined
  }
> => {
  let asked = (input ?? {}) as Record<string, unknown>
  let { offer: id, key } = asked
  if (
    typeof id != 'string' || !uuid.test(id) || typeof key != 'string' ||
    !uuid.test(key)
  ) {
    throw missing()
  }
  let eid = identity(door.app, id, key)
  let held = await rowAt(door.graph, eid)
  if (held?.fundraiser_purchase) {
    return await resume(door, held, asked.status === true)
  }
  if (asked.status === true) throw missing()
  let at = new Date(now(door)).toISOString()
  let made = await proposed(door, id, eid, asked, at)
  let { order, checkout } = made
  let { row, page } = made
  for (let turn = 0; turn < 4; turn++) {
    try {
      await door.graph.apply(reserve(page, row, eid, order, at))
      return {
        ...result({ entity: { eid }, fundraiser_purchase: order }),
        confirmed: !checkout,
        checkout,
      }
    } catch (e) {
      if (!stale(e)) throw e
      let previous = await rowAt(door.graph, eid)
      if (previous?.fundraiser_purchase) {
        return await resume(door, previous, false)
      }
      let next = await offered(door, id, new Date(now(door)).toISOString())
      if (
        JSON.stringify(next.offer) !== JSON.stringify(row.fundraiser_offer) ||
        next.title !== order.title
      ) {
        throw new CallError(
          'conflict',
          'The fundraiser changed. Review the current details and try again.',
        )
      }
      row = next.row
      page = next.page
    }
  }
  throw new CallError('conflict', 'The fundraiser is busy. Try again.')
}
