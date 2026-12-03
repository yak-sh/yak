---
doc:
  title: UI Kits
guide:
  slug: kits
  brief: the interactive app starter and shared controls, including menus, popovers, autocomplete, dialogs and tabs
  description: >-
    Start an interactive app with app_new and kit: true. Build its screens
    from the platform's shared menus, popovers, autocomplete, dialogs, tabs and @yaks/ui's other parts
    (Card, Form, Button, ErrorNotice, Notice, Rows, Tile, Empty, Stamp, Meter, Tabs, Table
    and charts), @yaks/workflow's shared work queue and @yaks/ux's behaviour
    (Fields for labelled controls, Submit for a form whose typing is kept as a draft until it is saved and which says
    when a save failed, and a resumable upload drop zone). Naming them as platform dependencies in package.json,
    a TypeScript page module, dressing the page with wear(), giving the parts
    the app's own colours and type in the theme's custom property names, words
    from copy.json, and the visitors' book, a whole working example.
---

# UI Kits

Start from the [yaks app standard](https://yaks.app/docs/culture.md). In the
connector, use `guide` with `page: 'culture'`.
[All guides](https://yaks.app/docs.md).

## Start an app

Call `app_new` with `kit: true` for an interactive app. Both starters include
kit controls and a `style-guide` page. Open it before editing `theme.css`.

## Component lookup

The [style guide](https://yaks.app/ui) shows the shared parts and their
variants. Import parts from `@yaks/ui` and build the app's own layout from them.
The
[@yaks/ui manifest](https://github.com/yak-sh/yak/blob/main/packages/ui/deno.json)
and
[@yaks/ux manifest](https://github.com/yak-sh/yak/blob/main/packages/ux/deno.json)
list the module paths. The
[@yaks/ui/parts entry point](https://github.com/yak-sh/yak/blob/main/packages/ui/parts.ts)
lists named parts. For example, use
`import { ErrorNotice } from '@yaks/ui/parts'`.

| Building                 | Use                                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anchored popover         | `Float` positions a panel at a trigger. `Popover` supplies the summary trigger and panel's appearance.                                                                       |
| Action menu              | `Menu` and `Menu.Item`. For server-rendered menus, `menus()` binds a `data-menu-trigger` to the menu.                                                                        |
| Autocomplete or combobox | `Combobox` for an input and its floating suggestions. Use `Combobox.List` for a field you already render, or `TokenPicker` from `@yaks/ux/token-picker` for multiple values. |
| Dialog                   | `Modal` for a native dialog holding a card, or `Layer` for a side or bottom sheet.                                                                                           |
| Card                     | `Card` with `Card.Head`, `Card.Title`, `Card.Actions` and `Card.Sub`.                                                                                                        |
| Header                   | `AppShell.Bar` for the app toolbar, `Head` for an entity.                                                                                                                    |
| Button                   | `Button` or `IconButton` with a label.                                                                                                                                       |
| Tabs                     | `Tabs` for a row of tabs, `TabSet` when it also holds panels.                                                                                                                |
| Feedback                 | `Notice` beside the action. Use `Toast` when the action disappears. `Dock.Toast` is the dock's message preview.                                                              |

## Packages

A **kit** is a set of ready-made interface parts. yaks.app supplies two, as
platform dependencies (named `"platform"` in `package.json` instead of a
version):

- **@yaks/ui**: the parts a screen is drawn from, each a React component with
  its own stylesheet: `AppShell`, `IconButton`, `Card`, `Form`, `Button`,
  `Notice`, `Rows`, `Tile`, `Empty`, `Stamp`, `Meter`, `Tabs`, `Table` and more,
  and `@yaks/ui/chart` for sparklines and columns.
- **@yaks/ux**: behaviour over those parts. `Fields` draws labelled inputs, text
  areas, choices and checkboxes from a list of specs. `Submit` keeps what the
  person types in a form as a **draft** in the store until the store has saved
  it, so a half-written entry survives a reload, a second tab and another
  device, and a failed save keeps the entry and says why. Use
  [`bindUploads`](./files.md#uploading-files-from-a-page) for a drop zone with
  file and folder pickers, a progress list and automatic resume.

## App shell

Put the work in `AppShell.Main` so it scrolls independently under the toolbar.
For a map, editor or drawing, use `AppShell.Body` with `AppShell.Canvas` and
`AppShell.Float` for controls that stay over it. Optional `AppShell.Panel` parts
sit beside the canvas on desktop and overlay it on a phone. Give users a labeled
control to open and close each panel. Use `AppShell.Status` when there is
something to keep in view, such as a selection or connection state.

```tsx ignore
<AppShell>
  <AppShell.Bar>
    <AppShell.Label as='h1'>Drawing</AppShell.Label>
  </AppShell.Bar>
  <AppShell.Body as='main'>
    <AppShell.Canvas aria-label='Drawing canvas'>
      <AppShell.Float mod='bottom-start'>
        <IconButton of={plus} label='Zoom in' onClick={zoomIn} />
      </AppShell.Float>
    </AppShell.Canvas>
  </AppShell.Body>
</AppShell>
```

Import `AppShell` and `IconButton` from `@yaks/ui` and dress the page with
`wear()` as below. `IconButton` uses a Lucide icon, and its label supplies the
accessible name and the tooltip for hover and keyboard focus. The starter
`index.html` uses the shell's CSS classes, so plain HTML apps can build on it
too.

## Stylesheets for server-rendered pages

The HTML starter links `/_app-controls.css` and `theme.css`.
`<html data-yak-kit>` gives native controls their kit appearance. Put app layout
in `@layer yak-app`.

The guide renders the kit's `specimens()`. Declare the same export beside an app
component and render its kit entry with `Worn` from `@yaks/ui/guide` in the
guide's `#app-specimens` section.

## Colours and type

Every part paints with the same CSS custom properties. A **theme** sets them
all; `wear({ kits, theme: themes.linen })` from `@yaks/ui/wear` links the
theme's and the kit's stylesheets ahead of the page's own and resolves once they
have loaded, so render after it. For the default Gouache theme and Paper skin,
use the default composition:

```ts ignore
import { composition } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
await wear(composition)
```

Each part reads the properties the app sets in `theme.css` according to its
design plan (<https://yaks.app/docs/design.md>, Plan before code).

| Property                      | What it colours or sets                       |
| ----------------------------- | --------------------------------------------- |
| `--bg`, `--surface`, `--card` | the page, a raised area, a card               |
| `--border`, `--border2`       | faint lines, drawn lines                      |
| `--text`, `--muted`, `--dim`  | what a thing says, what describes it, a blank |
| `--accent`                    | the main action and what is selected          |
| `--negative`, `--positive`    | a failure, a success                          |
| `--font`, `--mono`            | the typeface, and the one for codes           |
| `--size`, `--small`           | body text, the line under it                  |
| `--gap`, `--radius`           | spacing, corner rounding                      |

The kit's sizes are small for a phone (14 px body text), so set `--size` to 16
px or more. Write a dark scheme the way the parts read it: each colour as
`light-dark(light, dark)`.

## Words

The words a script draws come from `copy.json` too
(<https://yaks.app/docs/copy.md>). Read it once beside the stylesheets, and give
each element that shows a snippet its `data-copy` key, so the person's pencil
can edit it.

Follow
[Building an installable app](https://yaks.app/docs/sharing.md#building-an-installable-app)
when writing an app with the kits.

## Shared work queue

Use `WorkQueue` from `@yaks/workflow/queue` when several people or agents work
from the same set of tasks. The component reads the app’s live graph and writes
to the same task history agents see. It includes task creation, claims,
attempts, evidence, questions and handoffs. Read
[Shared work queues](./store.md#shared-work-queues) for what to store.

Add `"@yaks/workflow": "platform"` to the dependencies above. Point the page’s
module at this code. The host page supplies the styles, the client and its
drafts. Use a stable `place` for each queue page.

```ts ignore
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { composition } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { WorkQueue } from '@yaks/workflow/queue'

let { default: app, apply, drafts, me } = await import(
  new URL('api/client.js', document.baseURI).href
)
let root = createRoot(document.querySelector('#app')!)
let desk = drafts()
let identity = me()
await wear(composition)

let draw = (actor?: string) => {
  root.render(h(WorkQueue, { app, apply, drafts: desk, place: 'work', actor }))
}
draw()
let who = await identity
if (who.writes && who.person) draw(who.person)
```

If the app already has pages for its sources, pass
`sourceLink: (eid) => ({ label, href })` so a reader can open the source from
the task history. The stored evidence always points at the source’s eid.

## The visitors' book

A form that keeps what a visitor types until the book has it, and the notes left
so far, newest first. It runs at <https://yourname.yaks.app/signbook/>. Its
`vocab.json` declares `signature` with `name` and `message`, and its `copy.json`
holds the words the module names.

```ts ignore
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Card, Empty, Form, Notice, Rows, Stamp } from '@yaks/ui'
import { relative } from '@yaks/ui/relative'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import {
  type Bundle,
  Fields,
  type FieldSpec,
  putValue,
  Submit,
  useRows,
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
let [copy] = await Promise.all([
  fetch('copy.json').then((r) => r.json()),
  wear({ kits, theme: themes.linen }),
])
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
    read: () => Promise.resolve({}),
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

/** Every signature, newest first. */
let Book = () => {
  let rows = useRows(app, '.signature&?created') as Signature[]
  let signed = [...rows].sort((a, b) =>
    (b.created?.at ?? '').localeCompare(a.created?.at ?? '')
  )
  if (!signed.length) {
    return h(
      Empty,
      {},
      h(Empty.Title, say('empty.title')),
      h('p', say('empty.body')),
    )
  }
  return h(
    Rows,
    {},
    signed.map((n) =>
      h(
        Rows.Item,
        { key: n.entity.eid },
        h(
          Rows.Main,
          {},
          h(Rows.Name, {}, n.signature.name),
          h(Rows.Meta, {}, n.signature.message),
        ),
        n.created ? h(Stamp, {}, relative(n.created.at, Date.now())) : null,
      )
    ),
  )
}

createRoot(document.getElementById('app')!).render(
  h('div', {}, h(Card, {}, h(Sign, {})), h(Book, {})),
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

## Error messages

Use `ErrorNotice` from `@yaks/ui` for a page that fails to load. For a failed
action, keep an `ErrorNotice.Slot` beside the control or inside its dialog. The
slot uses the width of its containing row. Place it below the action, or use
`mod="above"` before the first control to float above it. Use `mod="reserved"`
in a full-width row when adjacent controls need to stay clear of the notice,
such as a dialog's footer.

Name what failed and the next step, for example “The invitation could not be
sent. Check the address and try again.” Send technical details to logging and
pass user-facing copy to the notice. A DOM view can update the mounted notice
with `showError(scope, message)` and clear it on retry with `showError(scope)`.
Keep unsaved input available for the retry.

Static HTML apps can import `actionError(control, message)`,
`clearError(control)`, and `pageError(status, message)` from
`./api/_client-error.js`. The module draws the same kit notice and loads the
styles it needs.

## Parts for a list

A list of entries is `Rows`, one `Rows.Item` each: `Rows.Main` holding the
entry's `Rows.Name` over its `Rows.Meta`, and `Rows.Actions` for buttons that
act on it. A list to pick from holds `Tile`s, each with `Tile.Title` and
`Tile.Sub`, the picked one with `mod: 'on'`. An empty list is `Empty` with an
`Empty.Title` and a line saying how to start. Progress toward a number is
`Meter`; a series over days is `sparkline` or `columns` from `@yaks/ui/chart`; a
table whose columns sort is `Sort` from `@yaks/ux` over `Table`. Every part is
listed with its pieces and variants in the @yaks/ui README at
<https://jsr.io/@yaks/ui>.
