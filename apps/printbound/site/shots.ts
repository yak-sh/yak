// Each product card's picture: the book printed from the sample cover the
// home page shows, drawn by @yaks/print/mockup when the app is released
// (on-release.ts), never on a request. A product with no cover a visitor has seen
// has no picture yet.
import type { Shot } from '@yaks/print/shots'
import { custom } from '../offer.ts'

export let SHOTS = {
  hardcover: {
    file: 'img/hardcover.png',
    product: 'hardcover',
    pages: custom.pages,
    front: 'img/cover.webp',
    width: 520,
  },
} satisfies Record<string, Shot>
