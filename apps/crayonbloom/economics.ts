// CrayonBloom's financial model: its prices as checkout applies them
// (offer.ts) over its measured costs. Each number says where it came from
// and how to read it again; `deno run apps/crayonbloom/economics.ts` prints
// the model, which is kept on the CrayonBloom project in the graph.
import { dollars, markdown, type Venture } from '@yaks/print/economics'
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

// What drawing a story book costs, in cents at list price: the averages of the
// store's cost rows since the drawing workflow went live (2026-12-22 and 23
// UTC: 22 finished pages of five books). Read them again with
// `yak admin query crayonbloom/crayonbloom '.cost&?sending&?usage&?created&.limit=2000' --as admin`:
// `sending.input` has a drawing's quality and size, and a check is an Astra
// row of 17,000 or more input tokens.
let drawn = {
  scene: 55.3, // 2400×3040 at max, 30 rows
  check: 18.3, // Astra beside three references, 30 rows
  takes: 30 / 22, // drawings a finished page took; every redraw was in one book
  sheets: 10.7 + 53.6, // the character sheet at medium, places and objects at max
  chat: 11.2, // developing the story with Astra, one book
  cover: 49.9 + 23.7, // drawn and checked once the book is prepared for print
}

// No book has sold yet, so the model assumes two books made for each one
// sold, the unsold one left before its cover.
let making = (pages: number) => {
  let page = (drawn.scene + drawn.check) * drawn.takes
  let book = page * pages + drawn.sheets + drawn.chat
  return {
    cents: Math.round(2 * book + drawn.cover),
    source: `${dollars(Math.round(page))} a finished page (${
      dollars(Math.round(drawn.scene))
    } to draw at maximum quality and ${
      dollars(Math.round(drawn.check))
    } to check, ${drawn.takes.toFixed(2)} times), ${
      dollars(Math.round(drawn.sheets + drawn.chat))
    } for the reference sheets and story chat, and ${
      dollars(Math.round(drawn.cover))
    } for the cover, averaged from CrayonBloom’s cost rows of 2026-12-22 and 23 (22 pages, five books; every redraw was in one book), at list price. ${pages} pages cost ${
      dollars(Math.round(book + drawn.cover))
    } for the book sold, plus ${
      dollars(Math.round(book))
    } for one made and not bought (assumed: no book has sold yet)`,
  }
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
  // Astra aims for six pages unless the family asks for more (chat.ts).
  offers: [
    {
      name: 'Coloring book of 6 drawn pages (32 printed)',
      product: 'coloring',
      pages: 32,
      making: making(6),
      print: { order: 75, copy: 339, source: lulu },
      shipping: mail,
    },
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
