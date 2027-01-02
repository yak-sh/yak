/**
 * A form: each `Form.Field` its `Label` over its control over its `Hint`, on
 * one left edge and one width, and what sends it at the end, in
 * `Form.Actions`. A field never trails a sentence: what explains it is its
 * hint, under it. A label says a field may be left empty in a
 * `Form.Optional` beside its words. `Form.Row` lays fields that belong
 * together (a first and last name) side by side, one column on a phone.
 * `Form.Line` keeps one field and the
 * button that sends it on one line while they fit. A value nobody may change
 * here (JSON Schema's `readOnly`) is `Form.Value`, its words where a control
 * would be, under a label that is no `label` for: `Form.Value-none` says
 * there is none. `Form.Trap` holds a field people never see, which only a
 * bot fills in. A few choices are `Pills` in a `Form.Field as='fieldset'`
 * under a `Form.Label as='legend'`. A `More` in `Form.Actions` (a note to
 * add) takes the row beside the button that sends, and the whole row once
 * opened. What sending does is the caller's.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import {
  block,
  type DrawBlock,
  drawBlock,
  type Part,
  type Props,
} from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { drawNativeInput, Field } from './Field.ts'
import { More } from './More.ts'
import { Pills } from './Pills.ts'

let tags = {
  Field: 'div',
  Label: 'label',
  Optional: 'span',
  Hint: 'p',
  Value: 'p',
  Row: 'div',
  Line: 'div',
  Actions: 'div',
  Trap: 'div',
}

/** A form. */
export let Form:
  & Part
  & Record<keyof typeof tags, Part>
  & { Hidden: FunctionComponent<Props & { name: string }> } = Object.assign(
    block('form', 'Form', tags),
    {
      Hidden: ({ type: _, ...p }: Props & { name: string }) =>
        drawNativeInput(h, { type: 'hidden', ...p }),
    },
  )

/** The same form parts for a host that builds DOM nodes directly. */
export let drawFormParts: DrawBlock<keyof typeof tags> = drawBlock(
  'form',
  'Form',
  tags,
)

/** What it is, in a line. */
export let description =
  'A form: each field its label over it and its hint under it, then its send.'

/** Each field is lines of its own, a blank line after it; what describes it
 * is muted. */
export let sheet = (c: Colors): Sheet => ({
  Form_Field: { block: true, gap: true },
  Form_Label: { fg: c.text, bold: true, block: true },
  Form_Optional: { fg: c.muted },
  Form_Hint: { fg: c.muted },
  Form_Value: { fg: c.text, wrap: true },
  'Form_Value-none': { fg: c.dim },
  Form_Row: { spaced: true },
  Form_Line: { spaced: true },
  Form_Actions: { spaced: true },
  Form_Trap: { hidden: true },
})

/** On a phone: one column, a field's line and the buttons wrapping. */
export let native = (c: Colors): Native => ({
  Form: { flexDirection: 'column', alignItems: 'stretch', gap: 14 },
  Form_Field: { gap: 6 },
  Form_Label: { color: c.text, fontSize: 15, fontWeight: '600' },
  Form_Optional: { color: c.muted, fontWeight: '400' },
  Form_Hint: { color: c.muted, fontSize: 14 },
  Form_Row: { gap: 14 },
  Form_Line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  Form_Actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  Form_Trap: { display: 'none' },
})

let { Label, Optional, Hint, Value, Row, Line, Actions } = Form

/** A form of two fields, one optional and one on a line with its button, and
 * a value the form shows but does not change; a first and last name side by
 * side; and a choice of pills with a note folded beside its send. */
export let specimens = (): Specimen[] => [
  [
    'Form, Field, Label, Optional, Hint, Line, Actions, Trap',
    h(
      Form,
      { onSubmit: (e: Event) => e.preventDefault() },
      h(Form.Trap, { 'aria-hidden': true }, h('input', { tabIndex: -1 })),
      h(
        Form.Field,
        {},
        h(Label, { for: 'form-service' }, 'Service'),
        h(Field, { id: 'form-service', value: '', placeholder: 'Weather API' }),
        h(Hint, {}, 'The name the key is kept under.'),
      ),
      h(
        Form.Field,
        {},
        h(
          Label,
          { for: 'form-note' },
          'How to get the key ',
          h(Optional, {}, '(optional)'),
        ),
        h(Field, {
          id: 'form-note',
          placeholder: 'Describe what this key is used for…',
          lines: true,
          value: '',
        }),
      ),
      h(
        Form.Field,
        {},
        h(Label, { as: 'span' }, 'Slug'),
        h(Value, {}, 'weather-api'),
        h(Hint, {}, 'Made from the service, so it is not typed here.'),
      ),
      h(
        Form.Field,
        {},
        h(Label, { as: 'span' }, 'Last used'),
        h(Value, { mod: 'none' }, 'None'),
      ),
      h(
        Form.Field,
        {},
        h(Label, { for: 'form-tag' }, 'Tag'),
        h(
          Line,
          {},
          h(Field, {
            id: 'form-tag',
            placeholder: 'e.g. weather',
            value: 'weather',
          }),
          h(Button, { type: 'button' }, 'add'),
        ),
      ),
      h(Actions, {}, h(Button, { type: 'submit', mod: 'go' }, 'Save key')),
    ),
  ],
  [
    'Form, Row',
    h(
      Form,
      { onSubmit: (e: Event) => e.preventDefault() },
      h(
        Row,
        {},
        h(
          Form.Field,
          {},
          h(Label, { for: 'form-first' }, 'First name'),
          h(Field, {
            id: 'form-first',
            placeholder: 'Type your answer…',
            value: 'Ada',
            autoComplete: 'given-name',
          }),
        ),
        h(
          Form.Field,
          {},
          h(Label, { for: 'form-last' }, 'Last name'),
          h(Field, {
            id: 'form-last',
            placeholder: 'Type your answer…',
            value: 'Lovelace',
            autoComplete: 'family-name',
          }),
        ),
      ),
      h(Actions, {}, h(Button, { type: 'submit', mod: 'go' }, 'Send')),
    ),
  ],
  [
    'Form, Field as fieldset, Pills, Actions holding More',
    h(
      Form,
      { onSubmit: (e: Event) => e.preventDefault() },
      h(
        Form.Field,
        { as: 'fieldset' },
        h(Label, { as: 'legend' }, 'Role'),
        h(
          Pills,
          {},
          ['Editor', 'Viewer', 'Owner'].map((role, i) =>
            h(
              Pills.Item,
              { key: role },
              h(Pills.Input, {
                type: 'radio',
                name: 'form-role',
                value: role,
                defaultChecked: !i,
              }),
              role,
            )
          ),
        ),
        h(Hint, {}, 'Uses and changes every app.'),
      ),
      h(
        Actions,
        {},
        h(
          More,
          {},
          h(More.Summary, {}, 'Add a note'),
          h(
            More.Body,
            {},
            h(Field, {
              lines: true,
              'aria-label': 'A note',
              placeholder: 'Tell them why…',
              value: '',
            }),
          ),
        ),
        h(Button, { type: 'submit', mod: 'go' }, 'Send invitation'),
      ),
    ),
  ],
]
