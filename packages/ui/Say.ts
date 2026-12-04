/**
 * One line to send something on: a form holding what is typed (a `Field`,
 * and a choice before it if one is needed) and the button that sends it.
 * The field runs as wide as the line allows. What sending does is the
 * caller's.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { Field } from './Field.ts'

/** A line to send something on. */
export let Say: Part = el('form', 'Say')

/** What it is, in a line. */
export let description =
  'One line to send something on: what is typed, and its button.'

/** Its parts stay apart, as in a browser. */
export let sheet = (_c: Colors): Sheet => ({
  Say: { spaced: true },
})

/** A field and its button, and one with a choice before it. */
export let specimens = (): Specimen[] => [
  [
    'Say',
    h(
      Say,
      {},
      h(Field, { value: '', placeholder: 'a note…' }),
      h(Button, { type: 'submit' }, 'note'),
    ),
  ],
  [
    'Say, with a choice',
    h(
      Say,
      {},
      h(
        'select',
        { className: 'Edit Edit-fit', 'aria-label': 'Edge' },
        h('option', { value: 'requires' }, 'requires'),
      ),
      h(Field, { value: '', placeholder: 'to (an id: T-12)' }),
      h(Button, { type: 'submit', mod: 'add' }, '+ edge'),
    ),
  ],
]
