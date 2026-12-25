# @yaks/print

Printing a book through Lulu, for any yaks app that sells printed books:
products as data, preflight and layout to print specs, cover wrap and spine,
quotes with Lulu's delivery estimate, checkout as the app, the seller's review
before an order goes to the printer, and its status. The app keeps its brand,
prices, customers and reviewer.

The **seller** is that app, as its buyer and reviewer meet it. A **package id**
is Lulu's name for one kind of book: trim size, color, quality, binding, paper
and cover finish. A **product** is a package id with what a book of it needs:
page limits, bleed and resolution. The **wrap** is the one-page cover: back,
spine and front. **Preparation** turns a buyer's pages into the two PDFs a
printer takes. A **quote** is a price for one prepared book sent to one address,
and an **order** is a paid quote.

```ts
import { choose, cost } from '@yaks/print/catalog'
import { price } from '@yaks/print/pricing'
import { geometry, products } from '@yaks/print/products'
import { equal } from '@yaks/testing'

equal(choose({ kind: 'novel' }), '0600X0900.BW.STD.PB.060UC444.MXX')

// A 300-page paperback: Lulu's charge, then the price with a $10 margin,
// rounded up to .99.
let sku = products.text.sku
let printing = cost(sku, 300)
equal(printing, 949)
equal(price({ margin: 1000 }, printing, sku, 1), 1999)

// The wrap around 100 pages, in points.
equal(Math.round(geometry(products.text, 100).width), 903)
```

## Configuration

An app names four things.

1. `"@yaks/print": "platform"` in its package.json, so its store speaks the
   print vocabulary (`vocab.json`): a document and its preparation, a quote, an
   order, its payment, submission and receipt, the seller's review, and the
   app's settings, `print_service`.
2. The rules and scheduled commands in `rules.json`, copied into its own
   vocab.json: the steps that prepare a document (`print_prepare_step`), price a
   quote (`print_quote_step`) and carry an order to Lulu (`print_step`), each at
   its worker's `/service/<step>`, and the rules that start and stop them. An
   app store takes a package's components, not its rules or commands, so each
   app declares these itself.
