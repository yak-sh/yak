---
doc:
  title: UI Kits
guide:
  slug: kits
  asks:
    - say: 'Make the order screen use shared page and form controls so it matches the rest of the app.'
      needs: ['package:@yaks/ui', 'package:@yaks/ux']
  brief: the interactive app starter and shared controls, including menus, popovers, autocomplete, dialogs and tabs
  description: >-
    Every app starts on the UI kit starter app_new stages. Build
    its screens from the platform's shared menus, popovers, autocomplete, dialogs, tabs and @yaks/ui's other parts
    (Card, Form, Button, ErrorNotice, Notice, Rows, Tile, Empty, Stamp, Meter, Tabs, Table
    and charts), @yaks/workflow's shared work queue and @yaks/ux's behaviour
    (Fields for labelled controls, Submit for a form whose typing is kept as a draft until it is saved and which says
    when a save failed, Conversation for a chat or log that stays at the newest line and its box whose words
    survive a reload, useStoreEdit for an edit shown at once, sorting, reordering by drag, and a resumable
    upload drop zone). Naming them as platform dependencies in package.json,
    a TypeScript page module, editing the app's theme and style guide, words
    from copy.json, and the visitors' book, a whole working example.
---

# UI Kits

Start from the [yaks app standard](https://yaks.app/docs/culture.md). In the
connector, use `guide` with `page: 'culture'`.
[All guides](https://yaks.app/docs.md).

## Start an app

`app_new` stages the UI kit starter: an `index.html`, a `main.tsx` page module
that imports `@yaks/ui` from the platform, a `theme.css` and a `package.json`.
The kit is imported, never copied, so its fixes reach every app. Its
`style-guide` page shows the kit's controls in the app's theme. Open it before
editing `theme.css`. Pass `blank: true` only for a site already built elsewhere
that you upload next, and add the kit to it as below.

## Add the kit to an existing build

If you made the app with `blank: true` or already have an app, you can add the
kit without recreating the app. Add `"@yaks/ui": "platform"` to `dependencies`
in `package.json` without replacing the dependencies already there. If you
declare `react` or `react-dom`, use npm versions for them, not `"platform"`. In
each page module that uses the kit, load its styles before rendering:

```ts ignore
import { wearStock } from '@yaks/ui/stock'

await wearStock()
```

`wearStock` links the kit's stylesheet ahead of the page's own, so `theme.css`
and the app's CSS come after it. When yaks.app serves a page whose scripts
import `@yaks/ui/stock`, it links that stylesheet in the page's head already, so
the page's first paint has the kit's styles and `wearStock` finds the link in
place. A page that doesn't ask for the kit doesn't get it.

## Skin selection

An app can offer several skins and load just the one each person picks. Give
each skin its own stylesheet. For a page that uses a shared kit sheet, put the
skin link after the kit and before the app's layout. List the skin URLs in
`data-skins`. The browser fetches only the URL in `href`.

```html
<link rel="stylesheet" href="dawn.css"
  data-skins='{"dawn":"dawn.css","dusk":"dusk.css"}'>
```

For a saved preference, render the link with the chosen URL in `href` on the
first response. A static page can omit `href` until it reads the preference. Use
`skinChoice` to fall back to the first option if a preference is missing or a
skin has been retired.

```ts ignore
import { skinChoice, wearSkin } from '@yaks/ui/skins'

let choices = [{ name: 'dawn' }, { name: 'dusk' }] as const
let applySkin = (saved?: string) => wearSkin(skinChoice(choices, saved).name)
```

Call `applySkin` when the preference changes. The existing link updates in
place, so a person can keep typing without a page reload.

For an agent that answers visitors and can save records, see
[Embedded Operator Chat](./chat.md).

## Component lookup

The [style guide](https://yaks.app/ui) shows the shared parts and their
variants. Import parts from `@yaks/ui` and build the app's own layout from them.
The
[@yaks/ui manifest](https://github.com/yak-sh/yak/blob/main/packages/ui/package.json)
and
[@yaks/ux manifest](https://github.com/yak-sh/yak/blob/main/packages/ux/package.json)
list the module paths under `exports`. The
[@yaks/ui/parts entry point](https://github.com/yak-sh/yak/blob/main/packages/ui/parts.ts)
lists named parts. For example, use
`import { ErrorNotice } from '@yaks/ui/parts'`.

| Building                 | Use                                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A screen's layout        | `Shell` for places in a sidebar beside the page, `Panes` for a list beside what's picked, `AppShell` for a canvas with panels. Each fills the window.                        |
| Anchored popover         | `Float` positions a panel at a trigger. `Popover` supplies the summary trigger and panel's appearance.                                                                       |
| Action menu              | `Menu` and `Menu.Item`. For server-rendered menus, `menus()` binds a `data-menu-trigger` to the menu.                                                                        |
| Autocomplete or combobox | `Combobox` for an input and its floating suggestions. Use `Combobox.List` for a field you already render, or `TokenPicker` from `@yaks/ux/token-picker` for multiple values. |
| Dialog                   | `Modal` for a native dialog holding a card, or `Layer` for a side or bottom sheet.                                                                                           |
| Card or section          | Give `Card` a `title`, `subtitle` and `actions` made of `Card.Action` buttons. Use `Section` for a section of the page.                                                      |
| Header                   | `AppShell.Bar` for the app toolbar, `Head` for an entity.                                                                                                                    |
| Button                   | `Button` or `IconButton` with a label.                                                                                                                                       |
| Tabs                     | `Tabs` for a row of tabs, `TabSet` when it also holds panels.                                                                                                                |
| Feedback                 | `Notice` beside the action. Use `Toast` when the action disappears. `Dock.Toast` is the dock's message preview.                                                              |
| Markdown text            | `markdown(text)` from `@yaks/ui/prose`, as an Operator's replies are drawn.                                                                                                  |

The parts are how a screen looks. What it does comes from `@yaks/ux`, so an app
never writes its own scrolling, draft keeping or Enter handling:

| A screen needs                                                     | Use                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------- |
| a form kept as a draft until the store saves it, saying why not    | `Submit` with `Fields` (the visitors' book below)       |
| a native form that shows progress while the next page loads        | `@yaks/ux/sending`, with a `SENT` template if needed    |
| a chat or log that stays at the newest line and draws earlier ones | `Conversation` from `@yaks/ux/conversation`             |
| a box to write in whose words survive a reload and a failed send   | `Conversation.Box`, given the page's `drafts()`         |
| a list that says loading, empty or could not load                  | `Answer` over `useAnswered(app, filter)`                |
| an edit shown at once, put back with the store's words if refused  | `useStoreEdit(app, eid)`                                |
| a fold that remembers being open                                   | `Disclosure`                                            |
| rows put in order by dragging                                      | `Order`                                                 |
| a table sorted by a column                                         | `Sort` from `@yaks/ux/sort` over `Table`                |
| keyboard search across pages                                       | `jump` and `palette` from the search modules below      |
| a modal with its own address, closed by Back                       | `navigable` from `@yaks/ui/navigable`                   |
| several values picked by typing                                    | `TokenPicker` from `@yaks/ux/token-picker`              |
| a list filtered by conditions and words, and put in order          | `Refine` from `@yaks/ux/refine-form`                    |
| files dropped, picked or pasted, uploaded with resume              | [`bindUploads`](./files.md#uploading-files-from-a-page) |
| a value pasted, chosen as a file or dropped, as text or the file   | `DropField` from `@yaks/ux/drop-field`                  |
| a person signed in where they are, by a code sent to them          | `SignIn`, given the `door` it calls                     |

The
[@yaks/ux behavior lookup](https://github.com/yak-sh/yak/blob/main/packages/ux/README.md#behavior-lookup)
lists the rest.

Import `SENT` from `@yaks/ux` to mark a `template` with the form action’s
pathname. On submit, `@yaks/ux/sending` replaces the template’s siblings with
its contents while the browser sends the form. Use it for progress, not to say
the server has accepted the submission.

## Empty containers

Give `Card` or `Section` a `title`, `actions` and body children. For a card,
`subtitle` goes below the wrapping title. Pass a `mark` for an icon and `status`
for the state beside the title. Use `Card.Action` for each action on the right,
including links and submit buttons. The container collapses when its body is
empty, and an enclosing kit container can collapse with it. Pass `empty` with a
message or action to show an empty state. Use `empty={true}` to keep the heading
and its actions visible on their own.

`Rows` also accepts `empty`. Empty containers stay mounted in the browser, so
adding rows later reveals the list and its enclosing containers. Use `Answer`
for data that is loading or could not be read from the store.

## Packages

A **kit** is a set of ready-made interface parts. yaks.app supplies two, as
platform dependencies (named `"platform"` in `package.json` instead of a
version):

- **@yaks/ui**: the parts a screen is drawn from, each a React component with
  its own stylesheet: `AppShell`, `IconButton`, `Card`, `Form`, `Button`,
  `Notice`, `Rows`, `Tile`, `Empty`, `Stamp`, `Meter`, `Tabs`, `Table` and more,
  and `@yaks/ui/chart` for sparklines and columns.
- **@yaks/ux**: behaviour over those parts, in the table above. A **draft** is
  what a person has typed, kept in the store until it is saved, so a
  half-written entry survives a reload, a second tab and another device, and a
  failed save keeps it and says why.

## The app’s style guide

On a page that asks for the kit and has `data-yak-kit` on its `<html>`, buttons,
fields, dialogs and popovers, plain or from @yaks/ui, wear the kit's styles. The
app's own CSS comes after the kit's, so keep its controls the kit's and give the
app its look in the theme.

A look of the app's own, skeuomorphic or plain, is its theme. Set the tokens in
`theme.css` and check `style-guide` in light and dark:

- colors by role: `--bg`, `--surface`, `--card`, `--text`, `--muted`,
  `--accent`, `--border`, `--border2`
- type and shape: `--font`, `--size`, `--small`, `--radius`, `--shadow`, `--gap`
- buttons: `--button-fill` and `--button-padding`; the primary button
  (`mod="go"`) is filled with `--accent`, its words white or black, whichever
  reads on it
- control height: `--control-height`, which every button, field and select
  stands at, and `--control-small`; a row of smaller controls sets
  `--control-height: var(--control-small)`; on a touch screen both are 44px

The app's own pieces, which are not controls (a flash card, a game board, a
ledger page), take whatever look its CSS gives them.

The guide renders the kit’s `specimens()`. For an app component, export
`description` and `specimens()` beside the component. In the guide’s page
module, render them with the same gallery:

```tsx ignore
import { createRoot } from 'react-dom/client'
import { SpecimenGallery } from '@yaks/ui/guide'
import * as PhotoPicker from './photo-picker.tsx'

createRoot(document.querySelector('#app-specimens')!).render(
  <SpecimenGallery entries={{ PhotoPicker }} />,
)
```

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
import { WorkQueue } from '@yaks/workflow/queue'

let { default: app, apply, drafts, me } = await import(
  new URL('api/client.js', document.baseURI).href
)
let root = createRoot(document.querySelector('#app')!)
let desk = drafts()
let identity = me()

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

## Highlight a section or control

Give the target a stable name in its renderer. A link ending in
`#highlight=watching` can then open the page and point to that section.

```html
<section data-screen="watching" data-screen-label="Watching"
  data-screen-purpose="Scheduled work and changes the Operator watches for.">
  <h2>Watching</h2>
</section>
```

The Operator can read the label and purpose with the section's displayed
contents. To point to a row, use its entity ID in `data-eid`. Keep private
content inside an element marked `data-private`.

Pages with the Operator panel already follow highlight links. Elsewhere, call
`bindHighlights(document)` from `@yaks/ux/highlight` once at startup. From the
same module, `highlight(document, 'watching', 'Open a row for details')` scrolls
to the section, outlines it and returns its URL. The note stays out of the link.
Click or press Escape to dismiss it.

## Parts for a list

Place `Search` on the right of the page’s `Toolbar`, after `Toolbar.Text` and
before tabs and actions. On narrow screens the field expands from a search icon
when focused. For a list with `id="apps"`, use
`<Search label="Search apps" controls="apps" items="li" />` and call
`searchLists(document)` from `@yaks/ux/search` once to filter as you type.

For
[search across pages](https://github.com/yak-sh/yak/blob/main/packages/ux/README.md#search-across-pages),
give `jump` from `@yaks/ux/jump` a source from each page or plugin. Use `list()`
for links you can filter locally and `find(query, signal)` for full-text search.
Each source should return only destinations the person can open. Pass
`jump(sources)` to `palette` from `@yaks/ux/palette` as its second argument,
after `document`.

Keep quotes intact in `find` so a search for `"all updates"` matches that
phrase. Set `fullText` on a result to show it below the shortcuts. A shortcut
can provide `run()` to open a pane in place. Give it a stable `href` so the
palette can recognize it when another source offers the same destination.

A list read from the store is drawn through `Answer` from `@yaks/ux`, given
`useAnswered(app, filter)`: it says `Loading…` until the store answers, draws
`Empty` with what `empty` holds when it answered nothing, and an `ErrorNotice`
with the store's reason when it refused, so the page draws only the rows. Rows
already on screen stay while the next answer comes.

Use one `Rows.Item` per entry in `Rows`. Inside `Rows.Main`, put the title in
`Rows.Name` and a short description in `Rows.Meta`. Each truncates to one line.
Put longer text in `Rows.Detail` so readers can see the full message, as in the
visitors' book above.

For an expandable row, use `Disclosure` with `mod: 'row'` and put `Rows.Name`
with `mod: 'line'` directly in its summary. Opening the row shows the full
title, wrapped to fit.

Use `menuOf(id)` on the row and `MoreMenu` from `@yaks/ux/context-menu` with the
same menu `id`. In a React entity renderer the menu inherits the entity. When
drawing several rows together, pass each menu its own `entity: { eid, title }`.
The [Operator panel](store.md) offers an Ask action in the menu and attaches the
selected entity to the question.

Place `Rows.Mark` before `Rows.Main` for an icon. Follow `Rows.Main` with
`Rows.Status` and `Rows.Actions` to align status and controls across the list. A
`Rows.Open` link inside `Rows.Name` opens the entry from anywhere on the row
while the controls keep their own actions.

For a list of choices, use `Tile` with `Tile.Title` and `Tile.Sub`, and set
`mod: 'on'` on the selected tile. Use `Empty` for an empty-state heading and a
line saying how to start. Progress toward a number is `Meter`; a series over
days is `sparkline` or `columns` from `@yaks/ui/chart`; a table whose columns
sort is `Sort` from `@yaks/ux` over `Table`. Every part is listed with its
pieces and variants in the @yaks/ui README at <https://jsr.io/@yaks/ui>.
