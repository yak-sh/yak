import { h } from 'preact'
import { Button, Card, Notice } from '@yaks/ui/parts'
import { type Offer, REFUND, refundPage } from '@yaks/print/refund-offer'
import { runtime } from '@yaks/print/runtime'
import { root } from '@yaks/store/request'
import { Desk } from './look/parts/Desk.ts'
import { page, type Place, placed } from './pages/frame.ts'
import { seller } from './printing.ts'
import type { Env } from './worker.ts'

let drawn = (place: Place) => (offer: Offer, contact: string) =>
  page({
    place,
    title: offer.title + ' · CrayonBloom',
    robots: 'noindex',
    children: h(
      Desk,
      { mod: 'read', id: 'main' },
      h(Desk.Head, {}, h(Desk.Title, {}, offer.title)),
      h(
        Card,
        {},
        offer.book && h(Card.Head, {}, h(Card.Title, {}, offer.book)),
        offer.preview &&
          h(Notice, {}, 'This is a test order. No money was paid or moves.'),
        offer.lines.map((line) => h('p', { key: line }, line)),
        offer.press &&
          h(
            Card.Actions,
            {},
            h(
              Card.Form,
              { method: 'post' },
              h(Button, { mod: 'go', type: 'submit' }, offer.press),
            ),
          ),
        h(
          'p',
          {},
          'Questions? Write to ',
          h('a', { href: 'mailto:' + contact }, contact),
          '.',
        ),
      ),
    ),
  })

/** The page of a refund CrayonBloom offered (@yaks/print/refund-offer). */
export let refund = async (request: Request, env: Env) => {
  let home = root(request)
  return refundPage(
    request,
    await runtime(env, seller(home, '')),
    drawn(placed(new URL(REFUND, home).href, '/' + REFUND)),
  )
}
