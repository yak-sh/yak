/** The viewport's pending changes and the fields they came from. */
import { createElement as h } from 'react'
import type { Sheet } from './sheet.ts'
import { block, type Part } from './el.ts'
import { Button } from './Button.ts'
import { Field } from './Field.ts'
import { Form } from './Form.ts'
import { ErrorNotice } from './ErrorNotice.ts'
import { Surface, tagged } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

let Failed: Part = ({ children, inline, ...props }) =>
  inline
    ? h(
      ErrorNotice.Slot,
      { ...props, mod: 'reserved' },
      h(ErrorNotice, null, children),
    )
    : h(ErrorNotice, props, children)

/** One fixed bar, raised over the page, with a changed field's mark beside
 * its label. */
export let Save:
  & Part
  & Record<'Count' | 'Actions' | 'Field' | 'Label' | 'Mark' | 'Notice', Part> =
    block(
      tagged(Surface.Raised, 'aside'),
      'Save',
      {
        Count: 'span',
        Actions: 'div',
        Field: 'div',
        Label: 'span',
        Mark: 'span',
        Notice: Failed,
      },
    )

export let description = 'Pending changes, saved or discarded together.'

export let sheet = (c: Colors): Sheet => ({
  Save: { block: true, spaced: true, bg: c.surface },
  Save_Count: { fg: c.text },
  Save_Actions: { spaced: true },
  Save_Mark: { fg: c.accent },
  Save_Notice: { fg: c.negative },
  'Save-done': { fg: c.positive },
})

export let specimens = (): Specimen[] => [[
  'Two changes, ready to save',
  h(
    Save,
    { mod: 'sample' },
    h(Save.Count, {}, '2 changes'),
    h(
      Save.Actions,
      {},
      h(Button, { type: 'button', mod: 'quiet' }, 'Discard'),
      h(Button, { type: 'button', mod: 'go' }, 'Save'),
    ),
  ),
], [
  'Save beside a field in a dialog',
  // A dialog's form, so Enter in the example sends nothing.
  h(
    Form,
    { method: 'dialog' },
    h(
      Form.Line,
      null,
      h(Field, {
        'aria-label': 'Key',
        type: 'password',
        placeholder: '••••••••',
      }),
      h(
        Save,
        { mod: 'inline' },
        h(Save.Actions, null, h(Button, { type: 'button', mod: 'go' }, 'Save')),
      ),
    ),
  ),
], [
  'A changed field',
  h(
    Save.Field,
    { as: Form.Field, mod: 'changed' },
    h(Save.Label, { as: Form.Label, for: 'save-name' }, 'Name'),
    h(Field, {
      id: 'save-name',
      placeholder: 'e.g. My workspace',
      value: 'A changed name',
    }),
  ),
], [
  'A save that worked, before it fades',
  h(Save, { mod: ['sample', 'done'] }, h(Save.Count, {}, 'Saved')),
], [
  'A failed save keeps its changes',
  h(
    Save,
    { mod: 'sample' },
    h(Save.Count, {}, '1 change'),
    h(Save.Notice, null, 'Your changes could not be saved. Try again.'),
  ),
]]
