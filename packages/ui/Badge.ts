/**
 * How many wait on the person, as a number on a pill: `<Badge>3</Badge>`
 * beside a link, a button or a heading. It is in the negative role's colour,
 * the colour of what needs them, so it is kept for what is new, an alert or
 * a notice; its words may say what the number counts (`2 errors`). Given as
 * a button or a link, it opens what waits. `Badge-corner` wears it on the
 * top right corner of the control or card that holds it, over its border.
 * `Badge-quiet` is a plain count, how many there are: the number alone,
 * muted, with no pill. `Badge-label` is a pill of a few words beside a name,
 * a level or a role, and `Badge-label Badge-call` one with something waiting
 * on the person. Whether to draw one at all (none for nothing)
 * is the caller's.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import { Button } from './Button.ts'
import type { Colors, Native, Specimen } from './theme.ts'

/** A count of what waits, or, quiet, of what there is. */
export let Badge: Part = el('span', 'Badge')

/** What it is, in a line. */
export let description =
  'How many wait on the person, as a number on a pill; quiet, a plain count.'

/** A terminal says the number in the negative colour, bold; a quiet one
 * muted. */
export let sheet = (c: Colors): Sheet => ({
  Badge: { fg: c.negative, bold: true },
  'Badge-quiet': { fg: c.muted, bold: false },
  'Badge-label': { fg: c.bg, bg: c.accent, bold: false },
  'Badge-call': { fg: c.text, bg: c.caution, bold: true },
})

/** The same pill on a phone. */
export let native = (c: Colors): Native => ({
  Badge: {
    display: 'flex',
    minWidth: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: c.negative,
    color: c.bg,
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 20,
    textAlign: 'center',
  },
  'Badge-quiet': {
    backgroundColor: 'transparent',
    color: c.muted,
    fontWeight: '400',
  },
  'Badge-label': { backgroundColor: c.accent },
})

/** A digit is a circle, two digits a pill, and a count past a hundred a
 * longer one; one on a button's corner, a plain count, one that opens what
 * waits, and pills of words. */
export let specimens = (): Specimen[] => [
  ['Badge', h(Badge, {}, '3')],
  ['Badge, one digit', h(Badge, {}, '1')],
  ['Badge, two digits', h(Badge, {}, '10')],
  ['Badge, 99+', h(Badge, {}, '99+')],
  ['Badge, many', h(Badge, {}, '128')],
  [
    'Badge-corner on a button',
    h(Button, { type: 'button' }, 'Updates', h(Badge, { mod: 'corner' }, '7')),
  ],
  ['Badge-quiet', h(Badge, { mod: 'quiet' }, '24')],
  ['Badge as a button', h(Badge, { as: 'button', type: 'button' }, '2 errors')],
  ['Badge-label', h(Badge, { mod: 'label' }, 'Level 5')],
  ['Badge-call', h(Badge, { mod: ['label', 'call'] }, 'Level 5 · 2 points')],
]
