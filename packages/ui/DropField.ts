/**
 * A field for a value a person has as words or as a file: paste it, choose
 * its file, or drop the file on it. `wants` says what the form is given. For
 * `text`, the default, the file's text goes in the field as if it were pasted,
 * and the field then shows the file's name in place of the words. For `file`
 * it is the kit's file field (./Drop.ts `FileDrop`), and the form sends the
 * file itself.
 *
 * A `secret` value is masked and marked `data-sensitive`. It is a textarea
 * all the same, since a password box drops the line breaks a key file has.
 * `fills` is the name the file is expected to have, such as
 * `AuthKey_{key_id}.p8`, where `{key_id}` is the form's field of that name,
 * filled from the file's name while it is empty.
 *
 * This is how it looks. Reading the file is @yaks/ux/drop-field's, and the
 * drop, the paste of a file and the list of what is chosen are
 * ./drop-browser.ts's, as for every drop zone.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { block, el, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { Drop, FileDrop } from './Drop.ts'
import { Field, type FieldProps } from './Field.ts'

let Base = block(Drop, 'DropField', {
  Zone: Drop.Zone,
  Pick: 'label',
  Or: 'span',
})
let Value: FunctionComponent<FieldProps> = el(Field, 'DropField_Value')

/** What the field takes besides its input's own props. */
export type DropFieldProps = Props & {
  /** what the form is given: the file's text, or the file */
  wants?: 'text' | 'file'
  /** masked, and never shown back */
  secret?: boolean
  /** the most bytes the file may be */
  size?: number
  /** the kinds of file the chooser offers */
  accept?: string
  /** the file's expected name, its `{name}` parts filling other fields */
  fills?: string
  placeholder?: string
}

// The field's parts as drawn, and for the guide what is chosen, what was
// said and whether a file is held over it.
type Shown = { over?: boolean; chosen?: string; said?: string }

let drawn = (
  {
    wants: _,
    secret,
    size,
    accept,
    fills,
    placeholder = 'Paste it here',
    className,
    class: named,
    mod,
    ...input
  }: DropFieldProps,
  { over, chosen, said }: Shown = {},
) =>
  h(
    Base,
    {
      className,
      class: named,
      mod,
      // A page drawn again leaves the field as the person has it.
      ...input.id ? { id: `${input.id}-drop`, 'data-kept': '' } : {},
    },
    h(
      Base.Zone,
      { as: 'div', className: over ? 'Drop_Zone-over' : undefined },
      h(Value, {
        ...input,
        lines: true,
        placeholder,
        ...secret
          ? {
            mod: 'secret',
            'data-sensitive': '',
            autoComplete: 'off',
            autoCapitalize: 'off',
            spellCheck: false,
          }
          : {},
      }),
      h(
        Base.Pick,
        {},
        h(Drop.File, {
          type: 'file',
          accept,
          disabled: input.disabled,
          'data-size': size,
          'data-fills': fills,
        }),
        h(Drop.Choose, {}, 'Choose a file'),
        h(Base.Or, {}, ' or drop it here'),
      ),
      h(
        Drop.Chosen,
        { 'aria-live': 'polite' },
        chosen
          ? h(
            Drop.Item,
            {},
            h(Drop.Name, {}, chosen),
            h(Drop.Size, {}, '257 B'),
            h(
              Button,
              { type: 'button', 'aria-label': `Remove ${chosen}` },
              'Remove',
            ),
          )
          : null,
      ),
    ),
    h(Drop.Said, { role: 'status' }, said),
  )

/** A field that takes a value pasted, chosen as a file or dropped on it. */
export let DropField: FunctionComponent<DropFieldProps> & {
  Zone: Part
  Pick: Part
  Or: Part
} = Object.assign(
  (props: DropFieldProps) => {
    if (props.wants != 'file') return drawn(props)
    let { wants: _, secret: _s, fills: _f, placeholder: _p, ...file } = props
    return h(FileDrop, file)
  },
  { Zone: Base.Zone, Pick: Base.Pick, Or: Base.Or },
)

/** What it is, in a line. */
export let description =
  'A field that takes a value pasted, chosen as a file or dropped on it.'

/** A terminal has no chooser and nothing to drop, so there it is the field
 * to paste in. */
export let sheet = (_: Colors): Sheet => ({
  DropField_Zone: { block: true },
  DropField_Pick: { hidden: true },
})

/** Empty, held over, holding a file, holding pasted words, refused, and
 * giving the file itself. */
export let specimens = (): Specimen[] => {
  let key = { secret: true, 'aria-label': 'Private key' }
  return [
    ['DropField, Zone, Pick, Or', h(DropField, key)],
    ['DropField, a file held over it', drawn(key, { over: true })],
    [
      'DropField, holding a file',
      drawn(key, { chosen: 'AuthKey_2X9R4HXF34.p8' }),
    ],
    [
      'DropField, holding pasted text',
      h(DropField, {
        ...key,
        defaultValue: '-----BEGIN PRIVATE KEY-----\nexample\n' +
          '-----END PRIVATE KEY-----',
      }),
    ],
    [
      'DropField, a file refused',
      drawn(key, { said: 'holiday.jpg isn’t text, so it was left out.' }),
    ],
    [
      'DropField, text in the open',
      h(DropField, {
        placeholder: 'Paste rows from a spreadsheet',
        'aria-label': 'Guests',
      }),
    ],
    [
      'DropField, wanting the file',
      h(DropField, { wants: 'file', 'aria-label': 'A photo' }),
    ],
  ]
}
