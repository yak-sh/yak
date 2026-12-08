/**
 * A press: a word or a glyph that does something when pressed. `Button-add`
 * offers to add what is not there yet, `Button-danger` destroys something,
 * `Button-go` is the one to press where a sheet offers one, and
 * `Button-quiet` stays out of the way until the pointer finds it, and
 * `Button-round` is a circle (a launcher, a glyph on a fan), as wide as it
 * stands tall: a part sizes one by re-pointing `--control-height` on it. What
 * a press does is the caller's.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { Surface } from './Surface.ts'
import { Icon } from './Icon.ts'
import { classes, el, type Part, type Props } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import plus from 'lucide/dist/esm/icons/plus.mjs'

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
  ['Native button', h('button', { type: 'button' }, 'Send')],
  ['Submit', h('input', { type: 'submit', value: 'Save changes' })],
  ['Button-add', h(Button, { type: 'button', mod: 'add' }, '+ component')],
  ['Button-danger', h(Button, { type: 'button', mod: 'danger' }, 'delete')],
  ['Button-go', h(Button, { type: 'button', mod: 'go' }, 'save')],
  ['Button-quiet', h(Button, { type: 'button', mod: 'quiet' }, '×')],
  [
    'Button-round',
    h(
      Button,
      { type: 'button', mod: 'round', 'aria-label': 'Add item' },
      h(Icon, { of: plus }),
    ),
  ],
  [
    'With an icon',
    h(Button, { type: 'button' }, h(Icon, { of: plus }), 'Add item'),
  ],
  ['Long label', h(Button, { type: 'button' }, 'Add another item to the list')],
  ['Hover', h(Button, { type: 'button', 'data-example': 'hover' }, 'Send')],
  [
    'Keyboard focus',
    h(Button, { type: 'button', 'data-example': 'focus' }, 'Send'),
  ],
  [
    'Selected',
    h(Button, { type: 'button', 'aria-pressed': 'true' }, 'Selected'),
  ],
  ['Disabled', h(Button, { type: 'button', disabled: true }, 'Send')],
  ['Saving', h(Button, { type: 'button', 'aria-busy': 'true' }, 'Saving…')],
]
