/**
 * A press: a word or a glyph that does something when pressed. `Button-add`
 * offers to add what is not there yet, `Button-danger` destroys something,
 * `Button-go` is the one to press where a sheet offers one, and
 * `Button-quiet` stays out of the way until the pointer finds it. What a
 * press does is the caller's.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { Surface } from './Surface.ts'
import { classes, el, type Part, type Props } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'

/** A button. */
export let Button: Part = el(Surface.Press, 'Button')

/** A button for hosts that draw DOM nodes directly. */
export let drawButton = <Node, Child>(
  draw: (
    tag: string,
    props: Record<string, unknown>,
    ...children: Child[]
  ) => Node,
  { mod, className, class: named, ...props }: Props,
  ...children: Child[]
): Node =>
  draw(
    'button',
    {
      ...props,
      class: classes(
        'Button',
        mod,
        ['Surface_Press', className, named].filter(Boolean).join(' '),
      ),
    },
    ...children,
  )

/** What it is, in a line. */
export let description = 'A word or a glyph that does something when pressed.'

/** A press in a terminal is its word, bracketed by its colour. */
export let sheet = (c: Colors): Sheet => ({
  Button: { fg: c.accent },
  'Button-add': { fg: c.muted },
  'Button-danger': { fg: c.negative },
  'Button-go': { fg: c.bg, bg: c.accent, bold: true },
  'Button-quiet': { fg: c.muted },
})

/** A press on a phone is its word in its colour; the one to press is filled. */
export let native = (c: Colors): Native => ({
  Button: { color: c.accent },
  'Button-add': { color: c.muted },
  'Button-danger': { color: c.negative },
  'Button-go': { backgroundColor: c.accent, color: c.bg },
  'Button-quiet': { color: c.muted, paddingHorizontal: 6 },
})

/** Every variant. */
export let specimens = (): Specimen[] => [
  ['Button', h(Button, { type: 'button' }, 'send')],
  ['Button-add', h(Button, { type: 'button', mod: 'add' }, '+ component')],
  ['Button-danger', h(Button, { type: 'button', mod: 'danger' }, 'delete')],
  ['Button-go', h(Button, { type: 'button', mod: 'go' }, 'save')],
  ['Button-quiet', h(Button, { type: 'button', mod: 'quiet' }, '×')],
]
