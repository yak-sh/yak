import { h } from 'preact'
import { Button, Card, Notice } from '@yaks/ui/parts'
import { type Offer, refundPage } from '@yaks/print/refund-offer'
import { runtime } from '@yaks/print/runtime'
import { root } from '@yaks/store/request'
import { seller } from './request.ts'
import { note } from './site/note.ts'
import { Slip } from './site/parts.ts'
import type { Environment } from './worker.ts'

let drawn = (base: string) => (offer: Offer, contact: string) =>
  note(
    base,
    offer.title,
    h(
      Card,
      {},
      offer.book && h(Card.Head, {}, h(Card.Title, {}, offer.book)),
      offer.preview &&
        h(Notice, {}, 'This is a test order. No money was paid or moves.'),
      offer.lines.map((line) => h('p', { key: line }, line)),
      offer.amount &&
        h(
          Slip,
          {},
          h(
            Slip.Line,
            {},
            h(Slip.Name, {}, 'Refund'),
            h(Slip.Value, { mod: 'total' }, offer.amount),
          ),
        ),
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
  )

/** The page of a refund PrintBound offered (@yaks/print/refund-offer). */
export let refund = async (request: Request, env: Environment) =>
  refundPage(
    request,
    await runtime(env, seller(request)),
    drawn(root(request).href),
  )
