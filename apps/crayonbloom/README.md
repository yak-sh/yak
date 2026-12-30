# CrayonBloom

CrayonBloom turns a child's idea into editable coloring pages on yaks.app.
Parents can save a book on their shelf, download individual Letter PDFs for free
or order an 8.5 × 11 paperback on uncoated paper.

## Stories and illustrations

The [studio](studio/run.ts) starts a [conversation](chat.ts) with Astra on the
book. Each message can add photos. Reopening the book resumes a pending reply.
Astra can revise the character brief, draft editable scenes or ask a question. A
changed brief starts a new character sheet. The customer sees it and can ask for
changes before drawing any pages.

The [builders](seed.json) send the current book and conversation to Astra. Photo
conversations run inline on the platform's OpenAI customer project, including
after the customer removes the photos. The platform keeps the original bytes out
of replayable requests and enables uploads only after data sharing is disabled
on the project. A reply can update the book only while its inputs still match.
The [story request](story.ts) also supports a single suggestion from a saved
idea. Customers can enter their own stories directly, one paragraph per page.

For a new story, Astra and the parent's assistant use the same
[`spark` command](../../packages/print/README.md#story-ideas). Call it without
arguments for optional background inspiration. Let something the family shared,
such as a toy in a photo, change what the hero tries. Send four to eight plots
as `premises`, best story first, one anonymous sentence in English each. Use the
selected `premise`, or brainstorm again on `retry`. If the family chose the
plot, send its summary as `chosen` instead. Keep names, photos and private
details out of the summaries.

Drawing is a [workflow](../../packages/workflow/README.md) of three steps in
[seed.json](seed.json). **Draw** saves a `draw_ask` on the book. The first step
calls [the briefs](drawings.ts), which lay out the puzzles and save what each
drawing is made from. The [builders](seed.json) draw each one once its
references exist. The other two steps send a drawn take to be checked or kept.
Steps and their calls are effects, so a run a deploy cuts off runs again. A
brief that fails tells the parent to draw again.

Drawing uses GPT Image 2.6 Sunburst and the
[shared illustration guide](../../packages/print/illustration.ts). Each script
page pairs the print words (`caption`) with an editable scene (`prompt`). The
scene gives the illustrator the action, expressions, place, light and objects,
including clues the words leave unsaid. The same scenes supply the book’s
reference sheet and the individual drawings. Direct submissions and scenes
written with Astra share the same drawing workflow. The illustrator gets the
story in order and three references.

1. The first book in a library style requests a **swatch**, a wordless
   lighthouse scene shared by books in that style. Only the library style and a
   fixed scene go into the swatch. Each page points to the style through
   `drawing_anchor.style`.
2. The book's own **character sheet** shows the recurring characters. The page's
   `drawing_sheet.input` selects the sheet for this book's inputs.
3. A book’s **places and objects** sheet shows the landmarks and recurring
   designs called for by the story. A page’s `drawing_sheet.board` selects it.
   Editing one scene preserves the sheet used by the others.

[Page prompts](prompts.ts) vary the poses and expressions with the action. Each
scene draws independently at maximum quality. Astra checks the drawing against
its brief and the original references. A discrepancy triggers one fresh drawing
from the same references with the correction. If that still differs, the studio
offers a retry for that page. Only a checked drawing becomes the page’s artwork.

[Photo references](photos.ts) belong to one book. The character sheet builder
receives the originals. The places and objects sheet uses the style sample,
character sheet and originals. Each scene and redraw receives the style sample,
character sheet, places and objects sheet and originals in that order. The
private check sees the same references with the new drawing last. The studio
deletes the originals when the parent removes or replaces the set, approves the
edition, or asks for a price after approving in Updates. Expired references must
be supplied again to redraw. Finished pages remain printable and stay out of the
public gallery, including gathered copies.

A parent can [delete a book](discard.ts) in the studio. The book, its pages and
its print approval go to the store's trash, and its photos are deleted. A book
with an open print order stays until the order has shipped or ended.

A single coloring page skips the sheet and swatch unless it has photos. Puzzles
use seeded geometry. The [worker](generation.ts) keeps what the workflow hands
it. Superseded drawings remain in the build history. Older requests already
waiting on a first page can finish. Redrawing them switches them to the shared
style sample.

## Print approval and checkout

`prepare_print` first draws a single full-color cover across the back, spine and
front. The [cover prompt](prompts.ts) uses the padded page count and paper to
locate the folds. Story covers use the same references and continuity check as
their pages. Books without a places and objects sheet use the swatch and
character sheet followed by any original photos. If either reference is missing,
as in a puzzle book, the studio requests it before drawing the cover.

`preparation_status` follows both drawing and layout. The studio keeps the
finished cover on `coloring_cover` separately from the ordered pages. A retry
reuses the cover when its inputs still match. Changing the title, spine width or
selected character sheet requests a new cover. Once original photos expire, a
private cover can still use the swatch and the matching character sheet.
Changing the cast requires new photos.

[Printing](printing.ts) runs [@yaks/print](../../packages/print/README.md) in
CrayonBloom's store. The prepared document's ID in `book_print_review.revision`
triggers the approval builder. [The decision](approval.ts) belongs to the book's
owner. They can answer on the print card. Owners with write access to the space
can also answer in Updates. For other customers, the alert links to the book in
the studio. A different document needs its own approval.

Only an approved document can be quoted. CrayonBloom sells the book through its
own checkout and Lulu connection. The `print_service` row in
[seed.json](seed.json) sets the coloring product, and [offer.ts](offer.ts) sets
the fixed prices for the first and extra copies. New stories default to 24
coloring pages; the printer pads the interior to at least 32 physical pages.
Existing books of other lengths keep working at the same fixed prices. Extra
copies cost less, including every copy of a later order of the same edition.
Copies in one order ship together at Lulu's quoted shipping cost. Lulu's tax is
part of printing, and Michigan sales tax is added on books shipped there
([@yaks/print/tax](../../packages/print/tax.ts)). The pricing page, FAQ, and
Copies field read the book prices from `offer.ts`. The quote records the actual
copy prices for the studio, `quote_print`, and Stripe Checkout. A paid order
goes to the seller for review before submission to Lulu. Shipping dates are
estimates.

[economics.ts](economics.ts) is CrayonBloom's financial model: the prices over
measured costs (generation, Lulu's printing and shipping, Stripe, a refund
reserve) and monthly fixed costs, with each number's source.
`deno run -A apps/crayonbloom/economics.ts` prints it. The printed model is the
doc "CrayonBloom financial model" filed on the CrayonBloom project. Change a
price or a measured cost here, then print the model and replace that doc's body.

## Assistant commands

The [commands](vocab.json) use the same [worker](worker.ts) as the studio. An
assistant calls `make_coloring_book` with the script it wrote with the parent in
`story`, an array of `{ caption, prompt }` pages. Drawing starts immediately.
`coloring_books` lists the shelf and `read_coloring_book` returns the pages and
print status.

`prepare_print` starts layout and `preparation_status` reports progress. The
parent reviews the prepared document in the studio. `approve_print` records
their answer. `quote_print` prices delivery to the supplied address. Without a
shipping level it returns all available rates. Pass the chosen quote ID to
`buy_print` for a checkout link. `print_progress` reports the order status and
tracking.

## Public pages and private books

The worker serves the home page, guides, blog, RSS, theme art and studio.
Customer routes verify the person or guest instrument before reading a book or
artwork. A gallery page requires both review and the parent's consent. Marketing
suppression and historical links are kept independently.

[Public pages](pages/) render as HTML. [The studio](studio.ts) renders in the
browser. Both use [the same styles](look/links.ts), with Fredoka and Nunito, the
theme in `look/crayon.css`, overrides for @yaks/ui in `look/skin/` and
CrayonBloom's own components in `look/parts/`. Fonts and public artwork are
release assets kept outside git. The home page loads its coloring desk from
[bloom.js](bloom.js) with [its own styles](look/bloom.css).

## Fixture previews

[Preview setup](../../bin/print-previews.md) configures two independent settings
in a dedicated fixture app. Set both to test the whole workflow.

- `coloring_runtime.preview` supplies deterministic artwork and a four-page
  fixture story. `coloring_runtime.font` identifies the font for puzzle PDFs.
- `print_service.preview` supplies fixture quotes, simulates payment and seller
  approval, and uses a fixture printer. Its receipts persist in the app's store.

The studio preview flag alone leaves checkout and fulfillment unchanged. Keep
fixture and live orders in separate apps.
