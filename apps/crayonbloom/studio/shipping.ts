import { h } from 'preact'
import { Button, Card, Check, Form, Notice } from '@yaks/ui/parts'
import { Labeled } from './kit.ts'
import { checkoutBy, type Priced } from '../quote.ts'
import type { Book } from './rows.ts'
import { first, money, prices } from '../offer.ts'

/** Where to send the book, and how many copies: a parent who already
 * bought it pays the extra-copy price for every copy. */
let Destination = (
  { quote, again, drawn }: { quote?: Priced; again?: boolean; drawn: number },
) => {
  let to = quote?.destination, address = to?.address
  return h(
    Form,
    { 'data-destination': true },
    ([
      ['name', 'Recipient’s name', 'Maya Chen', 'name', to?.name],
      [
        'street1',
        'Street address',
        '123 Oak Street',
        'address-line1',
        address?.line1,
      ],
      [
        'street2',
        'Apartment or unit',
        'Apt 2B',
        'address-line2',
        address?.line2,
      ],
      ['city', 'City', 'Kalamazoo', 'address-level2', address?.city],
      ['state_code', 'State or region', 'MI', 'address-level1', address?.state],
      ['postcode', 'Postal code', '49007', 'postal-code', address?.postal_code],
      [
        'country_code',
        'Country code',
        'US',
        'country',
        address?.country ?? 'US',
      ],
      ['phone_number', 'Phone for delivery', '269-555-0142', 'tel', to?.phone],
    ] as const).map(([name, title, example, autocomplete, defaultValue]) =>
      h(Labeled, {
        id: 'to-' + name,
        name,
        title,
        placeholder: 'e.g. ' + example,
        autocomplete: 'shipping ' + autocomplete,
        type: name === 'phone_number' ? 'tel' : 'text',
        optional: name === 'street2',
        required: name !== 'street2',
        defaultValue,
      })
    ),
    h(Labeled, {
      id: 'to-quantity',
      title: 'Copies',
      hint: prices(
        again
          ? 'Reorder copies from __EXTRA_PRICE__ each, plus shared shipping.'
          : `First copy from ${
            money(first(drawn))
          }. Extra copies from __EXTRA_PRICE__ each. Copies ship together and share the shipping cost.`,
      ),
      name: 'quantity',
      placeholder: 'e.g. 1',
      type: 'number',
      min: 1,
      required: true,
      defaultValue: quote?.quantity ?? 1,
    }),
    h(
      Form.Actions,
      {},
      h(Button, { mod: 'go', type: 'submit' }, 'Get shipping prices'),
    ),
  )
}

let day = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

let Options = ({ quote }: { quote: Priced }) => {
  let levels = 'levels' in quote ? quote.levels : [quote]
  let price = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: quote.currency,
  })
  let cost = (cents: number) => price.format(cents / 100)
  let to = quote.destination, a = to?.address
  return h(
    Form,
    { 'data-checkout': true },
    to && a && h(
      'p',
      {},
      'Shipping to ',
      [to.name, a.line1, a.line2, a.city, a.state, a.postal_code, a.country]
        .filter(Boolean).join(', '),
    ),
    h(
      Form.Field,
      { as: 'fieldset' },
      h(
        Form.Label,
        { as: 'legend' },
        quote.quantity && quote.subtotal != null
          ? `${quote.quantity} ${quote.quantity === 1 ? 'copy' : 'copies'} · ${
            cost(quote.subtotal)
          } before shipping and any sales tax`
          : 'Total with shipping and any sales tax',
      ),
      levels.map(({ id, shipping, arrival, total, tax, copies }, index) =>
        h(
          Check,
          { key: id },
          h(Check.Input, {
            type: 'radio',
            name: 'quote',
            value: id,
            required: true,
            defaultChecked: index === 0,
          }),
          h(
            'span',
            {},
            h('b', {}, `${shipping.name} · ${cost(total)} total`),
            h('br', {}),
            h(
              Check.Note,
              {},
              shipping.cents != null &&
                `${cost(shipping.cents)} shipping${
                  tax ? ` · ${cost(tax)} sales tax` : ''
                }`,
              copies && [
                h('br', {}),
                copies.first !== undefined
                  ? `${cost(copies.first)} first copy · ${
                    cost(copies.extra)
                  } per extra copy`
                  : `${cost(copies.extra)} per reorder copy`,
              ],
              copies && quote.quantity && quote.quantity > 1 &&
                shipping.cents != null && [
                h('br', {}),
                `One shipment · ${
                  cost(shipping.cents / quote.quantity)
                } shipping per copy on average`,
                h('br', {}),
                `${cost(copies.extra + shipping.cents / quote.quantity)} per ${
                  copies.first === undefined ? 'reorder' : 'extra'
                } copy with its share of shipping, before sales tax`,
              ],
              arrival &&
                [
                  h('br', {}),
                  `Estimated delivery ${day(arrival.earliest)} to ${
                    day(arrival.latest)
                  }`,
                ],
            ),
          ),
        )
      ),
      h(
        Form.Hint,
        {},
        `The printer estimates delivery dates. Start checkout by ${
          new Date(checkoutBy(quote.expires)).toLocaleString()
        }.`,
      ),
    ),
    h(
      Form.Actions,
      {},
      h(
        Button,
        { type: 'submit', mod: 'go' },
        quote.preview ? 'Simulate print purchase' : 'Continue to checkout',
      ),
    ),
  )
}

export let Shipping = ({ book, drawn }: { book: Book; drawn: number }) => {
  let quote = book.book_print_quote?.quote
  let priced = quote && !quote.pending && !('failed' in quote)
    ? quote
    : undefined
  let receipt = book.book_print_receipt?.receipt
  let bought = receipt?.quote
  let used = priced && bought &&
    ('levels' in priced ? priced.levels : [priced]).some((level) =>
      level.id === bought
    )
  let expired = priced &&
    (checkoutBy(priced.expires) <= Date.now() ||
      (used && receipt?.status === 'expired'))
  let repeat = used && !!receipt?.payment
  let choose = priced && !used && !expired
  let form = h(Destination, { quote: priced, again: !!repeat, drawn })
  return h(
    Card,
    {},
    h(
      Card.Head,
      {},
      h(
        Card.Title,
        {},
        repeat
          ? 'Order more copies'
          : choose
          ? 'Choose shipping'
          : 'Where should we send your book?',
      ),
    ),
    quote?.pending
      ? h(
        Notice,
        { role: 'status' },
        'Getting shipping prices for your address…',
      )
      : [
        quote && 'failed' in quote &&
        h(Notice, { mod: 'negative' }, quote.failed),
        !repeat && expired &&
        h(Notice, {}, 'Check your address and get fresh shipping prices.'),
        choose && h(Options, { quote: priced! }),
        repeat || choose
          ? h(
            'details',
            {},
            h(
              'summary',
              {},
              used
                ? 'Get a new price'
                : 'Change the address or number of copies',
            ),
            form,
          )
          : [
            h(
              Card.Sub,
              {},
              'See the total with shipping and any sales tax before you pay.',
            ),
            form,
          ],
      ],
  )
}
