import { h } from 'preact'
import { Button, Card, Notice } from '@yaks/ui/parts'
import {
  expected,
  type Order,
  progress,
  said,
  settled,
} from '@yaks/print/fulfillment'
import { store } from '@yaks/store'
import { seller } from './request.ts'
import { root, signIn } from '@yaks/store/request'
import { caller, commands } from '@yaks/print/service'
import { runtime } from '@yaks/print/runtime'
import type { Environment } from './worker.ts'
import { note } from './site/note.ts'
import { Slip } from './site/parts.ts'
import { ESTIMATES, extra, money } from './offer.ts'
import { catalogued } from '@yaks/print/products'

let denied = () =>
  new Response('This receipt is not available.', {
    status: 403,
    headers: { 'cache-control': 'private, no-store' },
  })

/** The buyer's receipt: where they follow and cancel a paid order. */
export let receiptPage = async (
  request: Request,
  env: Environment,
): Promise<Response> => {
  let url = new URL(request.url)
  let id = url.searchParams.get('order'), who = caller(request)
  if (!id || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) {
    return denied()
  }
  // A buyer back from a checkout their assistant opened has no session on
  // this domain yet: they sign in and come back to this receipt.
  if (!who.person) {
    return ['GET', 'HEAD'].includes(request.method)
      ? Response.redirect(signIn(request), 303)
      : denied()
  }
  let [order] = await store(env.APP).query<Order>(`.entity.eid=${id}`)
  if (!order?.print_order || order.print_order.person !== who.person) {
    return denied()
  }
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== root(request).origin) {
      return denied()
    }
    await commands(await runtime(env, seller(request)))(
      'cancel',
      { order: id },
      who,
    )
    return new Response(null, {
      status: 303,
      headers: {
        location: new URL(`receipt?order=${id}`, root(request)).href,
      },
    })
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method not allowed', { status: 405 })
  }
  let status = progress(order), preview = order.print_order.preview === true
  let links = (order.print_receipt?.tracking ?? []).filter((value) =>
    /^https?:\/\//.test(value)
  )
  let dates = expected({ ...order.print_receipt, status })
  let base = root(request).href
  let line = (name: string, value: string | number) =>
    h(Slip.Line, {}, h(Slip.Name, {}, name), h(Slip.Value, {}, value))
  let body = note(
    base,
    'Your PrintBound order',
    h(
      Card,
      {},
      h(Card.Head, {}, h(Card.Title, {}, order.print_order.print.title)),
      preview &&
        h(
          Notice,
          {},
          'This is a test order. Nothing was charged, and nothing went to the printer.',
        ),
      h(
        Slip,
        {},
        line('Status', said(status)),
        dates.map(([name, days]) => line(name, days)),
        line('Quantity', order.print_order.print.quantity),
        line('Order number', id),
      ),
      dates.length > 0 && h(Notice, {}, ESTIMATES),
      !preview && h(
        Notice,
        {},
        `More copies of this book are ${
          money(
            extra(catalogued(order.print_order.print.package)?.id),
          )
        } each — give them to grandparents. Ask the assistant that ordered it for more.`,
      ),
      order.print_cancel_denied &&
        h(
          'p',
          {},
          'The printer had already started on this book, so it couldn’t be canceled.',
        ),
      h(
        Card.Actions,
        {},
        links.map((href) =>
          h(Button, { href, rel: 'noreferrer' }, 'Track shipment')
        ),
        h(Button, { href: `${base}receipt?order=${id}` }, 'Check again'),
        !settled(status) &&
          h(
            Card.Form,
            { method: 'post' },
            h(Button, { mod: 'danger' }, 'Cancel order'),
          ),
      ),
    ),
  )
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
    },
  })
}
