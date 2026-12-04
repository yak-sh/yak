/**
 * A list of choices, one to a row, one of them picked: a raised surface
 * whose `Choices.List` scrolls, each `Choices.Item` holding its `Text` and,
 * after it, a `Note` saying what it is. Its words are in the body face;
 * `Choices-code` sets them in the code face, for a list of code. Which one is
 * picked, what taking one does and where the list floats are the caller's.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

/** A list of choices. */
export let Choices: Part & Record<'List' | 'Item' | 'Text' | 'Note', Part> =
  block(
    Surface.Raised,
    'Choices',
    { List: 'div', Item: 'div', Text: 'span', Note: 'span' },
  )

/** What it is, in a line. */
export let description = 'A list of choices, one to a row, one of them picked.'

/** A choice is a row of its own, its word and note a space apart; the one
 * under the pointer is raised a little, the picked one more. */
export let sheet = (c: Colors): Sheet => ({
  Choices_List: { col: true },
  Choices_Item: { block: true, spaced: true },
  'Choices_Item-hover': { bg: c.surface },
  'Choices_Item-on': { bg: c.card, bold: true },
  Choices_Note: { fg: c.muted },
})

let { List, Item, Text, Note } = Choices

let choice = (text: string, note: string, mod?: string) =>
  h(Item, { key: text, mod }, h(Text, {}, text), h(Note, {}, note))

/** People, the first picked, the last under the pointer; and code. */
export let specimens = (): Specimen[] => [
  [
    'Choices, List, Item-on, Item-hover, Text, Note',
    h(
      Choices,
      {},
      h(
        List,
        {},
        choice('Dave Peterson', '@52peterson', 'on'),
        choice('Erik Peterson', '@thecompanygardener'),
        choice('Jill Peterson', '@jill', 'hover'),
      ),
    ),
  ],
  [
    'Choices-code',
    h(
      Choices,
      { mod: 'code' },
      h(
        List,
        {},
        choice('.task', 'comp', 'on'),
        choice('.task.status', 'enum'),
        choice('.claim.session', 'ref'),
      ),
    ),
  ],
]
