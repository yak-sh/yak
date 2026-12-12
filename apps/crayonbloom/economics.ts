// CrayonBloom's financial model: its prices as checkout applies them
// (offer.ts) over its measured costs. Each number says where it came from
// and how to read it again; `deno run apps/crayonbloom/economics.ts` prints
// the model, which is kept on the CrayonBloom project in the graph.
import { markdown, type Venture } from '@yaks/print/economics'
import { pricing } from './offer.ts'

// Lulu's production cost calculation for the coloring SKU
// (0850X1100BWSTDPB060UW444MXX) to Sturgis MI, 2026-12-12, through
// CrayonBloom's own Lulu key; matches the live quote of 2026-12-10.
let lulu =
  'Lulu production cost calculation, 2026-12-12 (CrayonBloom’s Lulu key, cost only)'
let mail = {
  cents: [569, 694, 769],
  source: `${lulu}, MAIL to Michigan`,
}

// gpt-image-2.6 at 2400×3040 medium: 53 requests, $6.62; one whole 6-page
// book took 13 requests, $1.58, about $0.26 a page with its cover,
// character sheet and redraws (`yak admin query crayonbloom/crayonbloom
// '.cost&.limit=500' --as admin`). No book has sold yet, so the model
// assumes two books made, at the 24 pages the assistant writes at most, for
// each book sold.
let making = (pages: number) => ({
  cents: Math.round(26 * pages * 2),
  source:
    `$0.26 a drawn page measured from CrayonBloom’s image requests, for ${pages} pages, times two books made per book sold (assumed: no book has sold yet)`,
})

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
      cents: 2670,
      source: 'December to date, `yak admin budget crayonbloom`',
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
  offers: [
    {
      name: 'Coloring book of 24 drawn pages (32 printed)',
      product: 'coloring',
      pages: 32,
      making: making(24),
      print: { order: 75, copy: 339, source: lulu },
      shipping: mail,
    },
    {
      name: 'Coloring book of 48 drawn pages, the most a story has',
      product: 'coloring',
      pages: 48,
      making: making(48),
      print: { order: 75, copy: 401, source: lulu },
      shipping: mail,
    },
  ],
}

if (import.meta.main) console.log(markdown(crayonbloom))
