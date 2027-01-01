/**
 * The box a key is pasted in, wherever a person is asked for one: a task
 * asking for a connection (`asks`), a connections page, a sign-in page. It is
 * plain markup for a server's page and a component for a live one, shared by
 * every host; what saving does is the host's (`save`), and a page writes
 * {@link pasted} through the graph, which seals the value out of the write.
 * The key is never prefilled, drawn back, or kept in the page's state.
 *
 * @module
 */
import {
  createElement as h,
  type JSX,
  type ReactNode as Kids,
  useState,
} from 'react'
import { Button, Field as Box, Form, Section } from '@yaks/ui'
import { DropField } from '@yaks/ux/drop-field'
import { type Field, fieldsOf, KEY, loginFields } from './field.ts'
import type { Pasted } from './paste.ts'

export { type Pasted, pasted } from './paste.ts'
export { type Field, fieldsOf, KEY, loginFields }

let labeled = (id: string, label: Kids, control: Kids, hint: Kids = '') =>
  h(
    Form.Field,
    null,
    h(Form.Label, { for: id }, label),
    control,
    hint ? h(Form.Hint, null, hint) : null,
  )

/** The box a key is pasted in and the button that saves it, one line under
 * its label; or, for a service that asks for several fields, a box for each
 * under its own label, masked unless the field is shown, and the button under
 * them. Each box shows what its field looks like, where the integration says,
 * and a row of dots where it does not. A field that comes as a file takes the
 * file too, pasted, chosen or dropped. {@link givenOf} reads what was typed. */
export let keyBox = (
  id: string,
  label: Kids,
  send: Kids,
  hint: Kids = '',
  fields: Field[] = [KEY],
): Kids => {
  let box = (at: string, name: string, f: Field) =>
    f.file != null
      ? h(DropField, {
        id: at,
        name,
        secret: !f.shown,
        // The other fields are posted as `key.<name>`.
        fills: f.file.replaceAll('{', '{key.'),
        placeholder: f.example || '••••••••',
        required: true,
      })
      : h(Box, {
        id: at,
        name,
        type: f.shown ? 'text' : 'password',
        placeholder: f.example ||
          (f.shown && f.name == 'username' ? f.label : '••••••••'),
        autocomplete: 'off',
        spellcheck: 'false',
        required: true,
      })
  if (fields.length == 1) {
    let [f] = fields
    let only = box(id, 'key', f)
    let field = labeled(
      id,
      f.label == KEY.label ? label : f.label,
      f.file == null ? h(Form.Line, null, only, send) : only,
      hint,
    )
    return f.file == null || !send
      ? field
      : [field, h(Form.Actions, null, send)]
  }
  return [
    ...fields.map((f) =>
      labeled(
        `${id}-${f.name}`,
        f.label,
        box(`${id}-${f.name}`, `key.${f.name}`, f),
      )
    ),
    send ? h(Form.Actions, null, send) : null,
    hint ? h(Form.Hint, null, hint) : null,
  ]
}

/** What a person typed into a {@link keyBox}, read from its form by name
 * (a posted `FormData`, or the boxes themselves): the one key, or each field
 * by name; or what the page says when one was left empty.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let form = new FormData()
 * form.set('key', ' k ')
 * assertEquals(givenOf(form, [{ name: 'key', label: 'Key' }]), { key: 'k' })
 * assertEquals(givenOf(new FormData(), [{ name: 'key', label: 'API key' }]), 'Enter the API key.')
 * ```
 */
export let givenOf = (
  form: { get: (name: string) => unknown },
  fields: Field[],
): Pasted | string => {
  // A form is sent with each line break as two characters.
  let at = (k: string) =>
    String(form.get(k) ?? '').replace(/\r\n?/g, '\n').trim()
  if (fields.length == 1) {
    return at('key')
      ? { key: at('key') }
      : `Enter the ${
        fields[0].label == 'Key' || fields[0].label == 'API key'
          ? 'API key'
          : fields[0].label.toLowerCase()
      }.`
  }
  let said = Object.fromEntries(
    fields.map((f) => [f.name, at(`key.${f.name}`)]),
  )
  let missing = fields.find((f) => !said[f.name])
  return missing ? `Fill in ${missing.label} first.` : { fields: said }
}

/** A connection a person is asked to paste a key for, as a live page draws
 * it: what it is for, how to get the key (`howTo`, drawn by the host), the
 * box, anything the host adds under it (`children`), and what came of
 * saving. A connection whose key the service refused (`refused`, its reason)
 * asks again; once it holds one (`held`) the service has not refused, only
 * what came of saving stays, and no box. `save`
 * keeps what was given and resolves once the write is answered; what the page
 * says after is its own. */
export let KeyForm = (
  { id, title, fields, held, refused, howTo, save, children }: {
    id: string
    title: Kids
    fields: Field[]
    /** whether the connection holds a key (@yaks/connections `holds`) */
    held: boolean
    /** the service's reason, where it refused the key held */
    refused?: string
    howTo?: Kids
    save: (given: Pasted) => Promise<unknown>
    /** more the host draws inside the form, under the box */
    children?: Kids
  },
): JSX.Element | null => {
  let [said, say] = useState('')
  let [busy, setBusy] = useState(false)
  let connected = held && refused == null
  if (connected && !said) return null
  let submit = async (ev: Event) => {
    ev.preventDefault()
    let form = ev.currentTarget as HTMLFormElement
    let given = givenOf({
      get: (name) =>
        form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value,
    }, fields)
    if (typeof given == 'string') return say(given)
    setBusy(true)
    say('')
    try {
      await save(given)
      form.reset()
      say('Saved. It is checked, then kept where it is used.')
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return h(
    Section,
    { 'data-key': id },
    h(
      Section.Title,
      {},
      title,
      h(
        Section.Note,
        {},
        connected ? 'connected' : refused != null ? 'refused' : 'needed',
      ),
    ),
    refused != null
      ? h(
        Section.Sub,
        {},
        `The service refused the last key${
          refused ? `: ${refused.replace(/\.$/, '')}` : ''
        }. Paste a new one.`,
      )
      : null,
    connected ? null : howTo,
    connected ? null : h(
      Form,
      { onSubmit: submit },
      keyBox(
        `key-${id}`,
        'Paste the key',
        h(Button, { type: 'submit', mod: 'go', disabled: busy }, 'Save key'),
        '',
        fields,
      ),
      children,
    ),
    said ? h(Section.Note, { role: 'status' }, said) : null,
  )
}
