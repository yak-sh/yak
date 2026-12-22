/**
 * The face of a keyboard key, in the flow of text: `<Keycap>Esc</Keycap>`.
 * Where it sits, and whether a touch screen shows it at all, are the
 * caller's.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** One key, or keys held together. */
export let Keycap: Part = el('kbd', 'Keycap')

/** What it is, in a line. */
export let description = 'The face of a keyboard key.'

/** A terminal shows it on the card's ground. */
export let sheet = (c: Colors): Sheet => ({
  Keycap: { fg: c.text, bg: c.card },
})

/** A single key and a chord. */
export let specimens = (): Specimen[] => [
  ['Keycap', h(Keycap, {}, 'M')],
  ['Keycap, a chord', h(Keycap, {}, 'Shift + Enter')],
]
