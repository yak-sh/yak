# Print document preparation

`start(product, draft)` creates a serializable preparation checkpoint. Each
`advance(checkpoint, io)` completes one stage: one ordered source page, eight
immutable PDF fragments, or one page preview. Persist the returned checkpoint
and schedule the next command. Only a result carrying `revision` is a complete
manifest; pending work cannot be reviewed, quoted or purchased. A failed stage
retries from the last checkpoint without restarting completed stages. At most
ten document-door operations occur in a stage, including source reads. The
deployed service uses scheduled commands; `prepare(product, draft, io)` is an
in-process convenience that runs all stages. Preparation composes and inspects
an interior PDF and a single-page wraparound cover. A **manifest** names the
complete PDFs and a PNG preview of every composed page, including padding. Each
artifact carries its SHA-256; `revision` binds the product, title, output hashes
and page inspection. Persist a manifest on a fresh document entity. A changed
draft produces another document; quotes name that document and its revision.

`Draft` accepts an interior/cover PDF pair, Markdown, or ordered PNG, JPEG and
single-page PDF assets. Page PDFs support vector puzzles. `kind: 'blank'`
creates an intentional blank page; missing artwork fails preparation. Captions
use a reserved band. `bleed: true` fills the sheet and crops to its edge.
Full-color art stays in color; coloring interiors flatten PNG transparency,
remove near-white backgrounds and convert artwork to grayscale. Uploaded
coloring PDFs are checked against their rendered pages. Covers may use color for
every product. `frontBleed: false` places front artwork in an inset panel
between the title and author bands, retaining native print resolution. The
default front artwork fills the cover. Neither mode enlarges insufficient
resolution artwork.

For a generated cover, give `wrap` with the ordered interior images. Call
`wrapPrompt(product, pages, title)` and `wrapSize(product, pages)` from
`@yaks/print/illustration` with the interior count before padding. Attach the
style swatch, character sheet and any original photos in that order. The single
image spans the back, spine and front as the finished book shows them (`shown`):
a hardcover's turn-ins and a dust jacket's flaps are left out, so nothing the
artist draws can fold out of sight. The artist letters the front title.
Preparation fills that part of the sheet with the image at a uniform scale,
reflects it over the folds to the sheet's edges, and adds the spine title and
the PrintBound imprint. An image shaped like the whole sheet fills the sheet
instead.

GPT Image's
[canvas limits](https://developers.openai.com/api/docs/guides/image-generation)
give a 32-page landscape hardcover a 3840 × 1504 cover at about 207 dpi. The
32-page coloring paperback uses 3552 × 2304 at about 204 dpi. Preparation checks
generated wraps at their canvas resolution. Interior art keeps its product
resolution.

A wrap or a double-page spread reaches print resolution as two drawings.
`pair(product, box)` from `@yaks/print/products` sizes them: 3808 × 2176 and
2768 × 2176 make the 32-page hardcover's 5550 × 2176 cover at 300 dpi. An 8.5 ×
11 wrap reaches 264 to 277 dpi, by its page count. Draw the right side first
(`frontPrompt`). `begun` from `@yaks/print/join` puts its left strip on the
canvas the second drawing finishes (`carryOn`), and `join` lines the second up
with the first, matches their color and cuts between them where they agree.
`bin/printbound-make.ts` draws paid covers this way. Separate `lettered` front
and back images from older books still use the panel layout with reflected
edges.

A page source with `spread: true` is one image across that page, an even
left-hand one, and the next. Each page prints its own side and a bleed's width
past the fold, and the manifest previews the two as one picture (`spread` on its
page). `prepare` takes these as `spreads`, the left-hand page numbers, beside
`images`. `rightPrompt` and `leftScene` ask for a spread's two drawings, and
`folded()` marks the strip the binding hides for its reviewer.

`mockup()` renders either kind of wrap as a printed book, and `cuts()` draws
where it is cut on the wrap: each face the book shows in red and the front's
safe area in blue. The cover's reviewer checks a drawn wrap marked that way.

`layout.ts` owns binding padding, trim, bleed, perfect-bound spines and casewrap
board bands. `inspection.ts` uses pdf-lib's object and stream parser, walks font
resources and nested artwork, and follows content transforms to measure image
resolution. It checks every page's print dimensions, embedded fonts, artwork
resolution and unflattened transparency before publishing a manifest. PNG
artwork that needs conversion is reduced to the product's print resolution and
embedded directly as decoded pixels, with grayscale image streams for coloring
interiors. Print-ready PNG rows are carried unchanged. One source page is
composed per saved stage; no PNG encoding and second decoding sits between
normalization and PDF embedding. Decoded art is released before the next page.

`render.ts` binds preparation to app doors. Its
`preparation(APP, STORE, buyer,
product, draft, font)` takes the customer's
vouched store separately from the app's privileged door. Customer source
artifacts are read through `STORE`; the configured font and private output
uploads use `APP`. The font argument comes from service configuration and
replaces any customer-selected font. Cross-app sources use renewed HTTPS
artifact tickets through the supplied fetch boundary. Final outputs remain
private artifacts in the PrintBound app.

Provision the licensed Crimson Text TTF from the existing PrintBound renderer as
a private blob and record its identity in service configuration. Fonts and
generated print assets belong in blob storage. The 924-byte generated font in
`font_fixture.ts` is for tests and draws placeholder glyph shapes; it is not
customer typography.

PDF previews call `APP.fetch('/pdf?page=1&render=1', {method: 'POST', body})`.
The platform's authenticated PDF door uses its existing PDFium raster worker,
which answers the drawn page and whether it carries colored ink, so the app
never decodes a page's pixels. An 8-bit grayscale or RGB PNG without
transparency is embedded as its own compressed rows; only artwork that must be
converted (transparency, or color in a coloring book) is decoded, and its
inflate and deflate run through the runtime's native `DecompressionStream` and
`CompressionStream`, which keeps a 2400x3040 page inside an app Worker's CPU
limit. App code loads no WebAssembly or local files, starts no browser, and
calls no external rendering service. Invalid supplied PDFs and artwork raise
`DocumentInputError`, which the service answers as a correction request.
Transport and generated-document failures propagate to the app's error
reporting; the caller retains its source draft and publishes no incomplete
manifest.

The binding geometry and layout rules come from the PrintBound and CrayonBloom
renderers. Lulu requires downloadable interior and cover PDFs, embedded fonts,
bleed dimensions and print-resolution artwork:
[production files](https://help.api.lulu.com/en/support/solutions/articles/64000254607-what-files-are-required-for-lulu-print-api-production-)
and
[PDF creation settings](https://help.lulu.com/en/support/solutions/articles/64000255519-pdf-creation-settings).
Physical print quality requires a separate proof order.
