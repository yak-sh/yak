/**
 * The fields of a form drawn from a JSON Schema, controlled by the object the
 * schema describes: `value` in, `onChange(next)` out. A property is drawn by
 * its type: text, a choice (`enum`), yes or no, a number, a list of strings as
 * one per line, an object with properties as its own group, and anything else
 * as JSON. A field left empty takes its property out of the value.
 *
 * Words that don't read as their type yet (half-typed JSON, a number with a
 * letter in it) are kept in the value as the string typed, and the field says
 * so: the value shown beside the form is always what would be sent.
 *
 * ```ts
 * import { readAs, shapeOf } from '@yaks/ux/schema-fields'
 * import { equal } from '@yaks/testing'
 *
 * equal(shapeOf({ type: 'array', items: { type: 'string' } }), 'lines')
 * equal(shapeOf({ type: ['string', 'null'] }), 'text')
 * equal(shapeOf({ type: 'array', items: { type: 'object' } }), 'json')
 * equal(readAs('number', '2.5'), 2.5)
 * equal(readAs('json', '[1'), '[1')
 * ```
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type ReactElement,
  useState,
} from 'react'
import { Field, Form, Select } from '@yaks/ui/parts'

/** The words of a JSON Schema a form is drawn from. */
export type Schema = {
  type?: string | string[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  enum?: unknown[]
  anyOf?: Schema[]
  oneOf?: Schema[]
  description?: string
}

/** How a property is filled in. `loose` takes a string or JSON. */
export type Shape =
  | 'text'
  | 'lines'
  | 'choice'
  | 'flag'
  | 'number'
  | 'group'
  | 'loose'
  | 'json'

// The types a schema admits, null aside.
let typesOf = (s: Schema): string[] => {
  let said = s.type ?? (s.anyOf ?? s.oneOf)?.flatMap(typesOf) ??
    (s.properties ? 'object' : [])
  return [...new Set([said].flat())].filter((t) => t != 'null')
}

/** The shape of the field a property's schema asks for. */
export let shapeOf = (s: Schema): Shape => {
  if (s.enum) return 'choice'
  let types = typesOf(s)
  if (types.length != 1) return types.includes('string') ? 'loose' : 'json'
  let [type] = types
  if (type == 'string') return 'text'
  if (type == 'boolean') return 'flag'
  if (type == 'number' || type == 'integer') return 'number'
  if (type == 'object' && s.properties) return 'group'
  let of = s.items && typesOf(s.items)
  return type == 'array' && of?.length == 1 && of[0] == 'string'
    ? 'lines'
    : 'json'
}

let parsed = (text: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return
  }
}

