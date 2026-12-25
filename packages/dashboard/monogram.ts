/**
 * The picture of something that has none of its own: its first letter in
 * white on a rounded square, as an SVG. The square's colour is picked by
 * `seed` (an eid), so the same thing keeps its colour through a rename and
 * two things beside each other usually differ. Every colour holds white
 * letters at 4.5:1 or better.
 *
 * @module
 */

import { fill, letter } from '@yaks/platform/routes'
import { esc } from '@yaks/html/escape'

/** The SVG standing for `name`, its colour picked by `seed`. */
export let monogram = (name: string, seed: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
  `<rect width="64" height="64" rx="14" fill="${fill(seed)}"/>` +
  `<text x="32" y="43" fill="#fff" font-family="system-ui,-apple-system,'Segoe UI',sans-serif" ` +
  `font-size="30" font-weight="700" text-anchor="middle">${
    esc(letter(name))
  }</text></svg>`

export { letter } from '@yaks/platform/routes'
export { fill } from '@yaks/platform/routes'
