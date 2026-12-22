# PrintBound

The PrintBound storefront saves chat or Markdown as a private book draft. It
prints through @yaks/print (packages/print), as CrayonBloom does, with its own
prices in `offer.ts` and its own Lulu connection. The studio and a person's
assistant use the same prepare, document status, quote, purchase and order
commands at its public `/service/<name>` doors. A preparation job retains its
input revision and resumes composed page previews before the edition can be
quoted or bought. Editing the source invalidates the selected edition without
losing an earlier receipt. The email receipt uses the issued quote's book
subtotal and the amount paid. Whole-dollar book subtotals appear without
trailing cents.

A book prints in anything the printer prints (`@yaks/print/catalog`): any of its
trims, bindings, inks, qualities, papers and covers. `print_options`
(`options.ts`) answers the usual book of a kind (picture book, novel, cookbook,
comic, journal, photo book) for a page count, and every other value of each
part, each with the `product` prepare takes and its price. Prices come from the
printer's cost through the financial model (`economics.ts`); the quote prices
the book exactly for its address.

The platform owns identity, private artifact grants, selling, refunds and
resumable calls; @yaks/print owns document composition and print-provider
reconciliation; PrintBound owns its pages, studio, storefront and prices.

## Custom picture books

At `make-your-book` a guest develops the story with Astra. The `author` route
restores the conversation for that browser or account. Checkout saves a copy of
the conversation and the original photo references for the editor. Sending a
photo also requests a character sheet. Two builders in `seed.json` draw it from
the original photos, the conversation and the painting sample in
`img/page-dance.webp`. The first draws one portrait of each character. The
second draws the sheet with those portraits as a reference, so each face stays
the same from pose to pose. Redrawing starts again from the same originals. The
editor retrieves the last sheet shown and its swatch through the paid brief. A
photo order can be revised by returning to the conversation and continuing to
shipping again until the payment page opens. Then its story and originals are
fixed. The price and print format come from `offer.ts`. The shared checkout
quotes shipping and any sales tax before the customer pays. Settlement adds the
order to the editor’s `custom_books` list and notifies hello@printbound.net.
[Making a picture book](../../.claude/skills/printbound-redraw/SKILL.md) covers
writing, illustration, corrections and publishing a prepared edition.

When inventing a plot, Astra and assistants following `storybook_guide` call
[`spark`](../../packages/print/README.md#story-ideas) for background
inspiration. They build plots around details the family shared and send
anonymous summaries best story first. The tool remembers the first that passes
the check for stock plots and earlier books. An author’s own plot takes
precedence. The [starter prompt](pages/make-a-picture-book-in-chatgpt.md) and
`llms.txt` include the same writing guidance. Astra and the guide pair each
page’s exact words with a scene description. The illustrator draws from that
scene and letters only the words. The paid brief keeps both parts in the saved
conversation.

Photo orders use the platform’s customer OpenAI project with data sharing off.
An editor enables photo checkout with `.custom_photos.ready=true` in the app
store. The printer sandbox skips the editor setting. Both environments check
that the platform can process private photos before accepting uploads or opening
payment. Astra and the editor use the same platform project for conversations
and generations that contain or describe photos. The customer can view the
originals in the private conversation. A signed-in editor can retrieve them
through the paid brief until approval or refund queues deletion. Unused uploads
expire after 30 days. Sending a photo in chat starts its own 30-day deadline.
Reopening a draft with expired photos invites replacement. The saved
conversation and any later order still use the same platform route because the
story may describe what was in the photos.

The customer’s checkout link shows that preview. Requesting fixes puts the book
back on the editor’s list for one revision. Only approval of the current edition
creates the print order for the existing reviewer. In the printer sandbox, the
app saves notification drafts without sending them.

## Pages and look

The Worker draws every page a visitor reads (`site.ts`) from @yaks/ui's parts
and the app's own (`site/parts.ts`): the home page (`site/home.ts`), and each
guide and policy from its Markdown in `pages/` (`site/doc.ts`), inside one frame
(`site/frame.ts`). The studio is a Preact page on the same parts (`studio.html`,
`studio.ts`), with the frame set into its file. The app is private, so a visitor
gets only what that door hands over.

A finished book can also be sent to be checked by hand at `send-your-book`
(`site/send.ts`, `send.html`, `sending.ts`): its PDF, a cover and a note go
through the platform's form door to the `form` and `question` rows the app is
seeded with (`seed.json`), and the door mails the customer a confirmation and
the address the form notifies, hello@printbound.net (whose mail reaches the
graph on the PrintBound project and Jeff), the answers with links to the files.
We check the file and reply by hand. When a customer requests new art,
[PrintBound redraw](../../.claude/skills/printbound-redraw/SKILL.md) prepares
the image prompts and local fixes for the studio preview.

The look is Spellbound, the design of the site PrintBound had before it moved
here (`bindery` at `10aaf7c`; `public/spellbound.md` has its reasons): a theme
of the kit's roles (`look/spellbound.css`), a skin laid over the kit's parts
(`look/skin.css`) and the sheets of the app's own parts. `look/links.ts` embeds
the kit, skin and part styles in cascade order on public pages and in the
studio. The theme stays linked at its content-addressed URL so the browser can
reuse it and its fonts. The fonts (`fonts/`) and pictures (`img/`, `og.png`) are
released as app assets (`apps/.gitignore`). The pricing cards' pictures are made
as the app is released (`on-release.ts`): each product in `site/shots.ts` drawn
as a printed book from the sample cover, `img/cover.webp`.

The initial fixture preview is explicit and makes no paid model or print calls.
`bin/print-previews.ts` provisions typography and preview settings as artifacts.
Live accounts, physical print proofs and domain cutover are separate decisions.
