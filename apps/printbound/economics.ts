// PrintBound's financial model: its prices as checkout applies them
// (offer.ts) over its measured costs. Each number says where it came from
// and how to read it again; `deno run apps/printbound/economics.ts` prints
// the model, which is kept on the PrintBound project in the graph.
import { markdown, type Offer, type Venture } from '@yaks/print/economics'
import { choose, cost, type Kind, kinds } from '@yaks/print/catalog'
import { catalogued, format } from '@yaks/print/products'
import { custom, pricing } from './offer.ts'

// Lulu's print-job cost calculation (POST /print-job-cost-calculations/),
// MAIL to Washington DC, 2026-12-12, sandbox; production matched wherever
// compared. No volume discount up to 10 copies. A copy costs what Lulu's
// specification sheet says (@yaks/print/catalog), which matched every
// product calculated; the fee is once an order.
let lulu = 'Lulu cost calculation, 2026-12-12, MAIL to Washington DC'
let print = (product: string, pages: number) => ({
  order: 75,
  copy: cost(catalogued(product)!.sku, pages),
  source: `${lulu}; the copy from Lulu’s specification sheet, ${
    catalogued(product)!.sku
  }`,
})

// MAIL for 1, 2, 3, 5 copies measured, the same for every product; 4 is
// between 3 and 5. Faster levels cost more and pass through the same way.
let mail = {
  cents: [569, 694, 769, 869, 969],
  source: `${lulu}; 4 copies interpolated, 10 copies measured at $13.44`,
}

// The buyer's own AI writes and draws a stock book; preparing it is PDF
// layout, and `spark`'s embedding on Workers AI is a fraction of a cent.
let theirs = {
  cents: 0,
  source:
    'none: the buyer’s own AI writes and draws it (storybook.ts); preparing it is layout',
}

/** A book the buyer's AI makes and PrintBound prints: `product` (a named
 * product or any package id) of `pages` pages. */
export let stock = (name: string, product: string, pages: number): Offer => ({
  name,
  product,
  pages,
  making: theirs,
  print: print(product, pages),
  shipping: mail,
})

/** The usual book of each kind, at a typical length. */
let usual: Record<Kind, [string, number]> = {
  picture: ['Picture book', 32],
  novel: ['Novel', 300],
  cookbook: ['Cookbook', 120],
  comic: ['Comic', 32],
  journal: ['Journal', 200],
  photo: ['Photo book', 40],
}

export let printbound: Venture = {
  name: 'PrintBound',
  pricing,
  printerTax: {
    rate: 0.07,
    source:
      'assumed: near the average US state and local rate; Lulu charges each address its state’s rate, on shipping too where that state taxes it',
  },
  fee: {
    rate: pricing.coverage.rate,
    fixed: pricing.coverage.fixed,
    bps: 0,
    source:
      'Stripe on the platform’s own account, read from the 2026-12-11 charge’s fee; printbound is a house space, so no platform fee (`yak admin house printbound`)',
  },
  reserve: {
    rate: pricing.coverage.reserve,
    source:
      'assumed: 1 paid order so far, no refund, dispute or reprint (Stripe and the printbound store, 2026-12-12)',
  },
  monthly: [
    {
      name: 'Model spend outside books (Operator, assistant)',
      cents: 500,
      source:
        '$1.99 December 1–12 (`yak admin budget printbound`), at that pace',
    },
    {
      name: 'printbound.net',
      cents: 100,
      source:
        'Cloudflare Registrar, renews 2027-06-27 (whois); about $11 a year, price not read',
    },
    {
      name: 'Pre-move workers (printbound, printbound-web: D1, R2, container)',
      cents: 100,
      source:
        'estimated: still answering 2026-12-12 inside the shared Workers plan; retire them',
    },
    {
      name: 'yaks.app Plus plan',
      cents: 0,
      source: 'comped, list $12 (`yak admin comp printbound`)',
    },
    {
      name: 'Hosting, email, Lulu, Stripe',
      cents: 0,
      source:
        'served by yaks.app’s shared Workers; mail through the platform’s Resend; Lulu and Stripe bill per order',
    },
  ],
  offers: [
    stock('Hardcover picture book, 9×7, 32 pages', 'hardcover', 32),
    stock('Hardcover picture book, 9×7, 48 pages', 'hardcover', 48),
    stock('Softcover picture book, 9×7, 32 pages', 'picture', 32),
    stock('Paperback, 6×9, 32 pages', 'text', 32),
    stock('Paperback, 6×9, 100 pages', 'text', 100),
    stock('Paperback, 6×9, 300 pages', 'text', 300),
    ...(Object.keys(kinds) as Kind[]).filter((kind) => kind !== 'picture')
      .map((kind) => {
        let [name, pages] = usual[kind], sku = choose({ kind }, pages)
        return stock(
          `${name}: ${format(catalogued(sku)!)}, ${pages} pages`,
          sku,
          pages,
        )
      }),
    {
      name: 'Custom picture book (we make it), hardcover 9×7, 32 pages',
      product: custom.product,
      pages: custom.pages,
      first: custom.subtotal,
      making: {
        cents: 3500,
        source:
          'estimated from measured unit costs (bin/printbound-make.ts, OpenAI usage): 35 images at $0.47 a page and $0.89 the cover (two drawings, T-7545) ≈ $17, redraws ≈ $4, Astra writing and checks ≈ $5, the fix round ≈ $3, prospects’ character sheets and chat ≈ $2 = $31; the one whole book measured (T-7320, a dev run with failed calls) spent $38.35 on images. Model spend is list price; today it draws OpenAI’s comped credit',
      },
      print: print(custom.product, custom.pages),
      shipping: mail,
    },
  ],
}

if (import.meta.main) console.log(markdown(printbound))
