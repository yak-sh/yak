// CrayonBloom's financial model: its prices as checkout applies them
// (offer.ts) over its measured costs. Each number says where it came from
// and how to read it again; `deno run apps/crayonbloom/economics.ts` prints
// the model, which is kept on the CrayonBloom project in the graph.
import { dollars, markdown, order, type Venture } from '@yaks/print/economics'
import { pricing, storyPages } from './offer.ts'

// Lulu's production cost calculation for the coloring SKU
// (0850X1100BWSTDPB060UW444MXX) to Sturgis MI, 2026-12-12, through
// CrayonBloom's own Lulu key; matches the live quote of 2026-12-10.
let lulu =
  'Lulu production cost calculation, 2026-12-12 (CrayonBloom’s Lulu key, cost only)'
let mail = {
  cents: [569, 694, 769],
  source: `${lulu}, MAIL to Michigan`,
}

// The planned drawing workflow, not an observed per-order bill. Per-page
// rates were measured on four pages (T-9365); use the live redraw rate and
// the measured costs of the existing reference sheets, story chat and cover.
let making = {
  cents: Math.round(storyPages * (11.3 + 1.5) * (30 / 22) + 64.3 + 11.2 + 73.6),
  source:
    'estimated credit use at list price for one sold book: 11.3¢ per drawing at high quality and 1.5¢ per Gemini check (T-9365), at 30 takes per 22 finished pages; 64.3¢ for reference sheets, 11.2¢ for story chat and 73.6¢ for the cover and check (December 22–23 store cost rows). Excludes unsold previews. Margin treats these credits as a cost, even when no cash is spent on them',
}

export let crayonbloom: Venture = {
  name: 'CrayonBloom',
  pricing,
  printerTax: {
    rate: 0.07,
    source:
      'assumed: near the average US state and local rate; Lulu charges each address its state’s rate, on shipping too where that state taxes it',
  },
  fee: {
    rate: 0.029,
    fixed: 30,
    source:
      'Stripe on the platform’s own account; CrayonBloom is a house space with no platform fee (`yak admin house crayonbloom`)',
  },
  reserve: {
    rate: 0.05,
    source: 'assumed: no order has been refunded or reprinted yet',
  },
  monthly: [
    {
      name: 'Model spend outside books (Operator, assistant)',
      cents: 150,
      source:
        'at most, December 1–22: under $1 through the 12th (that day’s spend audit, T-7513) and $0.52 since, the space’s metered spend less the store’s cost rows. The budget’s $97.39 also counts holds and estimates for drawings never made',
    },
    {
      name: 'yaks.app Plus plan',
      cents: 0,
      source: 'comped, list $12 (`yak admin comp crayonbloom`)',
    },
    {
      name: 'crayonbloom.com',
      cents: 0,
      source: 'Cloudflare Registrar, renews 2027-06-22; price not read',
    },
  ],
  offers: [{
    name: `Book with ${storyPages} coloring pages`,
    product: 'coloring',
    pages: 32, // Lulu's paperback minimum, including non-coloring leaves
    making,
    print: { order: 75, copy: 339, source: lulu },
    shipping: mail,
  }],
}

if (import.meta.main) {
  let offer = crayonbloom.offers[0]
  let first = order(crayonbloom, offer, 1)
  console.log(
    markdown(crayonbloom).trimEnd() + `

A first copy keeps ${
      dollars(first.margin + first.making)
    } in cash before drawing credits, or ${dollars(first.margin)} after them.`,
  )
}
