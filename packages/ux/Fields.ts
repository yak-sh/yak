/** Controlled fields and repeat groups, composed from the UI kit's controls,
 * drawn as children of the caller's `Form`, which spaces them. The caller
 * supplies visible fields, values and validation feedback. @module */
import { createElement as h, Fragment, type JSX, type ReactNode } from 'react'
import {
  Button,
  Card,
  Check,
  Field,
  Form,
  Notice,
  Select,
  Stack,
} from '@yaks/ui/parts'
import { named, type Path, valueAt, type Values } from './field-values.ts'

/** One visible input, or a repeat group containing visible inputs per entry. */
export type FieldSpec = {
  path: Path
  label: string
  kind: 'text' | 'lines' | 'choice' | 'check' | 'file' | 'repeat'
  required?: boolean
  hint?: string
  placeholder?: string
  options?: readonly string[]
  multiple?: boolean
  type?: string
  autocomplete?: string
  inputMode?: string
  entries?: FieldSpec[][]
  blank?: Values
  /** on the line of the field before it, in one `Form.Row` */
  beside?: boolean
}

/** Values and feedback are supplied by the caller; edits name their path. */
export type FieldsProps = {
  at: string
  fields: FieldSpec[]
  values: Values
  disabled?: boolean
  /** Preserve the path of a file answer while its bytes are in transit. */
  uploading?: (path: Path) => boolean
  owed?: ReadonlySet<string>
  onChange: (path: Path, value: unknown) => void
  onFile?: (path: Path, chosen: File) => void
}

/** Fields in runs: each `beside` field joins the run before it. */
let rowsOf = (fields: readonly FieldSpec[]): FieldSpec[][] =>
  fields.reduce<FieldSpec[][]>(
    (rows, f) =>
      f.beside && rows.length
        ? [...rows.slice(0, -1), [...rows.at(-1)!, f]]
        : [...rows, [f]],
    [],
  )

let idOf = (at: string, path: Path) =>
  `field-${at}-${named(path)}`.replace(/[^\w.-]/g, '-')
let LISTED = 6

