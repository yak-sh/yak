---
title: How to make a picture book in ChatGPT
eyebrow: Free guide
meta: A prompt to paste into ChatGPT, a way to keep your hero looking the same on every page, and the sizes that make each page sharp in print.
description: Make a picture book starring your child in ChatGPT with a starter prompt, a page-by-page script and reference pictures that keep the artwork consistent.
head: How to Make a Picture Book in ChatGPT (Free Prompt) — PrintBound
---

<!-- deno-fmt-ignore-file -->

ChatGPT can write a story starring your child and draw every page. Ask it
casually, though, and you tend to get three problems: the hero looks different
from page to page, words run off the edge, and the pictures are too small to
print sharply. This guide fixes all three. Paste in the starter prompt, keep your
reference pictures, and ask for pages at the size a printed book needs.

[The starter prompt](#prompt) · [Reference pictures](#style-sheet) ·
[Script](#outline) · [Making the pages](#generate) · [The words](#lettering) ·
[Checking each page](#proofread) · [The cover](#cover) ·
[Sizes for printing](#print-ready) · [Printing it](#print)

<h2 id="prompt">The starter prompt.</h2>

Paste this into ChatGPT and it takes you through the steps below in order.

```prompt Starter prompt
Help me make a picture book for my child. Work with me step by step.

__STORY__
```

If a character is drawn from a photo of a real person, make sure you have that
person's OK. For a child, that means you're their parent or guardian.

<h2 id="style-sheet">Step 1. Pick two reference pictures.</h2>

One picture shows **how the book should look**. Imagine Maya explores a garden
at night. You love the velvety shadows in a drawing of her by the gate. Ask
ChatGPT to draw a lighthouse keeper tuning a radio in the style of that picture.
If you like the result, keep it as your style swatch. That way, each new scene
can have the shadows you liked without having the garden gate in it.

The second picture shows **who’s in the story**. If you already have a
character sheet, use it as it is. Otherwise, make one together. Check Maya’s
age, face, hair, skin tone and clothes. Note any details you want to keep, such
as the little gold moon on her raincoat pocket.

<h2 id="outline">Step 2. Write a script, one page at a time.</h2>

Plan about **32 pages**, the length of most picture books. Give each page one
moment of the story and one or two short sentences. Short lines read well aloud,
and ChatGPT draws short lines of text more reliably than long ones. PrintBound
prints at least 32 pages. A shorter book gets blank pages at the end.

Ask ChatGPT to pair the words on each page with a description of the scene.
See if your child can spot something in the picture before Maya does.

**Words**

“Where did you go?”

**Picture**

At dusk by the garden gate, Maya crouches and peers under a leaf. Behind
her, a firefly lights up the tip of her raincoat hood.

Once you agree on the script, use it to make one more reference picture.
Show the places and objects that come back, like the garden gate and its
little brass latch. Keep that sheet with the swatch and character sheet.

<h2 id="generate">Step 3. Make the pages one at a time.</h2>

Two settings decide whether a page prints sharply:

- **Highest image quality, every page.** Ask for it. Lower quality smudges the
  words and the fine detail.
- **Landscape, about 2784 × 2176 pixels.** That's what a 9×7-inch page needs to
  print sharply. A smaller picture looks fine on a phone and blurry on paper.

Give ChatGPT the scene from that page’s script. Attach the swatch, character
sheet and sheet of places and objects in that order. Repeat each character’s
fixed details in the prompt. Save the original drawing for any fixes.

<h2 id="lettering">Step 4. Put the words in the picture.</h2>

Ask ChatGPT to letter only the words from that page’s script, including
punctuation. Ask it to draw large, clear letters into the illustration and
let it choose where they fit. Keep every letter at least 10% in from every edge.

<h2 id="proofread">Step 5. Check every page.</h2>

Read every line aloud and look at the pages side by side. Does Maya still
have her gold moon? Is she making the same face in every picture?

For a small fix, select just that spot on the original drawing and ask to
change only that area. If you need another fix, start again from the original.
If you can’t select an area or a whole scene needs changing, draw it again
with the three reference pictures.

<h2 id="cover">Step 6. Draw one wraparound cover.</h2>

The cover size in the starter prompt fits a 32-page hardcover. For a different
page count or binding, [connect PrintBound](print-from-chatgpt-or-claude) and
ask ChatGPT to get the cover prompt for that book from `storybook_guide`.

Attach the three reference pictures again. Ask for **one continuous scene**.
On the right, Maya follows a firefly through the garden. Draw only the title,
_Maya & the Moon Garden_, into the picture. Keep Maya and the lettering clear
of the folds and the outer edges. Let the garden continue across the spine
and onto the back on the left, with a quiet pattern of leaves and no
characters or words. PrintBound adds the title to the spine and “PrintBound”
in the bottom-right corner of the back.

<h2 id="print-ready">Sizes for printing.</h2>

If the book will only be read on a screen, you can skip this. For a printed
book, every page needs:

- **About 2784 × 2176 pixels, landscape.** That's a 9×7-inch page at 300 dots
  per inch, with a little extra around the edges.
- **Pictures that run to every edge.** The printer trims about an eighth of an
  inch off each side, so the art has to go past where the page ends. Art that
  stops short leaves a thin white line.
- **Faces and characters about 7–9% in from every edge**, so the trim doesn't
  cut them off.
- **Words 10% in from every edge**, a little further, because a cut-off letter
  is easier to notice than a cut-off leaf.

PrintBound checks every picture at its printed size, and tells you about a page
too small to print sharply before you can order it.

<h2 id="print">Printing it.</h2>

Once the pages and cover are done, you can order the hardcover without leaving
ChatGPT: [connect PrintBound](print-from-chatgpt-or-claude) and ask it to print
the book. It shows you the pages, the price and a link to pay. A hardcover is
from __HARDCOVER_PRICE__, plus shipping. Extra copies are from __EXTRA_HARDCOVER_PRICE__ each, to give to
grandparents and friends. Order them together to share shipping.

To compare PrintBound with other ways to print a book, read
[how to print the book you made in ChatGPT](print-your-chatgpt-book). And if
you're wondering whether you may print pictures ChatGPT drew, for your own
family you may: [the copyright guide](can-you-print-ai-images) explains why.
