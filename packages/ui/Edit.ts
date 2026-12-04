/**
 * A value where it can be changed. `Edit` is the value itself, a span typed
 * over where it stands (@yaks/ux `Edit.Text` makes it
 * `contenteditable`, so it stays the same element in the same place). The
 * same class on an `input`, or on a bare `Select` (`Edit.Choice`), makes a
 * control that reads as the value it holds; `Edit-fit` is one as wide as
 * what it holds, for a control sitting in a line beside other things rather
 * than on a row of its own.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, classes, type Part, type Props } from './el.ts'
import { Field } from './Field.ts'
import { Select } from './Select.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('span', 'Edit', { Option: 'option' })

/** A value, typed over where it stands. */
export let Edit: Part & Record<'Option' | 'Choice', Part> = Object.assign(
  Base,
  {
    /** A choice that reads as the value it holds: a bare Select. */
    Choice: ({ mod, className, ...p }: Props) =>
      h(Select, {
        ...p,
        mod: 'bare',
        className: [classes('Edit', mod), className].filter(Boolean).join(' '),
      }),
  },
)

/** What it is, in a line. */
export let description =
  'A value where it can be changed, typed over where it stands.'

/** A value is ink; a terminal paints a control's value as its text. */
export let sheet = (c: Colors): Sheet => ({
  Edit: { fg: c.text },
})

/** The value at rest and typed over, and each control. */
export let specimens = (): Specimen[] => [
  ['Edit', h(Edit, {}, 'Inspect the data model')],
  [
    'Edit, typed over',
    h(Edit, { contentEditable: 'plaintext-only' }, 'Inspect the data'),
  ],
  [
    'Edit, text',
    h(Field, { className: 'Edit', placeholder: 'e.g. Inbox', value: 'Inbox' }),
  ],
  [
    'Edit, a choice',
    h(
      Edit.Choice,
      { value: 'open', 'aria-label': 'Status' },
      ['—', 'open', 'done'].map((v) => h(Edit.Option, { value: v }, v)),
    ),
  ],
  [
    'Edit-fit',
    h(
      Edit.Choice,
      { mod: 'fit', value: '', 'aria-label': 'Add a component' },
      h(Edit.Option, { value: '' }, '+ component'),
    ),
  ],
]
