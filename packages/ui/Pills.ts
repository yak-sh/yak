/**
 * Pills: the one pill the kit draws, whether it is a choice or something
 * chosen. `<Pills><Pills.Item><Pills.Input type='radio' …/>Editor
 * </Pills.Item>…</Pills>` is a few choices side by side, each pill the label
 * of its radio, or of its check box where more than one may be chosen; the
 * input stays unseen but kept, so the keyboard and a form still have it, and
 * the chosen pill is lit. What the choice is called is the caller's, as a
 * fieldset's legend (`Form.Field as='fieldset'`). `Pills.Item-on` lights a
 * pill drawn without an input.
 *
 * A pill for something chosen (a recipient, a file to send) holds its words
 * and a `Pills.Remove`, an icon button that takes it back, given the `label`
 * it says. `Pills-field` is a field holding such pills before the words
 * being typed (a `Field` with `mod='bare'`), wrapping with them, so adding
 * one never moves the field; what typing, choosing and Backspace do is
 * @yaks/ux's `TokenPicker`.
 *
 * @module
 */

import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import { Field } from './Field.ts'
import { IconButton } from './IconButton.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import x from 'lucide/dist/esm/icons/x.mjs'

// A pill is a flat surface, so a skin's edge (pencil's line) draws it, and
// it is the label of its input.
let Pill: Part = (p: Props) => h(Surface, { ...p, as: p.as ?? 'label' })

// Taking a pill back: a cross, saying what it takes back where it is
// pointed at or focused.
let Remove: Part = ({ label, ...p }: Props & { label?: string }) =>
  h(IconButton, {
    ...p,
    of: x,
    label: label ?? (p['aria-label'] as string | undefined) ?? 'Remove',
  })

/** A row of pills, one or more of them chosen. */
export let Pills: Part & Record<'Item' | 'Input' | 'Remove', Part> = block(
  'div',
  'Pills',
  { Item: Pill, Input: 'input', Remove },
)

/** What it is, in a line. */
export let description =
  'Pills: a few choices side by side, or what was chosen, each one taken back.'

/** Pills a space apart; the chosen one bold in the accent; a field's pills
 * before what is typed on its line. */
export let sheet = (c: Colors): Sheet => ({
  Pills: { spaced: true },
  'Pills-field': { spaced: true },
  Pills_Item: { fg: c.muted, spaced: true },
  'Pills_Item-on': { fg: c.accent, bold: true },
  Pills_Remove: { fg: c.muted },
})

let pill = (name: string, value: string, label: string, checked = false) =>
  h(
    Pills.Item,
    { key: value },
    h(Pills.Input, { type: 'radio', name, value, defaultChecked: checked }),
    label,
  )

let chosen = (name: string) =>
  h(
    Pills.Item,
    { key: name, as: 'span' },
    name,
    h(Pills.Remove, { label: `Remove ${name}` }),
  )

/** Three roles, one chosen; check boxes, two chosen; what was chosen, each
 * with its cross; and a field holding them. */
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
  ['Pills, Remove', h(Pills, {}, chosen('Erik Peterson'), chosen('notes.pdf'))],
  [
    'Pills-field',
    h(
      Pills,
      { mod: 'field' },
      chosen('Erik Peterson'),
      chosen('ana@example.com'),
      h(Field, {
        mod: 'bare',
        'aria-label': 'Recipients',
        placeholder: 'Find a person or enter an email',
        value: '',
      }),
    ),
  ],
]
