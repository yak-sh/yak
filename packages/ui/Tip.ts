/**
 * A tooltip: the words a pointer resting on something reveals. Showing it is
 * the caller's; `tips` (./float.ts), which listens for `[data-tip]`, floats
 * one of these.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

/** A tooltip, raised as everything floating over a page is. */
export let Tip: Part = el(Surface.Raised, 'Tip')

/** What it is, in a line. */
export let description = 'The words a pointer resting on something reveals.'

/** A raised line. */
export let sheet = (c: Colors): Sheet => ({
  Tip: { fg: c.text, bg: c.surface },
})

/** One tip. */
export let specimens = (): Specimen[] => [
  ['Tip', h(Tip, {}, 'Sep 29th, 2026, 7:12 PM')],
]
