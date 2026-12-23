---
name: printbound-redraw
description: >
  Use for PrintBound’s paid custom books (custom_books), including the
  customer’s one round of small fixes, PrintBound and CrayonBloom samples,
  writing picture books, redrawing illustrations or correcting books from send-your-book.
---

# Making a picture book

## Paid custom books

Work in a private directory per order. From the repo, list paid work and
set `id` to the order named in PrintBound’s notification. Use the PrintBound
editor’s saved yak account.

Photo orders use the platform’s customer OpenAI project for writing and
illustration. Enable `.custom_photos.ready=true` in PrintBound once data sharing
is off for that project. The editor commands send artifact references to the
platform and the platform reads the originals for each call. Keep the photo
files out of local folders and chats. Photo conversations stay on this route
after the originals expire. For books that never used photos, the writer uses
Codex and the illustrator draws on the box's `OPENAI_DRAW_KEY` (@yaks/draw),
which `printbound-make` reads from the box's vault itself.

```sh
export PRINTBOUND_EDITOR=jeff
yak command custom_books --app printbound/printbound --as "$PRINTBOUND_EDITOR"
book="$HOME/.printbound/$id"
yak command custom_books --app printbound/printbound --as "$PRINTBOUND_EDITOR" --id "$id"
deno run --allow-read bin/printbound-redraw.ts
```

For a new book, `write` asks GPT-6.3 Astra for `book.json`. Read the story
aloud and check the customer’s details. Compare each scene with `world`,
the design notes for recurring places and objects. Follow the light and
the objects through the story, especially when something changes hands.

The writer may give one or two big moments a double-page spread: `"spread":
true` on an even page, with the next page as its right half. Each half keeps its
own words and acting, and each character or object belongs to one side only: an
object named in both scenes gets drawn twice. A spread is one
panel, named by its left-hand page: `24` covers pages 24 and 25. A manuscript
with a misplaced spread or the wrong page count stays in `draft.json` to fix by
hand and save as `book.json`.

```sh
deno run -A bin/printbound-make.ts write "$book" "$id"
```

If the customer already chose a sheet, `sheet` reuses it and its swatch.
Otherwise make an unrelated `swatch.png` as in the guide and `sheet` will
draw each face once in `portraits.png`, then `card.png` from those portraits.
Compare every face on the card with its portrait, the small full-body figures
most of all. To redraw a card that drifted, move it aside and rerun `sheet`,
which keeps the portraits. In both cases it draws the places and objects in
`world.png`.
Check the references before drawing pages. Keep each under 14 MiB.

```sh
deno run -A bin/printbound-make.ts sheet "$book"
```

`draw` makes each missing page and one continuous `wrap.png` at max quality
from the swatch, both sheets and any original photos. The cover is drawn at
300 dpi in two parts, the front and then the back carried on from it, kept in
`drafts/` as `wrap-1-first.png` and `wrap-1-second.png` and joined. Look along
the join at full size, about 45% of the way across. Astra compares each
drawing with its brief and references before it enters `originals/`. It can
request one fresh drawing. Inspect any remaining mismatch in `drafts/`.
A spread is also drawn in two parts, its right-hand page first
(`24-1-first.png`), then the left (`24-1-second.png`). Look at its fold, the
middle tenth, for faces and words, and along the join left of it for anything
doubled. Check words, faces, poses, hands and margins. Check that the front title
and figures clear the fold and the scene continues across the spine into
a quiet motif. Save masked corrections as `fixed/<id>.png`.


```sh
deno run -A bin/printbound-make.ts draw "$book"
```

For a request for fixes, reopen this same folder. Read `requested` and
apply the local corrections below to the original images. Keep earlier
corrections on the same page by including their masks in the same pass.

Prepare both the first and revised preview from the finished artwork at
its original resolution. Encoding the print copy as JPEG keeps the assembled
PDF within the Worker’s memory. `prepare` uploads the images privately
and returns a document id. Set `document` to that id, read `document_status`
until complete and inspect the assembled book with `document_file`.

```sh
mkdir -p "$book/print"
for panel in "$book"/originals/*.png; do
  file=${panel##*/}
  if test -f "$book/fixed/$file"; then panel="$book/fixed/$file"; fi
  size=700KB
  if test "$file" = wrap.png; then size=2500KB; fi
  if test "$(identify -format %w "$panel")" = 5475; then size=1400KB; fi
  magick "$panel" -alpha off -strip -define jpeg:extent=$size "$book/print/${file%.png}.jpg"
done
deno run -A bin/printbound-make.ts prepare "$book"
yak command document_status --app printbound/printbound --as "$PRINTBOUND_EDITOR" --document "$document"
```

