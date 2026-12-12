// What PrintBound prints a book as: the usual book of its kind, or any trim,
// binding, color, quality, paper and cover the printer prints, each priced
// from what it costs through the financial model (economics.ts).
import {
  alternatives,
  type Choice,
  choose,
  kinds,
  type Part,
} from '@yaks/print/catalog'
import { order } from '@yaks/print/economics'
import { catalogued, count, format } from '@yaks/print/products'
import { InputError } from '@yaks/print/refusal'
import { printbound, stock } from './economics.ts'

/** A book's first copy and each extra copy, in cents, before shipping:
 * estimates from the printer's list costs and an average sales tax; the
 * quote prices the book exactly for its address. */
export let estimate = (product: string, pages: number) => {
  let offer = stock(product, product, pages)
  let first = order(printbound, offer, 1)
  return {
    price: first.price,
    extra: order(printbound, offer, 2).price - first.price,
  }
}

/** The book `choice` names for a book of `pages` pages (32 when unsaid):
 * the product `prepare` takes, what it is in words, its price, and each
 * other value of each part with the product and price it makes. */
export let options = (
  { pages = 32, ...choice }: Choice & { pages?: number },
) => {
  if (!Number.isInteger(pages) || pages < 1) {
    throw new InputError('Give the number of pages as a whole number.')
  }
  let sku: string
  try {
    sku = choose(choice, pages)
  } catch (e) {
    throw new InputError(e instanceof Error ? e.message : String(e))
  }
  let spec = catalogued(sku)!
  let printed = count(spec, pages)
  let priced = (product: string) => {
    let p = catalogued(product)!
    return estimate(p.id, count(p, pages)).price
  }
  let others = alternatives(sku, pages)
  return {
    product: spec.id,
    format: format(spec),
    pages: printed,
    ...estimate(spec.id, printed),
    kinds: Object.keys(kinds),
    choices: Object.fromEntries(
      (Object.keys(others) as Part[]).filter((part) => others[part].length)
        .map((part) => [
          part,
          others[part].map(({ value, words, sku }) => ({
            value,
            words,
            product: catalogued(sku)!.id,
            price: priced(sku),
          })),
        ]),
    ),
  }
}