/** What typed words are in a property of this shape; undefined for none. */
export let readAs = (shape: Shape, text: string): unknown => {
  if (shape == 'lines') {
    let lines = text.split('\n').filter((line) => line != '')
    return lines.length ? lines : undefined
  }
  if (text == '') return
  if (shape == 'number') {
    let n = Number(text)
    return text.trim() && Number.isFinite(n) ? n : text
  }
  if (shape == 'json' || shape == 'loose' && /^\s*[[{]/.test(text)) {
    let read = parsed(text)
    return read ? read.value : text
  }
  return text
}

// A value as its field holds it.
let written = (shape: Shape, value: unknown): string => {
  if (value === undefined) return ''
  if (typeof value == 'string' && (shape != 'json' || !parsed(value))) {
    return value
  }
  if (shape == 'lines' && Array.isArray(value)) return value.join('\n')
  return JSON.stringify(value, null, 2)
}

let doubt = (shape: Shape, value: unknown) =>
  typeof value != 'string'
    ? null
    : shape == 'number'
    ? 'Not a number. The words are sent as a string.'
    : shape == 'json' && !parsed(value)
    ? 'Not JSON yet. The words are sent as a string.'
    : null

type Control = {
  id: string
  shape: Shape
  schema: Schema
  value: unknown
  disabled?: boolean
  onChange: (value: unknown) => void
}

// A typed field keeps the words as typed while they still read as its value,
// so `1.` or a new line isn't rewritten under the caret.
let Typed = (
  { id, shape, value, disabled, onChange }: Control,
): ReactElement => {
  let [held, setHeld] = useState<{ text: string; value: string }>()
  let now = JSON.stringify(value) ?? ''
  let text = held?.value == now ? held.text : written(shape, value)
  let said = doubt(shape, value)
  let props = {
    id,
    lines: shape != 'number',
    inputMode: shape == 'number' ? 'decimal' : undefined,
    placeholder: {
      text: 'Text',
      lines: 'One per line',
      number: 'Number',
      loose: 'Text or JSON',
      json: 'JSON',
    }[shape as 'text'],
    autoCapitalize: 'off',
    spellCheck: shape == 'text',
    value: text,
    disabled,
    onInput: (
      { currentTarget }: { currentTarget: { value: string } },
    ) => {
      let next = readAs(shape, currentTarget.value)
      setHeld({ text: currentTarget.value, value: JSON.stringify(next) ?? '' })
      onChange(next)
    },
  }
  return h(
    Fragment,
    null,
    h(Field, props as unknown as Parameters<typeof Field>[0]),
    said ? h(Form.Hint, { role: 'status' }, said) : null,
  )
}

// A choice among the values a property may take. A value outside them (typed
// into the JSON) is listed too, so the field never shows another.
let Choice = (
  { id, shape, schema, value, disabled, onChange }: Control,
): ReactElement => {
  let choices: unknown[] = shape == 'flag' ? [true, false] : schema.enum ?? []
  let all = value === undefined || choices.includes(value)
    ? choices
    : [...choices, value]
  let said = (v: unknown) => typeof v == 'string' ? v : JSON.stringify(v)
  return h(
    Select,
    {
      id,
      disabled,
      value: value === undefined ? '' : String(all.indexOf(value)),
      onChange: (
        { currentTarget }: { currentTarget: { value: string } },
      ) =>
        onChange(
          currentTarget.value == '' ? undefined : all[+currentTarget.value],
        ),
    },
    h('option', { value: '' }, 'Not set'),
    all.map((v, i) => h('option', { key: i, value: String(i) }, said(v))),
  )
}

export type SchemaFieldsProps = {
  /** unique on the page: every control's id starts with it */
  at: string
  schema: Schema
  value: Readonly<Record<string, unknown>>
  disabled?: boolean
  onChange: (value: Record<string, unknown>) => void
}

let object = (v: unknown): Record<string, unknown> =>
  v && typeof v == 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : {}

/** One `Form.Field` for each property, required ones first, drawn as
 * children of the caller's `Form`. */
export let SchemaFields = (
  { at, schema, value, disabled, onChange }: SchemaFieldsProps,
): ReactElement => {
  let needed = new Set(schema.required)
  let entries = Object.entries(schema.properties ?? {})
  let ordered = [
    ...entries.filter(([name]) => needed.has(name)),
    ...entries.filter(([name]) => !needed.has(name)),
  ]
  let set = (name: string, next: unknown) => {
    let all = { ...value }
    if (next === undefined) delete all[name]
    else all[name] = next
    onChange(all)
  }
  return h(
    Fragment,
    null,
    ordered.map(([name, s]) => {
      let id = `${at}-${name}`
      let shape = shapeOf(s)
      let group = shape == 'group'
      let control = group
        ? h(SchemaFields, {
          at: id,
          schema: s,
          value: object(value[name]),
          disabled,
          onChange: (next) =>
            set(name, Object.keys(next).length ? next : undefined),
        })
        : h(shape == 'choice' || shape == 'flag' ? Choice : Typed, {
          id,
          shape,
          schema: s,
          value: value[name],
          disabled,
          onChange: (next: unknown) => set(name, next),
        })
      return h(
        Form.Field,
        { key: name, ...group ? { as: 'fieldset' } : {} },
        h(
          Form.Label,
          group ? { as: 'legend' } : { htmlFor: id },
          name,
          needed.has(name)
            ? null
            : [' ', h(Form.Optional, { key: 'o' }, '(optional)')],
        ),
        control,
        s.description ? h(Form.Hint, null, s.description) : null,
      )
    }),
  )
}
