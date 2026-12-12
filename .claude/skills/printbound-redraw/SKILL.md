---
name: printbound-redraw
description: >
  Use when PrintBound writes a new picture book from an idea, redraws a
  customer's illustrations or makes local art corrections, including books
  received through send-your-book.
---

# Making a picture book

## From an idea

When the customer wants us to write the book, give their idea to our writer.
Run from the repo with the operator's Codex sign-in.

```sh
deno run --allow-read --allow-net=chatgpt.com --allow-env=HOME,CODEX_HOME \
  bin/printbound-story.ts 'Make a picture book about Nell and a lost mitten.'
```

Read it aloud. Carry the title and each page's words into `book.json` below,
with a scene and acting that tell the same story. For a redraw, keep the
customer's own words.

## Illustration

`send-your-book` hands the files to us by email. Check what the customer wants
changed. Keep their files and working art in a private directory outside git.
From the repo, read the shared illustration guide and prepare the image tool
calls for that book.

```sh
deno run --allow-read bin/printbound-redraw.ts
deno run --allow-read bin/printbound-redraw.ts "$book/book.json"
repo=$PWD
```

Paths in `book.json` are relative to it. Each acting pair gives the pose and
the expression for that moment. Supply the customer's page as `source` when
you want to carry over its layout. Use `front` for the title and `back` with
empty words and an empty cast of actors for the motif.

```json
{
  "examples": ["06.png", "07.png", "08.png", "09.png"],
  "study": "a baker kneading bread",
  "swatch": "baker.png",
  "card": "customer.jpg",
  "cast": { "Kit": "Striped coat, yellow boots and a tiny gap between the front teeth." },
  "pages": {
    "10": {
      "source": "10.png",
      "scene": "The last puddle before home.",
      "acting": { "Kit": ["Balancing on one heel.", "Studying the splash with pursed lips."] },
      "words": "Plip!",
      "fixes": ["Restore the missing stripe on the left sleeve."]
    }
  }
}
```

The command only prints the requests. Inspect the references, draw the swatch
once and save it at the given path. Draw each page with its request and keep
the first drawing in `originals/<id>.png`. Check the pages side by side and
read every word against the source. Look for expressions that repeat, features
that change owners and objects that came along from the swatch.

For each fix, align the corrected image to the original. Crop the part you need
and trace a matching grayscale mask, white where the correction goes, black
elsewhere. Feather inside the trace. In the book directory, apply the mask
before resizing to the original crop size. The patcher takes each masked crop
with its left and top offsets in original pixels and writes a new file.
Include all the corrections for that page in one call, repeating the last
three arguments per patch. Use 8-bit grayscale, RGB or RGBA page PNGs.

```sh
cd "$book"
magick sleeve.png mask.png -alpha off -compose CopyOpacity -composite \
  -filter Box -resize '256x256!' PNG32:sleeve-patch.png
deno run --config "$repo/deno.json" --allow-read --allow-write \
  "$repo/bin/printbound-patch.ts" 10 proof.png sleeve-patch.png 805 740
```

Inspect the patch at print resolution. Use the corrected art for both the
studio files and the customer's preview. Check that they match.

When this skill is wrong or missing something, fix it in the same change.
