/**
 * A few choices side by side, each a pill: `<Pills><Pills.Item>
 * <Pills.Input type='radio' …/>Editor</Pills.Item>…</Pills>`. Each pill is
 * the label of its radio, or of its check box where more than one may be
 * chosen; the input stays unseen but kept, so the keyboard and a form still
 * have it, and the chosen pill is lit. What the choice is called is the
 * caller's, as a fieldset's legend (`Form.Field as='fieldset'`).
 * `Pills.Item-on` lights a pill drawn without an input.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

// A pill is a flat surface, so a skin's edge (pencil's line) draws it, and
// it is the label of its input.
let Pill: Part = (p: Props) => h(Surface, { ...p, as: p.as ?? 'label' })

/** A row of pills, one or more of them chosen. */
export let Pills: Part & Record<'Item' | 'Input', Part> = block(
  'div',
  'Pills',
  { Item: Pill, Input: 'input' },
)

/** What it is, in a line. */
export let description = 'A few choices side by side, the chosen one lit.'

/** Pills a space apart; the chosen one bold in the accent. */
export let sheet = (c: Colors): Sheet => ({
  Pills: { spaced: true },
  Pills_Item: { fg: c.muted, spaced: true },
  'Pills_Item-on': { fg: c.accent, bold: true },
})

let pill = (name: string, value: string, label: string, checked = false) =>
  h(
    Pills.Item,
    { key: value },
    h(Pills.Input, { type: 'radio', name, value, defaultChecked: checked }),
    label,
  )

/** Three roles, one chosen; and check boxes, two chosen. */
export let specimens = (): Specimen[] => [
  [
    'Pills, Item, Input radio',
    h(
      Pills,
      {},
      pill('pills-role', 'editor', 'Editor', true),
      pill('pills-role', 'viewer', 'Viewer'),
      pill('pills-role', 'owner', 'Owner'),
    ),
  ],
  [
    'Pills, Input checkbox, Item-on',
    h(
      Pills,
      {},
      ['Cook', 'Taster', 'Shopper'].map((role, i) =>
        h(
          Pills.Item,
          { key: role },
          h(Pills.Input, {
            type: 'checkbox',
            name: 'pills-roles',
            value: role,
            defaultChecked: i < 2,
          }),
          role,
        )
      ),
      h(Pills.Item, { as: 'span', mod: 'on' }, 'Drawn on'),
    ),
  ],
]
