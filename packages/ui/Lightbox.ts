/**
 * A picture over the whole page, fit to the screen: its `Stage` holds the
 * `Image`, `Close` sits at the top right, `Prev` and `Next` at the sides step
 * between the pictures it was opened among, and `Count` says which one of
 * them it is. The frame is a `dialog`; what opens it, zooms the picture and
 * steps between them is @yaks/ux's `lightboxes` (`@yaks/ux/lightbox-browser`).
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import { IconButton } from './IconButton.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import X from 'lucide/dist/esm/icons/x.mjs'
// @ts-types="./lucide.d.ts"
import left from 'lucide/dist/esm/icons/chevron-left.mjs'
// @ts-types="./lucide.d.ts"
import right from 'lucide/dist/esm/icons/chevron-right.mjs'

// Its buttons are icon buttons, given their icon and label where drawn.
let Glyph = IconButton as unknown as Part

/** A picture over the whole page. */
export let Lightbox:
  & Part
  & Record<
    'Stage' | 'Image' | 'Close' | 'Prev' | 'Next' | 'Count',
    Part
  > = block('dialog', 'Lightbox', {
    Stage: 'div',
    Image: 'img',
    Close: Glyph,
    Prev: Glyph,
    Next: Glyph,
    Count: 'span',
  })

/** The icons its buttons wear, for a caller drawing them. */
export let icons = { close: X, prev: left, next: right }

/** What it is, in a line. */
export let description =
  'A picture over the whole page, fit to the screen, with a way to the next.'

/** A terminal shows no pictures: the frame keeps only its count. */
export let sheet = (c: Colors): Sheet => ({
  Lightbox_Image: { hidden: true },
  Lightbox_Count: { fg: c.muted },
})

// A page drawn here, so the guide loads nothing.
let PAGE =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22640%22 height=%22400%22%3E%3Crect width=%22640%22 height=%22400%22 fill=%22%23f4efe6%22/%3E%3Crect x=%2232%22 y=%2232%22 width=%22576%22 height=%2248%22 rx=%228%22 fill=%22%23d9cbb4%22/%3E%3Crect x=%2232%22 y=%22112%22 width=%22360%22 height=%2216%22 rx=%224%22 fill=%22%23b8a78c%22/%3E%3Crect x=%2232%22 y=%22144%22 width=%22420%22 height=%2216%22 rx=%224%22 fill=%22%23b8a78c%22/%3E%3Crect x=%2232%22 y=%22176%22 width=%22300%22 height=%2216%22 rx=%224%22 fill=%22%23b8a78c%22/%3E%3C/svg%3E'

/** One picture of three, open in place. */
export let specimens = (): Specimen[] => [
  [
    'Lightbox, Stage, Image, Close, Prev, Next, Count',
    h(
      Lightbox,
      {
        open: true,
        'aria-label': 'Page snapshot.jpg',
        style: { position: 'relative', height: '22rem' },
      },
      h(
        Lightbox.Stage,
        null,
        h(Lightbox.Image, { src: PAGE, alt: 'Page snapshot.jpg' }),
      ),
      h(Lightbox.Close, { of: X, label: 'Close' }),
      h(Lightbox.Prev, { of: left, label: 'Previous picture' }),
      h(Lightbox.Next, { of: right, label: 'Next picture' }),
      h(Lightbox.Count, null, '2 of 3'),
    ),
  ],
]
