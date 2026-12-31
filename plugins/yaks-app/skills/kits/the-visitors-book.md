## The visitors' book

A form that keeps what a visitor types until the book has it, and the notes left
so far, newest first. It runs at <https://try.yaks.app/signbook/>. Its
`style.css` puts the form beside the book on a wide window. Its `vocab.json`
declares `signature` with `name` and `message`, and its `copy.json` holds the
words the module names.

```ts ignore
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Button,
  Card,
  Empty,
  ErrorNotice,
  Form,
  Notice,
  Rows,
  Stamp,
} from '@yaks/ui'
import { relative } from '@yaks/ui/relative'
import {
  Answer,
  type Bundle,
  Fields,
  type FieldSpec,
  putValue,
  Submit,
  useAnswered,
  type Values,
} from '@yaks/ux'

type Signature = {
  entity: { eid: string }
  signature: { name: string; message: string }
  created?: { at: string }
}

let { default: app, apply, drafts } = await import(
  new URL('api/client.js', document.baseURI).href
)
let copy = await fetch('copy.json').then((r) => r.json())
let desk = drafts()

/** A snippet of copy.json, marked so the page's pencil can edit it. */
let say = (key: string) => ({
  'data-copy': key,
  children: key.split('.').reduce((o, k) => o?.[k], copy) ?? '',
})

let fields: FieldSpec[] = [
  { path: ['name'], label: copy.form.name, kind: 'text', required: true },
  {
    path: ['message'],
    label: copy.form.message,
    kind: 'lines',
    required: true,
  },
]
let filled = (v: Values) =>
  fields.every((f) => String(v[f.path[0]] ?? '').trim())

/** The form: Submit keeps its values in the visitor's draft at `place`, and
 * spends that draft only once the note is stored. */
let Sign = () => {
  let [e, setE] = useState<Bundle>()
  return h(Submit<object>, {
    at: 'sign',
    place: 'signbook:sign',
    drafts: desk,
    e,
    onChange: setE,
    send: async (_at, v) => {
      try {
        await apply([{
          entity: { eid: '$signature' },
          signature: {
            name: String(v.name).trim(),
            message: String(v.message),
          },
        }])
      } catch (err) {
        globalThis.reportError?.(err)
        return 'The signature could not be saved. Try again.'
      }
    },
    render: ({ state, change, send }) => {
      let values = state.values ?? {}
      let sign = async (ev: Event) => {
        ev.preventDefault()
        if (state.sending) return
        if (!filled(values)) return change({ tried: true, sent: false })
        change({ sending: true, said: undefined, sent: false })
        let said = await send('sign', values)
        change(
          said == null
            ? { sending: false, sent: true, tried: false }
            : { sending: false, said },
        )
      }
      return h(
        Form,
        { onSubmit: sign, noValidate: true },
        h(Fields, {
          at: 'sign',
          fields,
          values,
          disabled: state.sending,
          onChange: (path, value) =>
            change({ values: putValue(values, path, value), sent: false }),
        }),
        state.sent ? h(Notice, { role: 'status', ...say('form.sent') }) : null,
        h(
          Form.Actions,
          {},
          h(
            Button,
            { type: 'submit', mod: 'go', disabled: state.sending },
            h('span', say(state.sending ? 'form.sending' : 'form.send')),
          ),
        ),
        h(
          ErrorNotice.Slot,
          null,
          h(
            ErrorNotice,
            state.tried && !filled(values) ? say('form.owed') : null,
            state.said,
          ),
        ),
      )
    },
  })
}

/** Every signature, newest first; until the book answers, that it is
 * loading, and if it cannot, why. */
let Book = () =>
  h(Answer<Bundle>, {
    answered: useAnswered(app, '.signature&?created'),
    empty: [
      h(Empty.Title, { key: 'title', ...say('empty.title') }),
      h('p', { key: 'body', ...say('empty.body') }),
    ],
    failed: copy.failed,
    children: (rows) =>
      h(
        Rows,
        {},
        (rows as Signature[]).toSorted((a, b) =>
          (b.created?.at ?? '').localeCompare(a.created?.at ?? '')
        ).map((n) =>
          h(
            Rows.Item,
            { key: n.entity.eid },
            h(
              Rows.Main,
              {},
              h(Rows.Name, {}, n.signature.name),
            ),
            n.created
              ? h(
                Rows.Status,
                {},
                h(Stamp, {}, relative(n.created.at, Date.now())),
              )
              : null,
            h(Rows.Detail, { mod: 'plain' }, n.signature.message),
          )
        ),
      ),
  })

createRoot(document.getElementById('app')!).render(
  h('div', { className: 'Signbook' }, h(Card, {}, h(Sign, {})), h(Book, {})),
)
```

How the form keeps a draft:

- `place` names the draft. The same person at the same place finds the same
  values on every device; choose a place that stays the same across visits, such
  as `log:new` for a new entry or `log:<eid>` for editing one.
- `Submit` draws whatever is in the draft, including a draft restored once the
  store knows who is typing and one typed in another tab.
- `send` answers nothing when the store saved the entry, and the refusal's words
  when it did not. `Submit` empties the draft only after a save, and only if
  nothing more was typed while it was saving.
- The `render` callback owns the form's states: `tried` for a press with fields
  missing, `sending` while it saves, `sent` once it saved, and `said` for why it
  did not.
