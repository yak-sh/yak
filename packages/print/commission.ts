// A commission sells the format and page count before any files exist.
// The buyer's accepted edition later fills that one paid quote.
import { sha256, token } from '@yaks/graph/sha256'
import type { Quote } from '@yaks/host/payments'
import { identifier } from '@yaks/store'
import { catalogued } from './layout.ts'
import type { Print } from './lulu.ts'
import { scheduled } from './orders.ts'
import { InputError } from './refusal.ts'
import type { Prepared, ServicePorts, Summary, Who } from './service.ts'
import type { CollectedSale } from './shared-checkout.ts'

export type Commission =
  & Pick<Prepared, 'title' | 'specification' | 'revision'>
  & {
    commission: true
    interior: { pages: number }
  }

type Selection = { paid: string; document?: string }

export let createCommission = async (
  ports: ServicePorts,
  who: Who,
  spec: { title: string; product: string; pages: number; subtotal: number },
  id: string,
  ...related: unknown[]
): Promise<{ id: string }> => {
  let { title, product, pages, subtotal } = spec
  let binding = catalogued(product)
  if (
    ports.preview || !binding || !Number.isSafeInteger(subtotal) ||
    subtotal < 1 ||
    !Number.isInteger(pages) || pages < binding.minimum ||
    pages > binding.maximum || pages % binding.multiple
  ) throw new InputError('This custom book is unavailable.')
  let manifest: Commission = {
    commission: true,
    title,
    revision: sha256(JSON.stringify([id, title, product, pages, subtotal])),
    specification: { id: product, sku: binding.sku },
    interior: { pages },
  }
  let created = await ports.store.guarded([{
    entity: { eid: identifier(id) },
    print_checkout: {
      document: id,
      seller: who.seller,
      manifest,
      subtotal,
      currency: 'usd',
    },
    $was: { print_checkout: { document: null } },
  }, ...related])
  if (!created) throw new InputError('That book already has a checkout.', 409)
  return { id }
}

let matches = (
  id: string,
  q: Quote,
  sale: CollectedSale['order'],
) =>
  sale && ['paid', 'restored'].includes(sale.status) && sale.quote === q.id &&
  sale.total_cents === q.total && sale.currency === q.currency &&
  sale.buyer === q.buyer && sale.source === q.source &&
  sale.document === q.document && sale.revision === q.revision &&
  q.document === id && q.buyer === id

// The next action belongs to the seller. There is no print order to wake,
// review or send until the customer accepts a prepared book.
export let commissionPaid = async (
  ports: ServicePorts,
  id: string,
  quote: Quote,
  sale: CollectedSale['order'],
): Promise<Summary> => {
  if (!quote.shipping || !matches(id, quote, sale)) {
    throw new Error('Payment disagrees with the custom book quote')
  }
  await ports.store.guarded([{
    entity: { eid: id },
    print_commission: { paid: quote.id },
    $was: { print_commission: { paid: null } },
  }])
  return {
    id: quote.id,
    quote: quote.id,
    document: id,
    revision: quote.revision,
    title: quote.name,
    quantity: quote.quantity,
    shipping: quote.shipping.name,
    payment: { total: quote.total, currency: quote.currency },
    status: 'commissioned',
    preview: false,
    tracking: [],
  }
}

export let selection = async (ports: ServicePorts, id: string) => {
  let [row] = await ports.store.query<{ print_commission?: Selection }>(
    `.entity.eid=${identifier(id)}`,
  )
  return row?.print_commission
}

let edition = async (ports: ServicePorts, id: string, document: string) => {
  let current = await selection(ports, id)
  if (!current?.paid || ports.preview) {
    throw new InputError('Payment for this custom book hasn’t been confirmed.')
  }
  let { paid } = current
  let [[quoted], [book], [sale]] = await Promise.all([
    ports.store.query<{
      print_quote: { checkout: string; manifest: Commission; print: Print }
      service_quote: { snapshot: string }
    }>(`.entity.eid=${paid}`),
    ports.store.query<{ print_document?: { manifest: Prepared } }>(
      `.entity.eid=${identifier(document)}`,
    ),
    ports.store.query<CollectedSale>(`.order.quote=${paid}`),
  ])
  let quote: Quote = JSON.parse(quoted.service_quote.snapshot)
  let { checkout, manifest: spec, print } = quoted.print_quote
  if (!spec.commission || checkout !== id || !matches(id, quote, sale?.order)) {
    throw new InputError('The payment for this custom book is unavailable.')
  }
  let manifest = book?.print_document?.manifest
  if (
    !manifest || manifest.specification.sku !== quote.specification ||
    manifest.interior.pages !== spec.interior.pages
  ) {
    throw new InputError(
      'Choose an edition in the paid format and page count.',
    )
  }
  return { current, manifest, print }
}

/** Check a proposed preview against what the buyer paid for. */
export let checkCommission = async (
  ports: ServicePorts,
  id: string,
  document: string,
): Promise<Prepared> => (await edition(ports, id, document)).manifest

/** Save the buyer's choice and start the seller's review in one write.
 * The app guards the preview the buyer was shown, including any edits. */
export let completeCommission = async (
  ports: ServicePorts,
  id: string,
  document: string,
  guard: Record<string, Record<string, string | null>> = {},
): Promise<void> => {
  let { current, manifest, print } = await edition(ports, id, document)
  if (current.document === document) return
  let quote = current.paid
  if (
    !current.document && await ports.store.guarded([{
      entity: { eid: id },
      print_commission: { document },
      $was: {
        ...guard,
        print_commission: { paid: token(quote), document: null },
      },
    }, {
      ...await scheduled(ports, quote),
      print_order: {
        quote,
        person: id,
        document,
        manifest,
        print: { ...print, title: manifest.title },
        preview: false,
      },
      $was: { print_order: { quote: null } },
    }])
  ) return
  if ((await selection(ports, id))?.document !== document) {
    throw new InputError('This preview changed. Open your book again.', 409)
  }
}

export let accepted = async (
  ports: ServicePorts,
  quote: Quote,
  document: string,
): Promise<boolean> => {
  if (quote.buyer !== quote.document) {
    return false
  }
  let current = await selection(ports, quote.buyer)
  return current?.paid === quote.id && current.document === document
}
