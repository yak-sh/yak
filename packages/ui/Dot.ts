/**
 * A pip: a disc whose shape says a state and whose tone colours it, one
 * variant of each. What a state is, and which shape and tone say it, is the
 * application's: `<Dot mod={['half', 'active']} />` is paint, not a status.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'

/** A pip. */
export let Dot: Part = el('span', 'Dot')

/** Its shapes: the full disc, or one of these. */
export let shapes = [
  'ring',
  'dashed',
  'half',
  'check',
  'cross',
  'alert',
]

/** Its tones: dim, or one of these, each a colour of the theme's. */
export let tones = [
  'info',
  'active',
  'positive',
  'negative',
  'caution',
  'accent',
  'special',
] satisfies (keyof Colors)[]

/** What it is, in a line. */
export let description =
  'A pip: its shape says a state, and its tone colours it.'

/** In a terminal, a shape is a glyph and a tone its colour. */
export let sheet = (c: Colors): Sheet => ({
  Dot: { glyph: '●', fg: c.dim },
  'Dot-ring': { glyph: '○' },
  'Dot-dashed': { glyph: '◌' },
  'Dot-half': { glyph: '◐' },
  'Dot-check': { glyph: '✓' },
  'Dot-cross': { glyph: '✕' },
  'Dot-alert': { glyph: '!', bold: true },
  ...Object.fromEntries(tones.map((t) => [`Dot-${t}`, { fg: c[t] }])),
})

/** On a phone: its colour. What holds it gives it a size (`State`). */
export let native = (c: Colors): Native => ({
  Dot: { backgroundColor: c.dim },
  ...Object.fromEntries(
    tones.map((t) => [`Dot-${t}`, { backgroundColor: c[t] ?? c.dim }]),
  ),
})

/** Every shape, then every tone on the full disc and on a ring. */
export let specimens = (): Specimen[] => [
  ['Dot', h(Dot, {})],
  ...shapes.map((s): Specimen => [`Dot-${s}`, h(Dot, { mod: s })]),
  ...tones.map((t): Specimen => [
    `Dot-${t}`,
    h(
      'span',
      null,
      h(Dot, { mod: t }),
      ' ',
      h(Dot, { mod: ['ring', t] }),
      ' ',
      h(Dot, { mod: ['half', t] }),
    ),
  ]),
]