3. One `print_service` row: `preview`, `sandbox`, its default `product`,
   `margin` (cents added to each order's print cost), `hardcover` (a hardcover's
   least price), `exact` (price to the cent rather than up to .99), `contact`
   (the address Lulu is given) and `reviewer` (the person who reads each order
   before it is printed; the space's owner when unset).
4. A Lulu connection the app uses under the binding `LULU`, which its worker
   reads as `env.LULU_KEY` and `env.LULU_SECRET`. The integration is data
   (`lulu.json` in [@yaks/connections](../connections)), and
   [@yaks/egress](../egress) puts the key in.

A seller missing the row, its contact, its font or its Lulu connection is its
operator's to fix: the failure goes to the tracker, and the buyer is told only
that printing is down. Preparing a document needs no Lulu connection; the first
call to Lulu finds it missing.

A **preview** (`print_service.preview`) uses a fixture printer in place of Lulu,
and `sandbox` sends to Lulu's sandbox.

## The worker

- `runtime(env, seller)` (`./runtime`): the service's ports for the app, from
  its settings and connection. `seller` gives the app's name, its public root,
  where checkout returns, and its prices when the app supplies them.
- `commands(ports)(name, args, who)` (`./service`): `prepare`,
  `document_status`, `document_file`, `quote`, `quote_request`, `quote_status`,
  `purchase`, `order_status` and `cancel`, for the person `caller(request)`
  reads from yaks.app's vouched headers.
- `printService(request, ports)` (`./service`): the same commands and the
  scheduled steps as `/service/<name>` endpoints. An app with its own pages for
  buying can call `commands` itself and answer only the scheduled steps.

This needs an app's store and its connection, so it is not run here:

```ts ignore
import { runtime } from '@yaks/print/runtime'
import { printService } from '@yaks/print/service'

export default {
  async fetch(request, env) {
    let ports = await runtime(env, {
      name: 'My Books',
      base: new URL('https://ada.yaks.app/books/'),
      success: (order) => `orders/${order}`,
      cancel: 'cart',
    })
    return await printService(request, ports) ??
      new Response(null, { status: 404 })
  },
}
```

## Orders

One order moves from payment through the seller's review, submission to Lulu,
printing and shipping, or a refund ([fulfillment.md](fulfillment.md)).
`progress(order)` (`./fulfillment`) names where it stands.

```ts
import { progress } from '@yaks/print/fulfillment'
import { equal } from '@yaks/testing'

type Order = Parameters<typeof progress>[0]
equal(progress({} as Order), 'payment_pending')
equal(progress({ print_paid: {} } as Order), 'awaiting_review')
equal(progress({ print_paid: {}, print_approved: {} } as Order), 'approved')
```

`./lulu` is Lulu's API behind the `Printer` interface. `stamp(title)` is a title
as Lulu foil-stamps it on a linen spine, and `cents(value)` reads one of its
amounts.

A sign-in, a price, a list of shipping levels, a search or a status read that
Lulu is too busy to answer is asked once more, after the `Retry-After` it names
(up to five seconds) or one second. A print job is submitted once, and cancelled
once, since Lulu takes no idempotency key: a job whose answer was lost is looked
for by its reference. `observe` hears how Lulu fares, as
[@yaks/outside](../outside/README.md) tells it.

```ts
import { cents, stamp } from '@yaks/print/lulu'
import { equal } from '@yaks/testing'

equal(stamp('Maya’s “Big” Day'), 'Maya\'s "Big" Day')
equal(cents('12.50'), 1250)
```

## Catalog and products

`./catalog` is every book Lulu prints, from Lulu's product specification sheet:
16 trim sizes, five bindings (paperback, hardcover, linen hardcover with a dust
jacket, coil-bound, stapled booklet), black and white or full color, standard or
premium, four papers, a gloss or matte cover, and each book's page-count limits
and cost. `choose` names the package id for a buyer's choice, the rest from the
usual book of its kind (picture book, novel, cookbook, comic, journal, photo
book), and `alternatives` lists what each part could be instead.

```ts
import { alternatives, choice, trim } from '@yaks/print/catalog'
import { equal, ok } from '@yaks/testing'

equal(trim('6x9')?.code, '0600X0900')
let sku = '0600X0900.BW.STD.LW.060UC444.MNG'
equal(choice(sku).binding, 'linen')
ok(alternatives(sku).binding.some((other) => other.value == 'casewrap'))
```

`./products` holds the products an app names (`hardcover`, `text`, `coloring`…).
`catalogued(id)` finds one of them or any package id, `geometry` measures the
wrap and spine around a page count (a linen hardcover's wrap is its dust jacket,
with flaps), and `art` is the size in pixels to draw a page at. Coloring books
are on 60# uncoated white, picture books on 80# coated.

```ts
import { art, catalogued, geometry } from '@yaks/print/products'
import { equal } from '@yaks/testing'

let linen = catalogued('0600X0900.BW.STD.LW.060UW444.MNG')!
equal(geometry(linen, 100).flap, 252)
equal(art(catalogued('hardcover')!), { width: 2784, height: 2176 })
```

## Preparing the PDFs

`./inspection`, `./composition`, `./document` and `./render` check trim, bleed
and resolution (preflight), lay out the interior and wrap PDFs, and prepare them
in bounded, resumable stages ([documents.md](documents.md)).

## Prices and tax

`./pricing` turns Lulu's cost and the seller's terms into a price, as in the
first example. `./tax` is the sales tax the seller collects itself (Michigan,
6%, from the day Lulu stops charging its tax there, the seller's
`print_service.sales_tax_from`). Everywhere else Lulu's tax is part of printing,
which the price is made from, and the buyer sees no tax line. `./economics`
works out what an order earns.

```ts
import { dollars } from '@yaks/print/economics'
import { registered, salesTax } from '@yaks/print/tax'
import { equal } from '@yaks/testing'

let states = registered('2027-01-04')
let tax = salesTax(states, 'MI', '2027-01-05T10:00:00Z', 4900)
equal(dollars(tax), '$2.94')
equal(salesTax(states, 'OH', '2027-01-05T10:00:00Z', 4900), 0)
```

## Pictures of a book

`mockup(wrap, { product, pages, view, frame })` (`./mockup`) builds the book in
3D from the print geometry, cuts each printed surface from the wrap where the
printer folds it, and renders it lit, standing three-quarter or lying, square or
4:5. The picture is transparent but for the book and its shadow, which is
partial alpha so it shades any ground it is laid on; `backdrop` puts it on a lit
color instead. The same wrap and shot give the same pixels. `raster`, `jpg` and
`png` read and write the images.

```ts
import { mockup, png } from '@yaks/print/mockup'
import { products } from '@yaks/print/products'
import { equal, ok } from '@yaks/testing'

let wrap = {
  width: 90,
  height: 66,
  data: new Uint8Array(90 * 66 * 4).fill(200),
}
let picture = mockup(wrap, { product: products.text, pages: 100, width: 32 })
equal([picture.width, picture.height], [32, 32])
ok(png(picture).length)
```

`./shots` is an app's product pictures as data. `shots(list)` is an app's
`on-release.ts`, which [@yaks/admin](../admin) runs at release: each shot names
its file, its product and pages, and its cover, a whole wrap or only the front's
art, which then runs on over the spine. Each is written as a transparent PNG, or
a JPEG when the shot has a backdrop. Covers are read as PNG or JPEG unless the
app passes its own reader.

```ts ignore
// An app's on-release.ts; `yak admin push` runs it against the app's files.
import { shots } from '@yaks/print/shots'

export default shots([
  { file: 'cover.png', product: 'hardcover', pages: 32, wrap: 'wrap.png' },
])
```

## Story ideas

Any app using `@yaks/print` can offer `spark`, which helps choose a story,
without setting up printing. Declare the command in the app's vocab.json and
route its POST to `sparkDoor(request, env.APP)` from `@yaks/print/spark`:

```json
{
  "spark": {
    "tool": true,
    "model": true,
    "description": "Call with no arguments for inspiration, then send premises best first, or chosen for a story the author picked.",
    "floor": "person",
    "input": {
      "premises": {
        "type": "array",
        "minItems": 4,
        "maxItems": 8,
        "items": { "type": "string" }
      },
      "chosen": { "type": "string" }
    },
    "worker": "/service/spark"
  }
}
```

For a model turn or builder, include `sparkGuide` in the writing instructions
and name `spark` in `sending.tools`.

1. Call `spark` with `{}` for today's iNaturalist sightings and three random
   words. Only the date goes to iNaturalist. If sightings are unavailable, the
   writer still gets the words. The story can leave all of these cues out.
2. Send four to eight plots in `premises`, best first, each an anonymous
   sentence in English. Consider what a child will understand from the words and
   pictures together. Rank whole stories by fit for the person, coherence, heart
   and the pleasure of reading aloud. The app uses Workers AI embeddings to skip
   stock plots and repeats of earlier books. Write from the first remaining
   `premise`. On `retry`, draw fresh cues and try new plots.
3. If the author already chose the story, send the summary as `chosen` instead.
   The app keeps that choice even if another story resembles it.

The app stores the selected sentence and embedding in an editor-only
`story_premise` row. The command returns only the caller's own selection. Keep
names, photos, quotations and private details out of the summaries.

```ts
import { sparkInput } from '@yaks/print/spark'
import { equal } from '@yaks/testing'

equal(sparkInput({}), true)
equal(sparkInput({ chosen: 'A fox learns to share a den.' }), true)
equal(sparkInput({ premises: ['Too few plots.'] }), false)
```