The following command publishes that edition and emails the customer their
private review link. Customer approval sends the order to Jeff for review.

```sh
yak command custom_books --app printbound/printbound --as "$PRINTBOUND_EDITOR" --id "$id" --document "$document"
```

## Sample books

For a PrintBound or CrayonBloom sample, start from the repo with the
operator's Codex sign-in. The writer queries earlier sample plots first,
then reads fresh observations and random words as optional background.
Paid books use `write` above so their premises stay in the app's private graph.

To see the earlier ideas and today's cues before writing a sample by hand,
run `deno run -A bin/local-spark.ts`. Avoid those plots. Give the same command
a JSON argument with four to eight plots in `premises`, one anonymous
sentence in English per plot, best story first. Rank them by fit for the
person, coherence, heart and the pleasure of reading aloud. Judge how the
words and pictures together explain any surprises. The command remembers
the first that passes its check for stock plots and earlier books.
For an existing sample, record its summary as `chosen`. The manuscript writer
below handles both the lookup and the choice.

```sh
deno run --allow-read --allow-write="$HOME/.yak/samples" --allow-ffi \
  --allow-net=chatgpt.com,ollama.yak.sh,api.inaturalist.org \
  --allow-env=HOME,CODEX_HOME,DENO_SQLITE_PATH,YAK_SQLITE_PATH \
  bin/printbound-story.ts 'Nell taps out the rhythm of every passing bus. Write her a four-page picture book.'
```

Save the JSON output as `book.json`. Read the words aloud alongside the
scene and acting on each page. Look for moments where a child can see
something the words leave unsaid. Keep the script intact for drawing.

```sh
deno run --allow-read bin/printbound-redraw.ts "$book/book.json"
```

Use the guide below to make `swatch.png` and the cast sheet `card.png`.
Draw `world.png` and each page from the returned requests.

A sample made from photos goes through the paid photo flow. Put the
customer's `brief.json` (`recipient`, `idea`, `details`), openly licensed
photos in `photos/` and the swatch in a folder under `~/.printbound/samples/`.
`sample` writes `book.json` with Codex against the shared sample history.
A manuscript that misses the page count stays in `draft.json` to fix by hand.
`sheet` and `draw` then use the editor's platform route under an id derived
from the folder's name. `draw` takes the panels to draw, such as `wrap 1 8`.

