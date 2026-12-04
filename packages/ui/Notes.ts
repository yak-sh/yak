/**
 * Notes left on something, under its heading: each `Notes.Item` is its
 * `Text`, `Who` left it and `When`; a note seen to is `Item-done`. A new one
 * is typed in a `Composer` under them.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Composer } from './Composer.ts'

/** Notes. */
export let Notes:
  & Part
  & Record<'Item' | 'Text' | 'Who' | 'When' | 'Children', Part> = block(
    'div',
    'Notes',
    {
      Item: 'div',
      Text: 'span',
      Who: 'span',
      When: 'span',
      Children: 'div',
    },
  )

/** What it is, in a line. */
export let description = 'Notes left on something: who left each, and when.'

/** A note is a line of its own; when is muted, and so is a done one. */
export let sheet = (c: Colors): Sheet => ({
  Notes_Children: { block: true, indent: 2 },
  Notes_Item: { block: true, spaced: true },
  Notes_Text: { block: true },
  'Notes_Item-done': { fg: c.muted },
  Notes_Who: { fg: c.who },
  Notes_When: { fg: c.muted },
})

let { Item, Text, Who, When, Children } = Notes

/** Two notes, one seen to, and the line a third is typed on. */
export let specimens = (): Specimen[] => [
  [
    'Notes, Item, Text, Who, When, Item-done',
    h(
      Notes,
      {},
      h(
        Item,
        {},
        h(Text, {}, 'status should be an enum'),
        h(Who, {}, 'Jeff'),
        h(When, {}, '5 minutes ago'),
      ),
      h(
        Item,
        { mod: 'done' },
        h(Text, {}, 'owner is never set'),
        h(Who, {}, 'S-45466'),
        h(When, {}, 'yesterday'),
      ),
    ),
  ],
  [
    'Notes, Children: a reply branch',
    h(
      Notes,
      {},
      h(Item, {}, 'Which option?'),
      h(
        Children,
        {},
        h(Item, {}, 'The first'),
        h(Children, {}, h(Item, {}, 'Agreed')),
      ),
    ),
  ],
  [
    'Notes, and a composer',
    h(
      Notes,
      {},
      h(
        Composer,
        { as: 'form' },
        h(Composer.Field, { value: '', placeholder: 'a note…' }),
        h(Composer.Send, { type: 'submit' }, 'note'),
      ),
    ),
  ],
]
