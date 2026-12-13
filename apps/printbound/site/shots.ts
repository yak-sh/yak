// Each product card's picture: the book printed from the sample cover the
// home page shows, drawn by @yaks/print/mockup when the app is released
// (on-release.ts), never on a request. A product with no cover a visitor has seen
// has no picture yet.
import type { Shot } from '@yaks/print/shots'
import { custom } from '../offer.ts'

export let SHOTS = {
  hardcover: {
    file: 'img/hardcover.jpg',
    product: 'hardcover',
    pages: custom.pages,
    front: 'img/cover.webp',
    width: 720,
    // Brighter than white, so even the backdrop's dim corners print white:
    // the card multiplies the picture over the band (look/garden.css), and
    // only the book and its shadow show.
    backdrop: [285, 285, 285],
  },
} satisfies Record<string, Shot>
