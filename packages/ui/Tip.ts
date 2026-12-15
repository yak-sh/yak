/**
 * A tooltip: the words a pointer resting on something reveals. Showing it is
 * the caller's. `tips` (./float.ts) listens for `[data-tip]` and opens a Tip
 * in the top layer.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import { IconButton } from './IconButton.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'

/** A tooltip, raised as everything floating over a page is. */
export let Tip: Part = el(Surface.Raised, 'Tip')

/** What it is, in a line. */
export let description = 'The words a pointer resting on something reveals.'

/** A raised line. */
export let sheet = (c: Colors): Sheet => ({
  Tip: { fg: c.text, bg: c.surface },
})

/** A timestamp, and a trigger at the edge of a scroll pane. */
export let specimens = (): Specimen[] => [
  ['Tip', h(Tip, {}, 'Sep 29th, 2026, 7:12 PM')],
  [
    'Tip over a scrolling pane',
    h(
      'div',
      {
        style: { overflow: 'auto', transform: 'translateX(0)', height: '3rem' },
      },
      h(IconButton, { of: ellipsis, label: 'More' }),
      h('div', { style: { height: '3rem' } }),
    ),
  ],
]
