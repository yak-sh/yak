# CrayonBloom

A parent’s saved idea, editable story and personal shelf on yaks.app. The source
style library, character reference prompts and age profiles are ported from
`coloring-book-maker` at `2250bce`. Puzzles are seeded pure geometry; Letter
printables are free. A finished print edition is laid out by @yaks/print, then
reviewed before its destination quote and CrayonBloom's own checkout; Lulu
prints it, through CrayonBloom's own Lulu connection.

Approving the print document is a workflow step (D-467): the "Approve the print
document" builder in `seed.json` matches a book whose
`book_print_review.revision` (the prepared document's id) is set, and its worker
command (`/studio/approval`, `approval.ts`) writes a decision assigned to the
book's owner, marked `print_approval{book, revision}`. The owner answers it on
the book's print card or in their Updates. Only an approved document is quoted;
preparing the book again asks again.

The app is private. Its Worker serves the home page, public guides, blog, RSS,
curated theme art and the studio; customer routes check the platform-vouched
person or guest instrument before reading any book or artifact. Gallery exposure
requires both a reviewed page and its parent’s consent. Marketing suppression
and historical links are kept independently; this code sends no marketing mail.

## The look

CrayonBloom wears its own design: cream paper, white pages inked round, sticker
buttons, Fredoka over Nunito. It is made of three things under `look/`:

- `crayon.css`, the theme: the crayon box as the kit's custom properties.
- `skin/`, a sheet laid over each `@yaks/ui` part the pages wear.
- `parts/`, the app's own parts (`Hero`, `Sheet`, `Band`, `Mast` and the rest),
  each a `Name.ts` beside its `Name.css`.

`look/links.ts` puts the kit, skin and part styles in the HTML in cascade order
for the public pages and the studio. The linked theme keeps its font URLs
relative to the release, so browsers can reuse the theme and fonts.

The worker draws every public page from those parts (`pages/`: the frame, the
home page, the theme pages from `themes.json`, and the kept prose in `public/`)
and answers it as HTML. The studio is a page script (`studio.html`, `studio.ts`,
`studio/`) drawn in the browser from the same parts.

The fonts (`look/fonts/`) and the home page's art (`art/`) come from the
`coloring-book-maker` repo. Like every picture and font, they are released by
`yak admin push` and not kept in git.

## From a parent's assistant

The commands in `vocab.json` let a parent's assistant (ChatGPT, Claude) do what
the studio does, as the parent: `make_coloring_book` saves an idea with the
story the assistant wrote with them, a page a paragraph, and draws it at once;
`coloring_books` and `read_coloring_book` read the shelf and one book;
`prepare_print`, `preparation_status`, `approve_print`, `quote_print`,
`buy_print` and `print_progress` are the print card's steps. Each is a `worker`
command on the studio's own action (`assistant.ts` says a book in an assistant's
words), so the two never differ. The parent still reviews the print document and
pays on their own pages: the answers carry those addresses.

## Drawing and stories

The pictures and story suggestions are builders in `seed.json` (@yaks/builders),
so the platform runs, retries and records every model call:

- Pressing Draw saves a `drawing{prompt, input, attempt}` on the book and each
  page still needed. Puzzles are laid out at once. Single pages draw alone.
- Stories use the
  [shared illustration guide](../../packages/print/illustration.ts). The first
  story in each library style requests a wordless example
  (`swatch{prompt, attempt}`) on that style. Only the library prompt goes into
  this shared image. The book keeps its own character sheet. Every scene draws
  independently from the style sample (`drawing_anchor.style`) and that sheet
  (`drawing_sheet.input`), in that order. Redraws reuse both originals.
- Older requests keep their first-page reference until they finish. Their two
  builders select only pages without a style reference. Redrawing a page moves
  it and any scenes still waiting for its old input onto the shared sample.
- The `drawing_drawn` rule asks the `coloring_keep` command to keep each image a
  builder answers as the page's `artwork` or the book's `character_art`, for the
  book's customer. Whether a page is drawing or failed is read off its build;
  nothing about it is stored. A redraw is a new seed, or a new sheet `attempt`.
- Asking for a story saves `story_request{prompt, input, ask}`; the "Suggest a
  story" builder answers a `story_suggestion`, which the studio's next read lays
  out as pages, unless the parent edited the idea or story meanwhile.

The two new builders have their own IDs. Older stories keep their existing
builder bindings when an app release adds the new seed rows.

## Running it

`coloring_runtime{preview,font,printer}` configures deployment. A preview store
keeps deterministic fixture art and stories in place of the builders, spending
nothing on models. The builders' rows say which model draws and writes.

`bin/print-previews.ts` provisions the separate fixture apps and their licensed
font blobs. Images, fonts and PDF examples are uploaded artifacts, never large
git assets. Account activation, paid physical proofs and each existing domain’s
cutover have separate owner decisions.
