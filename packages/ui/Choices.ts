/**
 * A list of choices, one to a row, one of them picked. Use `Choices.List`
 * with `mod="inline"` directly on an existing surface, or wrap it in
 * `Choices` to raise it. Each `Choices.Item` holds its `Text` and,
 * after it, a `Note` saying what it is. An optional `Subtitle` runs below
 * both on its own line. A `Rule` separates groups. Set `mod="code"` on the
 * list or its surface for the code face. The caller chooses which item is
 * active, what happens on selection and where the list floats. A choice a
 * form sends is an `Item` as a `label` holding its radio: it is lit while
 * its radio is checked, and the form sends the radio's value.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part } from './el.ts'
import { marked } from './Match.ts'
import { Identity } from './Identity.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

/** A list of choices. */
export let Choices:
  & Part
  & Record<'List' | 'Item' | 'Text' | 'Note' | 'Subtitle' | 'Rule', Part> =
    block(
      Surface.Raised,
      'Choices',
      {
        List: 'div',
        Item: 'div',
        Text: 'span',
        Note: 'span',
        Subtitle: 'span',
        Rule: 'hr',
      },
    )

/** What it is, in a line. */
export let description = 'A list of choices, one to a row, one of them picked.'

/** A choice is a row of its own, its word and note a space apart; the one
 * under the pointer is raised a little, the picked one more. */
export let sheet = (c: Colors): Sheet => ({
  Choices_List: { col: true },
  Choices_Rule: { fg: c.border2 },
  Choices_Item: { block: true, spaced: true },
  'Choices_Item-hover': { bg: c.surface },
  'Choices_Item-on': { bg: c.card, bold: true },
  Choices_Note: { fg: c.muted },
  Choices_Subtitle: { block: true, fg: c.muted, bold: false, ellipsis: true },
})

let { List, Item, Text, Note, Subtitle } = Choices

let choice = (text: string, note: string, mod?: string, subtitle?: ReactNode) =>
  h(
    Item,
    { key: text, mod },
    h(Text, {}, text),
    h(Note, {}, note),
    subtitle && h(Subtitle, {}, subtitle),
  )

// A choice a form sends: its radio, its avatar and its name.
let radio = (name: string, note: string, checked = false) =>
  h(
    Item,
    { key: name, as: 'label' },
    h('input', {
      type: 'radio',
      name: 'choices-space',
      defaultChecked: checked,
    }),
    h(Identity.Avatar, { mod: 'small', 'aria-hidden': 'true' }, name[0]),
    h(Text, {}, name),
    h(Note, {}, note),
  )

/** Inline search results and floating suggestions for people and code, and
 * radios a form sends. */
export let specimens = (): Specimen[] => [
  [
    'Choices, radios a form sends',
    h(
      Choices,
      {},
      h(
        List,
        {},
        radio('Loved First', 'Yours', true),
        radio('Oak Studio', 'Member'),
        radio('Community Fund', 'Ada Lovelace’s'),
      ),
    ),
  ],
  [
    'Choices.List inline',
    h(
      List,
      { mod: 'inline' },
      choice('Garden planner', 'App', 'on', 'Garden'),
      choice('All updates', 'Page', undefined, 'Your account'),
      choice('Elihu', 'Operator', undefined, 'Garden'),
      h(Choices.Rule, { 'aria-hidden': true }),
      choice(
        'Which plants should move to the south side of the garden next spring?',
        'Conversation',
        undefined,
        marked(
          'Move the \x01tomatoes\x02 next to the fence for more sunlight.',
        ),
      ),
      choice('Schedule the first planting', 'Task'),
    ),
  ],
  [
    'Choices.List inline code',
    h(
      List,
      { mod: ['inline', 'code'] },
      choice('task_new', 'Create a task', 'on'),
      choice('task_list', 'List tasks'),
    ),
  ],
  [
    'Choices, List, Item-on, Item-hover, Text, Note',
    h(
      Choices,
      {},
      h(
        List,
        {},
        choice('Dave Peterson', '@52peterson', 'on'),
        choice('Sam Rivera', '@samrivera'),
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
