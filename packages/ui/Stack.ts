/** A column of siblings spaced with the theme's gap.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { Card } from './Card.ts'
import { el, type Part } from './el.ts'
import { withContents } from './container.ts'
import type { Specimen } from './theme.ts'

/** A vertical layout for page sections. */
export let Stack: Part = withContents(el('div', 'Stack'))

/** What it is, in a line. */
export let description = 'A column of sections with the theme’s gap.'

/** A blank line between sections. */
export let sheet = (): Sheet => ({ Stack: { gap: true } })

/** Two cards sharing one parent gap. */
export let specimens = (): Specimen[] => [
  [
    'Stack',
    h(
      Stack,
      null,
      h(Card, null, 'First section'),
      h(Card, null, 'Second section'),
    ),
  ],
]
