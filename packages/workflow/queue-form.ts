import type { Bundle } from '@yaks/graph'
import { Button, Form, Notice } from '@yaks/ui/parts'
import { Fields, type FieldSpec, putValue, Submit, type Values } from '@yaks/ux'
import type { Drafts } from '@yaks/ux'
import { createElement as h, type JSX, useState } from 'react'

export type Apply = (bundles: Bundle[]) => Promise<unknown>

export let input = (
  name: string,
  label: string,
  kind: FieldSpec['kind'] = 'text',
  required = true,
): FieldSpec => ({ path: [name], label, kind, required })

export let text = (values: Values, key: string): string =>
  String(values[key] ?? '').trim()

export let error = (err: unknown): string =>
  err instanceof Error ? err.message : String(err)

export type QueueFormProps = {
  at: string
  label: string
  fields: FieldSpec[] | ((values: Values) => FieldSpec[])
  initial?: Values
  drafts: Drafts
  apply: Apply
  write: (values: Values) => Bundle[]
}

let empty = () => Promise.resolve({})

export let QueueForm = ({
  at,
  label,
  fields,
  initial = {},
  drafts,
  apply,
  write,
}: QueueFormProps): JSX.Element => {
  let [e, setE] = useState<Bundle>()
  return h(Submit<object>, {
    at,
    place: at,
    drafts,
    e,
    onChange: setE,
    read: empty,
    send: async (_at, values) => {
      try {
        await apply(write(values))
      } catch (err) {
        return error(err)
      }
    },
    render: ({ state, change, send }) => {
      let values = state.values ?? initial
      let visible = typeof fields == 'function' ? fields(values) : fields
      let owed = new Set(
        visible.filter((f) => f.required && !text(values, String(f.path[0])))
          .map((f) => String(f.path[0])),
      )
      return h(
        Form,
        {
          noValidate: true,
          onSubmit: async (ev: Event) => {
            ev.preventDefault()
            if (state.sending) return
            if (owed.size) return change({ tried: true, sent: false })
            change({ sending: true, tried: false, said: undefined })
            let said = await send(at, values)
            change({ sending: false, sent: !said, said })
          },
        },
        h(Fields, {
          at,
          fields: visible,
          values,
          disabled: state.sending,
          owed: state.tried ? owed : undefined,
          onChange: (path, value) =>
            change({ values: putValue(values, path, value), sent: false }),
        }),
        state.said
          ? h(Notice, { mod: 'negative', role: 'alert' }, state.said)
          : state.sent
          ? h(Notice, { role: 'status' }, 'Saved.')
          : null,
        h(
          Form.Actions,
          {},
          h(
            Button,
            { type: 'submit', mod: 'go', disabled: state.sending },
            state.sending ? 'Saving…' : label,
          ),
        ),
      )
    },
  })
}