/** Renders typed controls, choice lists and repeat groups. */
export let Fields = (
  {
    at,
    fields,
    values,
    disabled,
    uploading,
    owed = new Set(),
    onChange,
    onFile,
  }: FieldsProps,
): JSX.Element => {
  let set = (path: Path, value: unknown) => !disabled && onChange(path, value)
  let file = (path: Path, chosen: File) => onFile?.(path, chosen)
  let label = (a: FieldSpec, as?: string) => {
    let q = a
    return h(
      Form.Label,
      as
        ? { as, id: `${idOf(at, a.path)}-label` }
        : { htmlFor: idOf(at, a.path) },
      q.label,
      q.required || q.kind == 'check'
        ? null
        : [' ', h(Form.Optional, { key: 'optional' }, '(optional)')],
    )
  }
  let after = (a: FieldSpec): ReactNode => [
    a.hint ? h(Form.Hint, { key: 'hint' }, a.hint) : null,
    owed.has(named(a.path))
      ? h(
        Notice,
        { key: 'missing', mod: 'negative' },
        'This one needs an answer.',
      )
      : null,
  ]

  let draw = (a: FieldSpec): JSX.Element => {
    let q = a, path = a.path, name = named(path)
    let id = idOf(at, path), value = valueAt(values, path)
    let text = typeof value == 'string' ? value : ''
    switch (q.kind) {
      case 'repeat': {
        let entries = a.entries ?? []
        let least = q.required ? 1 : 0
        let cards = entries.map((asked, i) => {
          let title = `${q.label} ${i + 1}`
          return h(
            Card,
            {
              key: `${name}.${i}`,
              role: 'group',
              'aria-label': title,
              title,
              titleAs: 'h3',
              actions: entries.length > least
                ? h(Card.Action, {
                  type: 'button',
                  disabled: disabled || uploading?.(path),
                  onClick: () =>
                    set(path, (value as Values[]).filter((_, j) => j != i)),
                }, 'Remove')
                : null,
            },
            laid(asked),
          )
        })
        return h(
          Form.Field,
          { key: name, role: 'group', 'aria-labelledby': `${id}-label` },
          label(a, 'span'),
          cards.length ? h(Stack, null, cards) : null,
          h(
            Form.Actions,
            {},
            h(Button, {
              type: 'button',
              disabled,
              onClick: () =>
                set(path, [
                  ...(Array.isArray(value) ? value : []),
                  a.blank ?? {},
                ]),
            }, entries.length ? 'Add another' : 'Add'),
          ),
          after(a),
        )
      }
      case 'choice': {
        let many = q.multiple
        let choices = q.options ?? []
        let picked = many ? (Array.isArray(value) ? value as string[] : []) : []
        if (!many && choices.length > LISTED) {
          return h(
            Form.Field,
            { key: name },
            label(a),
            h(
              Select,
              {
                id,
                name,
                required: q.required,
                disabled,
                value: text,
                onChange: (
                  { currentTarget }: { currentTarget: { value: string } },
                ) => set(path, currentTarget.value || undefined),
              },
              h('option', { value: '' }, ''),
              choices.map((c) => h('option', { key: c, value: c }, c)),
            ),
            after(a),
          )
        }
        return h(
          Form.Field,
          { key: name, role: 'group', 'aria-labelledby': `${id}-label` },
          label(a, 'span'),
          choices.map((c) =>
            h(
              Check,
              { key: c },
              h(Check.Input, {
                type: many ? 'checkbox' : 'radio',
                name,
                value: c,
                required: !many && q.required,
                disabled,
                checked: many ? picked.includes(c) : value === c,
                onChange: () =>
                  set(
                    path,
                    !many
                      ? c
                      : picked.includes(c)
                      ? picked.filter((p) => p != c)
                      : choices.filter((x) => x == c || picked.includes(x)),
                  ),
              }),
              c,
            )
          ),
          after(a),
        )
      }
      case 'check':
        return h(
          Form.Field,
          { key: name },
          h(
            Check,
            {},
            h(Check.Input, {
              id,
              type: 'checkbox',
              name,
              value: 'true',
              required: q.required,
              disabled,
              checked: value === true,
              // Unchecked is no answer, so a required box must be checked.
              onChange: () => set(path, value === true ? undefined : true),
            }),
            q.label,
          ),
          after(a),
        )
      case 'file':
        return h(
          Form.Field,
          { key: name },
          label(a),
          h(Field, {
            id,
            name,
            type: 'file',
            required: q.required && !text,
            disabled: disabled || uploading?.(path),
            onChange: ({ currentTarget }: {
              currentTarget: { files?: ArrayLike<File> | null; value: string }
            }) => {
              let chosen = currentTarget.files?.[0]
              if (chosen) {
                currentTarget.value = ''
                void file(path, chosen)
              }
            },
          }),
          text ? h(Form.Value, {}, 'File uploaded.') : null,
          after(a),
        )
      default: {
        let { type } = q
        let lines = q.kind == 'lines'
        return h(
          Form.Field,
          { key: name },
          label(a),
          h(Field, {
            id,
            name,
            ...(!lines &&
                (type == 'date' || type == 'time' || type == 'datetime-local')
              ? { type }
              : {
                type,
                lines,
                placeholder: q.placeholder ??
                  (lines ? 'Write your response…' : 'Type your answer…'),
              }),
            required: q.required,
            disabled,
            value: text,
            autoComplete: q.autocomplete,
            inputMode: q.inputMode,
            onInput: (
              { currentTarget }: { currentTarget: { value: string } },
            ) => set(path, currentTarget.value || undefined),
          }),
          after(a),
        )
      }
    }
  }

  // A run of one is its field; a longer one shares a line.
  let laid = (fields: FieldSpec[]) =>
    rowsOf(fields).map((row) =>
      row.length == 1
        ? draw(row[0])
        : h(Form.Row, { key: `${named(row[0].path)}+` }, row.map(draw))
    )

  // Its fields are the form's own children, spaced by the form around them.
  return h(Fragment, null, laid(fields))
}