Jeff, verbatim: "Use tiny images if you want the whole book. Use few images
if you want to proof the quality". So a sample's `draw` with no panels named
draws the whole book tiny (low quality, 1024 pixels on the long side) into
`tiny/`, and naming panels draws at most three of them at full quality.
`PRINTBOUND_MOCK=1` runs any job end to end on the mock model, free
placeholders into `mock/`, to check the flow itself. Every drawing prints what
it cost and what the run has spent; a run stops at `PRINTBOUND_BUDGET`
dollars ($10 for a sample, $40 for a customer's book).

```sh
deno run -A bin/printbound-make.ts sample "$book"
deno run -A bin/printbound-make.ts sheet "$book"
PRINTBOUND_MOCK=1 deno run -A bin/printbound-make.ts draw "$book"
deno run -A bin/printbound-make.ts draw "$book"
deno run -A bin/printbound-make.ts draw "$book" wrap 1
```

To try a store's studio or builders end to end, point their builder rows at
the free `mock` provider (`using{provider: "mock"}`, model names kept), run
the book, and put `openai` back after. yaks.app serves `mock` to every store
(@yaks/mock). Never run whole books through a store's paid models as a test.

## Redrawing a supplied book

`send-your-book` hands the files to us by email. Check what the customer wants
changed. Keep their files and working art in a private directory outside git.
From the repo, read the shared illustration guide and prepare the image tool
calls for that book.

```sh
deno run --allow-read bin/printbound-redraw.ts
deno run --allow-read bin/printbound-redraw.ts "$book/book.json"
```

Paths in `book.json` are relative to it. Each acting pair gives the pose and
the expression for that moment. Supply the customer's page as `source` when
you want to carry over its layout. For the cover, put the title in
`pages.wrap.words` and describe one scene spanning the sheet. The wrap
uses the book’s binding and interior page count. For a partial redraw, give
the full `interiorPages`. Set `product` to `picture` for a 9×7 paperback
or leave it at `hardcover`.

```json
{
  "examples": ["06.png", "07.png", "08.png", "09.png"],
  "study": "a baker kneading bread",
  "swatch": "baker.png",
  "card": "customer.jpg",
  "world": "A lane of red brick houses. Kit’s yellow boots have navy soles and two brass buckles each.",
  "cast": { "Kit": "Striped coat, yellow boots and a tiny gap between the front teeth." },
  "interiorPages": 32,
  "pages": {
    "wrap": {
      "scene": "Kit jumps over a puddle. Ripples carry fallen leaves across the back.",
      "acting": { "Kit": ["Leaping with arms high.", "Laughing, eyes on the water."] },
      "words": "Kit and the Last Puddle"
    },
    "10": {
      "source": "10.png",
      "scene": "Overcast morning on the brick lane. Kit steps into the last puddle before home.",
      "acting": { "Kit": ["Balancing on one heel.", "Studying the splash with pursed lips."] },
      "words": "Plip!",
      "fixes": ["Restore the missing stripe on the left sleeve."]
    }
  }
}
```

The command only prints the requests. Draw each one with `image_draw`
(@yaks/draw): a page's `page.prompt`, its `size`, and its
`page.referenced_image_paths` as `references`. Never mint an OpenAI key or
read one out of 1Password to draw: the tool draws on the box's own key, says
what each drawing cost and what the session has spent, and keeps the spend in
the graph. Try the style small (the default) and proof a few pages with
`proof`; draw the customer's book with `proof` and a `budget` for the whole
order.

A cover's or a spread's `halves` are drawn in two steps and joined, so it prints at
300 dpi. For a spread, use its page number in place of `wrap` below, and give the
second drawing every reference its half lists:

```sh
yak image draw --prompt @first.prompt --size 3808x2176 --proof --budget 40 \
  --references "$book/swatch.png" --references "$book/card.png" \
  --out "$book/first.png"
deno run -A bin/printbound-join.ts begin "$book/first.png" "$left" "$shared" "$book/wrap-begun.png"
yak image draw --prompt @second.prompt --size 2768x2176 --proof --budget 40 \
  --references "$book/wrap-begun.png" --out "$book/second.png"
deno run -A bin/printbound-join.ts join "$book/first.png" "$book/second.png" "$width" "$book/originals/wrap.png"
```

Take the sizes, `left`, `shared`, `width` and each half's references from
`halves`. Inspect the references, draw the swatch once and save it at the given
path. Draw the `world` request as `world.png`. Keep the first drawing in
`originals/<id>.png`.

```sh
yak image draw --prompt @"$book/10.prompt" --size 2400x3040 \
  --references "$book/swatch.png" --references "$book/card.png" \
  --out "$book/tiny/10.png"
yak image draw --prompt @"$book/10.prompt" --size 2400x3040 --proof \
  --budget 40 --references "$book/swatch.png" --references "$book/card.png" \
  --out "$book/originals/10.png"
```

Check the pages side by side and read every word against the source. Look for
expressions that repeat, features that change owners and objects that came
along from the swatch.

## Local corrections

For each fix, align the corrected image to the original. Crop the part you need
and trace a matching grayscale mask, white where the correction goes, black
elsewhere. Feather inside the trace. In the book directory, apply the mask
before resizing to the original crop size. The patcher takes each masked crop
with its left and top offsets in original pixels and writes a new file.
Include all the corrections for that page in one call, repeating the last
three arguments per patch. Use 8-bit grayscale, RGB or RGBA page PNGs.

```sh
repo=$PWD
cd "$book"
mkdir -p fixed
magick sleeve.png mask.png -alpha off -compose CopyOpacity -composite \
  -filter Box -resize '256x256!' PNG32:sleeve-patch.png
deno run --config "$repo/deno.json" --allow-read --allow-write \
  "$repo/bin/printbound-patch.ts" 10 fixed/10.png sleeve-patch.png 805 740
cd "$repo"
```

Inspect the patch at print resolution. Use the corrected art for both the
studio files and the customer's preview. Check that they match.

When this skill is wrong or missing something, fix it in the same change.
