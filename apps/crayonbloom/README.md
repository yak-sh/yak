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

[The drawing workflow](atelier.ts) currently uses GPT Image 2.6 Sunburst and the
[shared illustration guide](../../packages/print/illustration.ts). Story scenes
can draw independently once two references are ready.

1. The first book in a library style requests a **swatch**, a wordless
   lighthouse scene shared by books in that style. Only the library style and a
   fixed scene go into the swatch. Each page points to the style through
   `drawing_anchor.style`.
2. The book's own **character sheet** shows the recurring characters. The page's
   `drawing_sheet.input` selects the sheet for this book's inputs.

[Page prompts](prompts.ts) vary the poses and expressions with the action.
Redrawing a scene reuses the two references. Drawings already waiting on the
first page through `drawing_anchor.page` can finish with that page as their
style reference. A redraw moves the scene and any scenes waiting for its old
input to the swatch.

[Photo references](photos.ts) belong to one book. The sheet builder receives the
originals. Each scene and redraw receives the style sample, sheet and originals
in that order and uses maximum quality. The studio deletes the originals when
the parent removes or replaces the set, approves the edition, or asks for a
price after approving in Updates. Expired references must be supplied again to
redraw. Finished pages remain printable and stay out of the public gallery,
including gathered copies.

A single coloring page skips the sheet and swatch unless it has photos. Puzzles
use seeded geometry. The `drawing_drawn` rule calls `coloring_keep` to save a
matching image as `artwork` on a page or cover, or `character_art` on the book.
A superseded image stays in the build history.

## Print approval and checkout

`prepare_print` first draws a single full-color cover across the back, spine and
front. The [cover prompt](prompts.ts) uses the padded page count and paper to
locate the folds. The cover builder uses the same swatch and sheet as the pages,
followed by any original photos. If either reference is missing, as in a puzzle
book, the studio requests it before drawing the cover.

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
[seed.json](seed.json) sets the coloring product and prices it at cost with zero
margin. A paid order goes to the seller for review before submission to Lulu.
Shipping dates are estimates.

## Assistant commands

The [commands](vocab.json) use the same [worker](worker.ts) as the studio. An
assistant calls `make_coloring_book` with the story it wrote with the parent.
Drawing starts immediately. `coloring_books` lists the shelf and
`read_coloring_book` returns the pages and print status.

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
