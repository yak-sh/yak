# @yaks/data-editor

A store's rows as forms, drawn from the
[vocabulary](../vocab/README.md#vocabulary) it declares. The data editor is the
page yaks.app serves for every app at `<app>/_web/data`; its pieces are exported
so an app can edit another store's rows the same way, such as a back office over
a shop's products.

| Export                     | What it offers                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/data-editor`        | `kinds(defs)`, `fields(name, def)`, `facts(name, def)`, `label`, `titleOf`, `readOnly`, and the `Kind`, `Field` and `Control` types: pure data from a vocabulary |
| `@yaks/data-editor/form`   | `drawForm`, `controls`, `valued`, `patch`, `title`, `described`, `stamp`, `notice`, `el`: the row form and its controls, drawn in a page's DOM                   |
| `@yaks/data-editor/editor` | `open({root, client, kinds, accepts, view, files})`: the data editor page                                                                                        |

## Kinds and fields

A **kind** is a component a store keeps rows of, with the query its rows answer
(`line`) and a **field** for each property a person writes. A field's
**control** is chosen from its declaration: a `ref` to `blob` is a file, any
other `ref` a pick among rows, an `enum` a choice, then number, yes/no, lines,
JSON, date and time, URL and text. A property the app keeps for itself
(`readOnly: true`) is shown and never edited; a stamped, computed or status
property is not a field at all. `facts` is every property of a component, each
shown and none edited: what a row holds, including what the platform keeps
there.

```ts
import { facts, fields, kinds } from '@yaks/data-editor'
import { equal } from '@yaks/testing'

let defs = {
  product: {
    properties: {
      price_cents: { type: 'integer' },
      image: { type: 'string', format: 'uri' },
    },
  },
}
equal(kinds(defs).map((k) => k.label), ['Product', 'Other rows'])
equal(fields('product', defs.product).map((f) => f.control), [
  'text',
  'text',
  'number',
  'url',
])
equal(facts('product', defs.product).every((f) => f.readOnly), true)
```

## The row form

`drawForm({ doc, client, kinds, kind, row, who, desk, files, accepts, done,
redraw })`
answers the form a row of `kind` is added with (no `row`) or edited with. The
`client` is a store's names: `./api/client.js`, or `store(base)` for another
app's store. `who` is its `me()`, and `desk` its `drafts()`, so what is typed
and not saved is kept as a draft and comes back on any device. It saves through
`client.apply`, writing only what changed, and calls `done` once it saved or
deleted.

```ts
import { kinds } from '@yaks/data-editor'
import { drawForm } from '@yaks/data-editor/form'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document, window } = parseHTML('<main></main>')
let [kind] = kinds({ product: { properties: { name: { type: 'string' } } } })
let saved: unknown[] = []
let done = false
let form = await drawForm({
  doc: document,
  client: { apply: async (bundles: unknown[]) => void saved.push(...bundles) },
  kinds: [kind],
  kind,
  row: { entity: { eid: 'p1' }, product: { name: 'Tee' } },
  who: { writes: true },
  desk: null,
  files: '',
  accepts: null,
  done: () => done = true,
})
document.querySelector('main')!.append(form)
form.querySelector('[name="product.name"]').value = 'Hoodie'
form.dispatchEvent(new window.Event('submit', { cancelable: true }))
await new Promise((r) => setTimeout(r))
equal(saved, [{ entity: { eid: 'p1' }, product: { name: 'Hoodie' } }])
equal(done, true)
```

The same module exports the pieces the form is made of. A **control value** is a
property's value as its control holds it, always text:

| Export                                              | What it does                                              |
| --------------------------------------------------- | --------------------------------------------------------- |
| `valued(field, raw)`                                | a stored value as its control value                       |
| `patch(kind, row, typed)`                           | the bundle writing only what changed, or `null`           |
| `title(row, name, fields?)`                         | what a row is called in a list and a picker               |
| `described(doc, kind, row)`                         | what a list adds under a row's name                       |
| `controls({ doc, client, kinds, files, accepts })`  | `drawValue`, `drawControl`, `drawField` and `picks`       |
| `el(doc)`, `stamp(doc, at)`, `notice(h, text, no?)` | the element builder, a timestamp and a message to someone |

```ts
import { fields } from '@yaks/data-editor'
import {
  controls,
  described,
  patch,
  title,
  valued,
} from '@yaks/data-editor/form'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let kind = {
  name: 'note',
  fields: fields('note', { properties: { pages: { type: 'integer' } } }),
}
let row = {
  entity: { eid: 'n1' },
  doc: { title: 'Budget' },
  note: { pages: 2 },
}
equal(valued({ control: 'lines' }, ['a', 'b']), 'a\nb')
equal(title(row, 'note', kind.fields), 'Budget')
equal(patch(kind, row, { 'note.pages': '2' }), null)
equal(patch(kind, row, { 'note.pages': '3' }), {
  entity: { eid: 'n1' },
  note: { pages: 3 },
})

let { document } = parseHTML('<main></main>')
equal(described(document, kind, row), ['2'])
let { drawValue, drawControl } = controls({ doc: document, client: {} })
let pages = kind.fields.find((f) => f.prop == 'pages')!
let shown = await drawValue(pages, 'f1', 2)
equal(shown.textContent, '2')
let control = await drawControl(pages, 'f2', '2', true, () => {})
let input = control.querySelector('input') ?? control
equal(input.getAttribute('type'), 'number')
```

## The data editor page

`open({ root, client, kinds, accepts, view, files })` draws the whole editor in
`root`: what the store keeps, the rows of a kind, and a row's form. The route is
`view.location.hash`, so `view` is usually `window`.

```ts
import { kinds } from '@yaks/data-editor'
import { open } from '@yaks/data-editor/editor'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document } = parseHTML('<main></main>')
let root = document.querySelector('main')!
await open({
  root,
  client: {
    me: async () => ({ writes: false }),
    query: async () => [{ entity: { eid: 'p1' }, product: { name: 'Tee' } }],
  },
  kinds: kinds({ product: { properties: { name: { type: 'string' } } } })
    .slice(0, 1),
  view: { location: { hash: '' }, addEventListener: () => {} },
  files: '',
  accepts: null,
})
equal(root.textContent.includes('Tee'), true)
```
