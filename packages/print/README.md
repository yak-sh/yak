# @yaks/print

Printing a book through Lulu, for any yaks app that sells printed books. The app
keeps its brand, its products, its prices, its checkout, its customers and its
reviewer; this package does the printing between them. CrayonBloom and
PrintBound both sell through it.

## What an app names

1. `"@yaks/print": "platform"` in its package.json, so its store speaks the
   print words (`vocab.json`): a document and its preparation, a quote, an
   order, its payment, submission and receipt, the seller's review, and the
   app's settings, `print_service`.
2. The rules and scheduled commands in `rules.json`, copied into its own
   vocab.json: the steps that prepare a document (`print_prepare_step`), price a
   quote (`print_quote_step`) and carry a paid order to Lulu (`print_step`),
   each at its worker's `/service/<step>`, and the rules that start and stop
   them. An app store takes a package's components, not its rules or commands,
   so each app declares these itself.
3. One `print_service` row: `preview`, `sandbox`, its default `product`,
   `margin` (cents added to each order's print cost), `hardcover` (a hardcover's
   least price), `exact` (price to the cent rather than up to .99), `contact`
   (the address Lulu is given) and `reviewer` (the person who reads each paid
   order before it is printed; the space's owner when unset).
4. A Lulu connection the app uses under the binding `LULU`, which its worker
   reads as `env.LULU_KEY` and `env.LULU_SECRET`. The integration is data
   (packages/connections/lulu.json); the egress puts the key in.

A seller missing the row, its contact, its font or its Lulu connection is its
operator's to fix: the failure goes to the tracker, and the buyer is told only
that printing is down. Preparing a document needs no Lulu connection; the first
call to Lulu finds it missing.

## What its worker calls

- `runtime(env, seller)` (`./runtime`): the service's ports for the app, from
  its settings and connection. `seller` is the app as a buyer and its reviewer
  meet it: its name, its public root, where checkout returns, and its prices
  when the app supplies them.
- `commands(ports)(name, args, who)` (`./service`): `prepare`,
  `document_status`, `document_file`, `quote`, `quote_request`, `quote_status`,
  `purchase`, `order_status` and `cancel`, for the person `caller(request)`
  reads from the platform's vouched headers.
- `printService(request, ports)` (`./service`): the same commands and the
  scheduled steps as `/service/<name>` doors.

PrintBound answers every door, as its public API. CrayonBloom calls `commands`
from its own studio and answers only the scheduled steps.

## Story ideas

Any app using `@yaks/print` can offer `spark` without setting up printing. Copy
the `spark` command from
[PrintBound’s vocabulary](../../apps/printbound/vocab.json) and route its POST
to `sparkDoor(request, env.APP)` from `@yaks/print/spark`. For a model turn or
builder, include `sparkGuide` in the writing instructions and name `spark` in
`sending.tools`.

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
`story_premise` row. The command returns only the caller’s own selection. Keep
names, photos, quotations and private details out of the summaries.

## Inside

- `./catalog`: every book Lulu prints (catalog.json, written from Lulu's product
  specification sheet by `bin/print-catalog.ts`): 16 trims, five bindings
  (paperback, hardcover, linen hardcover with a dust jacket, coil-bound, stapled
  booklet), black and white or full color, standard or premium, four papers, a
  gloss or matte cover, and each book's page-count limits and cost. `choose`
  names the package id for a buyer's choice, the rest from the usual book of its
  kind (picture book, novel, cookbook, comic, journal, photo book);
  `alternatives` lists what each part could be instead.
- `./products` (layout.ts): the products an app names (`hardcover`, `text`,
  `coloring`…), `catalogued(id)` for any of them or any package id, the cover's
  `geometry` (a linen hardcover's is its dust jacket, with flaps) and spine
  width. Coloring books are on 60# uncoated white, picture books on 80# coated.
- `./inspection`, `./composition`, `./document`, `./render`: preflight (trim,
  bleed, resolution), the interior and cover-wrap PDFs, and preparation in
  bounded, resumable stages (documents.md).
- `./mockup`: a book as a photograph, from its wrap:
  `mockup(wrap, { product,
  pages, view, frame })` builds the book in 3D from
  the print geometry (trim, spine width from the page count, a hardcover's board
  overhang and hinge, a booklet's folded spine and staples), cuts each printed
  surface from the wrap where the printer folds it, and renders it lit, standing
  three-quarter or lying, square or 4:5. The picture is transparent but for the
  book and its shadow, which is partial alpha so it shades any ground it is laid
  on; `backdrop` puts it on a lit colour instead. The same wrap and shot give
  the same pixels. `raster`, `jpg` and `png` read and write the images.
- `./shots`: an app's product pictures as data. `shots(list)` is the
  `on-release.ts` an app releases with (packages/admin/push.ts): each shot names
  its file, its product and pages, and its cover, a whole wrap or only the
  front's art, which then runs on over the spine. Each is written as a
  transparent PNG, or a JPEG when the shot has a backdrop. Covers are read as
  PNG or JPEG unless the app passes its own reader.
- `./lulu`: Lulu's wire behind the `Printer` interface; `./runtime` also has the
  fixture printer a preview uses.
- `./pricing`, `./fulfillment`, `./orders`: a price from Lulu's cost and the
  seller's terms, and one paid order's steps from payment through the seller's
  review, submission, status and refund (fulfillment.md).
- `./tax`: where the seller collects sales tax itself (Michigan, 6%, from the
  day Lulu stops charging its tax there, the seller's
  `print_service.sales_tax_from`). Everywhere else Lulu's tax is part of
  printing, which the price is made from, and the buyer sees no tax line.
