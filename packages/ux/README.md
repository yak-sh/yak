# @yaks/ux

Controlled components for React and Preact that handle editing properties,
opening disclosures, completing input, rendering controlled fields and
submitting durable drafts. Component state lives in a page graph; drafts and
emitted bundles belong to the caller.

A **UX component** supplies behavior between [@yaks/ui](../ui/README.md)'s
presentation and an application's data. It takes a
[bundle](../graph/README.md#data-model) and emits a bundle through `onChange`,
or through its host's `write` when `onChange` is absent. Its state is a
[component](../graph/README.md#data-model) in the page's
[graph](../graph/README.md#data-model), rather than private component state.

A **host** (`Host`) supplies the vocabulary, page graph, drafts, writes and
presentation callbacks to UX components. `Ux` passes it down the tree. An
**owner** is the consumer named by `Ux`'s `at`; nested names join with `/`.
Owners distinguish two editors of the same property while their
[draft](../draft/README.md) is shared by the property's place (`place`).

A **face** is a property's presentation at rest. A **control** changes that
property while its `Edit` state is open. `Edit` selects both from the property's
[vocabulary](../vocab/README.md#vocabulary) declaration.

## Behavior lookup

A screen takes its behavior from here the way it takes its parts from
[@yaks/ui's component lookup](../ui/README.md#component-lookup). A behavior this
table lacks goes into this package, where every screen and both hosts get it,
never into the one screen that needs it first.

| A screen needs                                                        | Use                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| a value changed where it stands, Enter keeping it and Escape undoing  | `Edit`, `Edit.Text`, `Text`                                                 |
| a chat or log that stays at the newest line and draws earlier ones    | `Conversation` (`@yaks/ux/conversation`)                                    |
| a visitor chat with the app’s agent, including streamed replies       | `useConversation` or `conversation` from `@yaks/ux/conversation`            |
| a box to write in whose words survive a reload and a failed send      | `Conversation.Box`, over the host's [drafts](../draft/README.md)            |
| a form kept as a draft until its save is answered, saying why not     | `Submit` with `Fields`; `bindSave` (`@yaks/ux/save`) on a server-drawn page |
| a list that says loading, empty or could not load from its query      | `Answer` over `useAnswered`; `useRows` for the rows alone                   |
| an edit shown at once, put back with the refusal's words if refused   | `useStoreEdit`                                                              |
| a fold that remembers being open                                      | `Disclosure`, `Fold`                                                        |
| a person signed in where they are, by a code                          | `SignIn`                                                                    |
| an entity, a query or an unstored bundle drawn in a reply             | `Part`                                                                      |
| a row or card with a menu that can ask the Operator about the entity  | [Entity context menus](#entity-context-menus)                               |
| rows put in order, or an entity moved between lists, by dragging      | `Order`, `drag`                                                             |
| a table sorted by a column                                            | `Sort` (`@yaks/ux/sort`)                                                    |
| a live search on the right of the title bar, before page actions      | `Search` + `controls` and `items` with `@yaks/ux/search-browser`            |
| an outline of the rendered page or its full structure and data        | [Screen descriptions](#screen-descriptions)                                 |
| a highlight or a link to a control, entity or section                 | [Highlights](#point-to-a-region-entity-or-control)                          |
| a keyboard search across pages and plugins                            | [Search across pages](#search-across-pages)                                 |
| a list narrowed by conditions and words, and put in a named order     | [`Refine`](#refining-a-list) (`@yaks/ux/refine-form`)                       |
| several values picked by typing                                       | `TokenPicker` (`@yaks/ux/token-picker`), `completion` for what is offered   |
| Enter keeping and Escape cancelling in an editor of no one property   | `editKeys` (`@yaks/ux/edit-keys`)                                           |
| one choice among several, walked by key and found by typing           | `selecting` (`@yaks/ux/select`) over @yaks/ui `Select`                      |
| keys walking the page, and Escape closing the front layer             | `walk` and `keymap` (`@yaks/ux/keys`)                                       |
| Escape closing a layer no kit part draws (a server's, a frame's)      | `layer` (`@yaks/ux/keys`); a kit part's own `onCancel`                      |
| a sheet over the page, its tabs, close button, backdrop and Escape    | `PanelSheet` (`@yaks/ux/panel`) over @yaks/ui `Panel`                       |
| keys that open and fold panels, and a key written on a cap            | `panelKeys` and `cap` (`@yaks/ux/panel`)                                    |
| files dropped, picked or pasted, uploaded with resume                 | `bindUploads` (`@yaks/ux/upload`)                                           |
| files a box takes, each kept by the host and linked in its words      | `useAttaching`, `useTaking` (`@yaks/ux/attaching`)                          |
| a value pasted, chosen as a file or dropped, as text or as the file   | `DropField` (`@yaks/ux/drop-field`)                                         |
| a form's button showing the send it is waiting on                     | `@yaks/ux/sending`                                                          |
| a picture, or a `data-lightbox` link, opened over the page and zoomed | `LightboxShell` (`@yaks/ux/lightbox`) and `lightboxes` (`-browser`)         |
| a sidebar shared across pages, including its selected link and folds  | `@yaks/ux/sidebar-browser` and `@yaks/ux/sidebar`                           |
| a pill that remembers when its person hides the tabs                  | `@yaks/ux/sidecar` and `@yaks/ux/sidecar-fold`                              |
| a sidebar opened by a sideways swipe                                  | `@yaks/ux/swipe`                                                            |
| a pane resized by dragging its edge, or by keys on its grip           | `@yaks/ux/resize`                                                           |
| whole rows only, in a list too long for its space                     | `fitList` (`@yaks/ux/fit-list`)                                             |

For live search, give `Search` the list's id as `controls` and a row selector as
`items`. `searchFor(list)` from `@yaks/ux/search` finds the form from its list.
To search on the server, use `data-search-get` in place of `items`.

## Screen descriptions

`screenSummary(document)` from `@yaks/ux/screen` lists named regions with their
references and headings in the viewport in at most 240 characters.
`readScreen(document, ref?)` reads the current tree or one part of it, including
each part's label, purpose, displayed data, text and children. A part outside
the viewport has `offscreen: true`. Use a
[screen reference](../render/README.md#screen-references), an eid or an element
id to [point to an item](#point-to-a-region-entity-or-control).

```ts
import { onScreen } from '@yaks/render/screen'
import { readScreen, screenSummary } from '@yaks/ux/screen'
import { highlightLink } from '@yaks/ux/highlight'
import { equal } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'

let list = h(
  'section',
  onScreen('orders', {
    label: 'Orders',
    purpose: 'Orders ready to ship',
  }),
  h('h2', null, 'Orders'),
  h('p', onScreen('a', { eid: 'a', data: { quantity: 2 } }), '2 books'),
)
let { document } = parseHTML(
  '<html><body>' + renderToStaticMarkup(list) + '</body></html>',
)
let doc = document as unknown as Document
equal(screenSummary(doc), 'Orders [ref=orders]')
equal(readScreen(doc, 'orders')?.children?.at(-1)?.data, { quantity: 2 })
equal(
  highlightLink('https://example.org/', 'a'),
  'https://example.org/#highlight=a',
)
```

A field can be located by its label without exposing its value. Mark an element
`data-private` or `data-sensitive` to exclude its entire subtree from the
description and the [feedback camera](../feedback/README.md).

## Entity context menus

In a React entity renderer, `ActionMenu` and `MoreMenu` inherit the entity's
eid. A list drawing several entities can pass each row's `entity` directly.
`MoreMenu` includes a ⋯ button for the same menu.

```ts
import { createElement as h } from 'react'
import { type MenuEntity, menuOf, MoreMenu } from '@yaks/ux/context-menu'

let row = (entity: MenuEntity) => {
  let id = `menu-${entity.eid}`
  let actions = { copy: { label: 'Copy title', copy: entity.title } }
  return h(
    'li',
    menuOf(id),
    entity.title,
    h(MoreMenu, { id, label: entity.title, entity, actions }),
  )
}
```

The host binds `contextMenus(document)` from `@yaks/ux/context-menu-browser`
once. A host with an Operator sets `data-operator-name` on the page and uses
`askTarget(event.target)` in its click handler to get the selected entity's
`eid`, `title` and optional `space`. The yaks app Operator panel handles this
for hosted apps.

## Use

The page graph holds UX state separately from the vocabulary of the values being
edited. This example supplies host-owned drafts with signals; a persistent host
can use [@yaks/draft](../draft/README.md).

```ts
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { signal } from '@preact/signals-core'
import { parseHTML } from 'linkedom'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
import { Edit, emit, type Host, useEdit, useHost, useOwner, Ux } from '@yaks/ux'
import { docs } from '@yaks/ux/vocab'

let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
let typed = signal<Record<string, string>>({})
let e = { entity: { eid: 'book' }, book: { title: 'Draft' } }
let sent: unknown[] = []
let host: Host = {
  vocab: loadVocab({
    $defs: {
      book: { component: true, properties: { title: { type: 'string' } } },
    },
  }),
  front,
  drafts: {
    text: (place) => typed.value[place] ?? '',
    type: (place, text) => typed.value = { ...typed.value, [place]: text },
    spend: (place) => typed.value = { ...typed.value, [place]: '' },
  },
  write: (b) => sent.push(b),
  name: (eid) => eid,
  id: (b) => b.entity.eid,
  kind: () => 'book',
  when: (at) => at,
  find: async () => [],
}
let { document } = parseHTML('<html><body><main></main></body></html>')
let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
Object.defineProperty(globalThis, 'document', {
  value: document,
  configurable: true,
})
let root = document.querySelector('main')!
let editing: ReturnType<typeof useEdit> | undefined
let Probe = () => {
  equal(useHost(), host)
  equal(useOwner(), 'catalog')
  editing = useEdit('book', 'book', 'title')
  return h(Edit, { e, comp: 'book', prop: 'title', editable: true })
}
try {
  render(h(Ux, { host, at: 'catalog' }, h(Probe, {})), root)
  equal(root.textContent, 'Draft')
  editing!.begin()
  equal(editing!.now()?.open, true)
  editing!.type('Published')
  equal(host.drafts.text(editing!.place), 'Published')
  editing!.spend()
  editing!.end()
  equal(editing!.now(), undefined)
  emit(host, undefined, e, 'book', 'title', 'Published')
  equal(sent, [{ entity: { eid: 'book' }, book: { title: 'Published' } }])
} finally {
  render(null, root)
  front.close()
  if (prior) Object.defineProperty(globalThis, 'document', prior)
  else Reflect.deleteProperty(globalThis, 'document')
}
```

## Exports

| Entry point             | Provides                                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/ux`              | `Edit`, `Text`, `Disclosure`, `Conversation`, `Order`, `Fields`, `Submit`; `useRows`; `Ux`, `useHost`, `useOwner`; `useEdit`; state, emission, formatting and picker helpers; `defineKit`, `kitDocs`; `completion`; their types |
| `@yaks/ux/views`        | `editorViews`, `views`: editor registrations and their registry                                                                                                                                                                 |
| `@yaks/ux/vocab`        | `uxDoc`, `docs`, `description`: the UX vocabulary documents and package summary                                                                                                                                                 |
| `@yaks/ux/conversation` | `Conversation` and its `Box`, their helpers and `TAKE`; `Fold`, `Folds`, `useFold`, `Disclosure`, `DisclosureMark`: alone, for a page that draws nothing else of this package                                                   |
| `@yaks/ux/ui`           | `kit`, `ux`: the base UX kit and `{ base: kit }`                                                                                                                                                                                |
| `@yaks/ux/completion`   | `completion`; `typed`, `placed`, `moved`, `taken`, `dismissed`, `act`, `CAP`; controller, input and transition types                                                                                                            |
| `@yaks/ux/anchored`     | `anchored`, `Anchored`, `AnchoredOptions`, `GESTURE`: a list in a browser that keeps its reader where they were while it changes                                                                                                |
| `@yaks/ux/refresh`      | `refreshing`, `PAUSES`: a list's refresh that reports a failed read and tries again, the pause growing to a minute, until it reads                                                                                              |
| `@yaks/ux/keys`         | `walk`, `keymap`, `walkKeys`, `chord`, `land`, `items`, `front`, `typing`, `layer`; `Box`, `Move`: vim's keys walking a page, and a layer no kit part draws                                                                     |
| `@yaks/ux/edit-keys`    | `editKey`, `editKeys`; `Key`, `Edit`, `EditKeys`: Enter keeping and Escape cancelling what is typed                                                                                                                             |

## Kits from outside

A **UX kit** (`Kit`, distinct from a
[UI kit](../ui/README.md#parts-and-rendering)) carries controlled components,
descriptions and [specimens](../ui/README.md#parts-and-rendering). It also
carries the vocabulary document declaring their state. `defineKit` checks this
boundary and returns it with its component types intact. The package owns those
state components: each state component is CamelCase, explicitly `sync: none`,
and has a page lifetime (`durable: connection`, or a duration; `0s` for an
event), never `forever`. A UX kit brings no rules, effects or tools. Values it
edits and persistent typing drafts belong to its caller, not to this vocabulary.

```ts
import { createElement as h } from 'react'
import { defineKit, kitDocs } from '@yaks/ux'
import { equal } from '@yaks/testing'
import { type Bundle } from '@yaks/graph'
import { ux as base } from '@yaks/ux/ui'

// An outside package's controlled component; its owner supplies the bundle and
// writes the emitted bundle into the page graph.
let Toggle = ({ e, onChange }: { e: Bundle; onChange: (b: Bundle) => void }) =>
  h('button', {
    onClick: () =>
      onChange({
        entity: e.entity,
        Toggle: { open: !(e.Toggle as { open?: boolean } | undefined)?.open },
      }),
  }, (e.Toggle as { open?: boolean } | undefined)?.open ? 'Close' : 'Open')

let toggle = defineKit({
  description: 'A controlled toggle',
  vocab: {
    $defs: {
      Toggle: {
        component: true,
        sync: 'none',
        durable: 'connection',
        properties: { open: { type: 'boolean' } },
      },
    },
  },
  components: {
    Toggle: {
      Component: Toggle,
      description: 'Open or close the consumer-named entity',
      state: ['Toggle'],
      specimens: () => [[
        'Closed',
        h(
          'div',
          {},
          h(Toggle, {
            e: { entity: { eid: 'guide-toggle' }, Toggle: { open: false } },
            onChange: () => {},
          }),
        ),
      ]],
    },
  },
})

let kits = { ...base, toggle }
equal(kitDocs(kits), [base.base.vocab, toggle.vocab])
equal(toggle.components.Toggle.specimens()[0][0], 'Closed')
let sent: Bundle[] = []
let button = Toggle({
  e: { entity: { eid: 'my-toggle' }, Toggle: { open: false } },
  onChange: (b) => sent.push(b),
})
button.props.onClick()
equal(sent, [{ entity: { eid: 'my-toggle' }, Toggle: { open: true } }])
```

`kitDocs(kits)` supplies the checked vocabulary documents, deduplicated by
identity. A page loads them beside its other page words when making its client;
discovering a facet does not load state into a graph. A shared client with a
server still keeps these words in page memory, not on the wire or in its vault.
On that client, use a local watch (`front.watch('.Toggle', {remote: false})`)
for page-only state rather than requesting a server subscription.

A package's `./ui` facet exports `ux = {toggle}` beside any `kits`, `themes` and
`skins` it contributes. `@yaks/ux/ui` exports `kit` and `ux = {base: kit}`:
`Edit`, `Disclosure`, `Order`, `Submit` and `Text`, with labelled component
specimens. `Text` shares `Edit` state. **Refused** is the transient event
component emitted when input cannot be read; its `said` property is the reason.
The guide reads `components[name].description` and `specimens()` without
importing UX or invoking its component references. Guide identities must include
the kind and kit name: UI `base/Edit` and UX `base/Edit` are separate entries
even though they have the same component name. The UI composition supplies the
look; UX kits supply behavior and page words, not CSS or terminal sheets.

## Edit

`Edit` changes a property's value where it stands. Its face and its control are
selected by the property's type through a
[@yaks/render registry](../render/README.md) (`views`, the `./views` facet) and
drawn with @yaks/ui's `Prop` and `Edit` parts.

| a property's type                     | its control                                                  | its face                                                 |
| ------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| text, a body, number, url, time, JSON | typed over in place, read as its type; a body on many lines  | the text; a priority `P2`; a url a link; a time in words |
| enum, bool                            | a popout row of choices, the held one marked; a flag toggles | the value                                                |
| ref                                   | a popout search of the graph over the entities it may name   | what the entity is called                                |
| text with a `well`                    | a popout of the values seen so far, what is typed one too    | the text                                                 |
| query                                 | the host's query field (@yaks/filter), or text without one   | the line                                                 |

A 'none' choice in a reference or well control clears the value. Typed over in
place, the value keeps its element, font and box, so nothing on the page moves;
Enter (a body: leaving it) emits what was typed, and Escape puts the value back.
A [body](../blob/README.md) (`store: 'blob'`) the bundle does not carry is one
the page has not loaded, and is not offered for typing over.

```ts
import { createElement as h } from 'react'
import { Edit, editorViews, formatProp, reading } from '@yaks/ux'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      properties: {
        title: { type: 'string' },
        price: { type: 'number' },
        status: { type: 'string', enum: ['draft', 'published'] },
      },
    },
  },
})
let e = { entity: { eid: 'book' }, book: { title: 'Draft', price: 3 } }
equal(reading({ vocab }, e, 'book', 'price', '12'), {
  entity: { eid: 'book' },
  book: { price: 12 },
})
equal(formatProp(vocab, 'book', 'price', 12), '12')
let text = h(Edit.Text, { e, comp: 'book', prop: 'title', inline: true })
let control = h(Edit.Control, {
  e,
  comp: 'book',
  prop: 'status',
  anchor: { current: null },
})
equal(text.type, Edit.Text)
equal(control.type, Edit.Control)
equal(editorViews().every((entry) => entry.view == 'Edit'), true)
```

| export                             | what it is                                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Edit`                             | the value; editable, a press opens its control. `show` paints a custom face, `handle` gives a link a handle |
| `Edit.Text`                        | the value typed over in place, opened by a double-click or by its owner (`multi`, `inline`, `readOnly`)     |
| `Edit.Control`                     | the control alone, anchored where its caller says, drawn while its state is open                            |
| `useEdit`, `Editing`               | an `Edit`'s state and its value's draft, read live, and `begin`, `end`, `type`, `spend`, `search`           |
| `at`, `place`, `put`, `changed`    | the names and bundles, pure; `refused`, `source`, `valueOf` too                                             |
| `Ux`, `useHost`, `Host`            | what a page hands down                                                                                      |
| `views`, `editorViews`             | the controls as registrations; `TimeVal`, `UrlVal` are faces                                                |
| `pickLine`, `useHits`, `label`     | a picker's candidates, asked of the graph                                                                   |
| `drag`, `drags`, `dragged`         | an entity dragged from one list to another                                                                  |
| `Order`, `orderAt`, `placing`      | a list put in order by dragging its rows; its page eid, and where a dropped row lands                       |
| `canEdit`, `formatProp`, `reading` | what a value is, pure                                                                                       |

## Part

A **part** is what a reply's `show` block names (@yaks/markdown): an entity by
its id, the rows of a query, or a bundle that is not stored. `Part` takes the
part and `entry`, the eid of the entry whose words hold it, and draws each
through the registry as `Conversation.Part`, or the view the part names.

An unstored bundle holds CamelCase components. It is kept in the page's graph,
marked `local{}` so it never leaves the page, on the eid `partEid` derives from
the entry and the name, and what its renderer changes stays there. Its renderer
registers as `Part` with a `description` and, as `schema`, the component's
vocabulary entry. Each change is named in the page's trail (@yaks/client/caught
`did`: the part and the property, never the value), so whoever the person writes
to next hears of it. A renderer that emits `Submitted{}` on the part sends it:
the host's `write` gets what the part holds with `Submitted{name}`. What the
reader may not read is not drawn; a part nothing can draw is its words. A host
gives `link` for where a tile goes and `app` for a part that reads an app's
store.

## SignIn

`SignIn` is a sign-in form of two steps: an email address or, with `texts`, a
mobile number, then the six-digit code sent to it. It takes `e` and emits
`SignIn{address, code, asked, sending, said, done}` through `onChange`. `door`
is the sign-in it calls: `ask(address)` sends a code and `spend(address, code)`
spends it, each answering why it refused, which the form says in place. `onDone`
is called once the person is signed in. @yaks/identity/signin-part registers it
as the `Part` of an unstored `SignIn`, calling the page's own sign-in door and
emitting `SignedIn{}` to the host when done.

## Disclosure

A **disclosure** is the kit's fold (@yaks/ui `More`): a `details` whose summary
opens what it holds. `Disclosure` takes `e` and emits `Disclosure{open}` through
`onChange` when its summary is pressed; its owner writes that bundle into the
page graph and supplies it again, and it is open as that state says. Missing
state is closed. What it holds is drawn closed too, so a page a server drew
opens it with no script; `lazy` draws it only while open, for content that asks
for rows or is too large to send unopened, holding only `Loading…` until then,
and marks it `data-lazy` so a page holding the server's drawing knows to fetch
what it holds as it opens. `summary` is its line, and `mod` its look (`quiet`
for a step). `DisclosureMark` is a second way to open it, drawn outside it: a
button over the same `e`, such as a phone mark in a caller's words. Without `e`
a disclosure is a plain `details` its host opens by itself.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { disclosed, Disclosure, disclosureAt, isOpen } from '@yaks/ux'
import { equal } from '@yaks/testing'

let e = { entity: { eid: disclosureAt('journal/meadow') } }
equal(isOpen(e), false)
let opened = disclosed(e, true)
equal(isOpen(opened), true)
let sent: unknown[] = []
let tree = h(Disclosure, {
  e,
  onChange: (b) => sent.push(b),
  summary: 'Completed',
  mod: 'quiet',
}, h('p', {}, 'Saved the village'))
tree.props.onChange!(opened)
equal(sent, [opened])
equal(renderToString(tree).includes('<p>Saved the village</p>'), true)
```

## Conversation

A **conversation** draws a session's lines, the newest last, and follows them as
a reader does: it stays at the newest line while lines arrive until the reader
scrolls up to read, and draws the last `take` lines it is given (40, `TAKE`).
Earlier ones come above, without moving the reader, while the reader's view is
within a screen of the oldest drawn line or the lines don't fill their pane:
from those it was given, else by asking its owner for a larger `take`. It has no
button for them. An ask that brought no new line (what came folded into one
already drawn) asks for twice as many next. Newest shows only while the reader
scrolled away and something is below the view. It knows no data names: its owner
gives it `lines`, each `{id, node}` already drawn (or `{id, html}`, a line a
server drew, kept as it is), what the conversation is doing now (`now`), how
many lines came before these that it was not given (`earlier`), and whether
there are more of unknown count (`more`). Any other prop lands on the
`Transcript` it draws. An [anchored list](#anchored-lists) keeps the reader's
place while earlier lines load, pictures resize or replies stream in. Scrolling
in a menu over the conversation leaves that place alone.

A line with `replyTo: { id, sender, text }` quotes the original message above
the reply. Clicking the preview or opening `#row-<id>` centers the original,
highlights it briefly and keeps the reader there. For history loaded on demand,
supply `onReveal(id, shown, signal)`. Load the missing lines, open any group
hiding the message and call `shown(rowId)` once the row is on the page. Several
entries can share one row. A new destination aborts the previous signal.

In a pane with a set height, put `Conversation` inside the kit's
`Transcript.History`, with `Conversation.Box` after it in a flex column. History
fills the space above the box, places short conversations at its bottom, and
scrolls longer ones. Use `mod: 'flow'` when the surrounding page already
scrolls.

A conversation standing among a page's other parts takes `flow`: it leaves the
page where its reader put it, and earlier lines come on a press of "Earlier
messages". A host with no scrolling, such as a terminal, uses it too.

A phone's keyboard shortens the kit surface around it (`Shell`, `Sidecar`,
`Dock`, `Modal`), so the box sits on the keyboard and the newest lines stay in
view. `@yaks/ui/keyboard` does this for every surface on the page.

Its state is `Conversation{take, away}` on `conversationAt(owner, session)`,
emitted through `onChange` like a disclosure's. Its owner keeps the bundle and
supplies it again; writing `away: false` takes the reader back to the newest
line, which is what a page's "Newest" button does.

Whether each fold in a line is open is `Disclosure{open}`, emitted through the
same `onChange` and read through `state`, the page graph's state by eid. A fold
in a line is a `Fold`, or a `Disclosure` and its `DisclosureMark` on what
`useFold` gives them: the page entity of the line and the fold's place in it,
the order the line first drew its folds in. So a line drawn again keeps its
folds as the reader left them, though its words changed ("Reading…" to "Read").
A fold of a line the server drew opens as a browser's does, or by its mark, and
the page then holds it so; drawn again, it is open. A line inside a fold (a
call's turn) owns its folds when it is drawn under a `Folds` of its own.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Conversation, conversationAt, conversed, shown } from '@yaks/ux'
import { equal } from '@yaks/testing'

let e = { entity: { eid: conversationAt('chat', 'session-1') } }
let lines = [1, 2, 3].map((n) => ({
  id: `l${n}`,
  node: h('p', {}, `Line ${n}`),
}))
equal(shown(lines, 2).hidden, 1)
equal(conversed(e, { away: true }), { ...e, Conversation: { away: true } })
let html = renderToString(
  h(Conversation, { e, onChange: () => {}, lines, now: 'Writing…' }),
)
equal(html.includes('id="row-l3"'), true)
```

`Conversation.Box` is where a person writes to it, wearing @yaks/ui's
`Composer`. Its words are a draft at `place` in the host's `drafts` (or its own
`drafts`), so nothing typed is lost and the words follow the person to their
other interfaces. Enter sends and Shift+Enter starts a line; Send emits the
bundle its owner's `words` makes of them through `onSend`, and Stop emits a
`Stop` event on the `session` (`stopped`) through `onStop`. The owner says where
each goes and spends the draft once the words are taken, so a send that fails
keeps them. A box with nothing written sends nothing, unless its owner says it
holds files (`attached`) or takes them (`onFiles`) without saying. What is the
owner's own (files, a microphone, who the words go to) it hands the box as
`top`, `before`, `held` and `beside`. `field` goes on the field itself: its
`elRef`, what a list of completions says of it, and an `onKeyDown` that hears
each key first and keeps one by calling `preventDefault`. Any other prop lands
on its form, which posts as it is where no script runs. Given `onFiles`, the box
takes files pasted or dropped anywhere on it and emits them, lit (`Drop-over`)
while they are held over it; its owner holds them, within what it takes, and
draws them in its slots.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Conversation, stopped } from '@yaks/ux'
import { equal } from '@yaks/testing'

let drafts = { text: () => 'Add it to Sunday', type() {}, spend() {} }
let html = renderToString(h(Conversation.Box, {
  place: 'chat:session-1',
  drafts,
  session: 'session-1',
  words: (body) => ({ entity: { eid: 'said-1' }, content: { body } }),
  onSend: () => {},
  onStop: () => {},
  name: 'say',
  method: 'post',
}))
equal(html.includes('Add it to Sunday</textarea>'), true)
equal(stopped('session-1'), { entity: { eid: 'session-1' }, Stop: {} })
```

## Search across pages

Give each page or plugin a source. A `list` returns the destinations the person
may open. The palette reads it once per opening and filters it on each
keystroke. A `find(query, signal)` can search an index for matches outside those
lists. Check permissions before returning even a title.

The palette sends the original query, including its quotes, to each `find`. A
search for `"all updates"` requires those words together in that order. Within
each group for `all updates` the phrase comes first, then rows with both words,
then partial matches. Use `prepare(query)` from `@yaks/fts/terms` to match text
in memory. A source returning an excerpt can set the destination's `rank` from
the complete text so cutting the excerpt doesn't change the order.

Give a shortcut a `run()` function to open a pane or perform an action. Return
`false` to follow its `href` instead. For a page available in several spaces,
give each copy the same `family` and its own `space` with a slug and title. Set
`fullText` on indexed hits to put them below the shortcuts.

Pass `jump(sources, clock, preferences)` the current space, a key function for
equivalent links, and a loader for the person's selections. The third argument
of `palette` receives the query and chosen destination. Save that choice with
the person's account. History can raise the rank of a link the sources returned.
It cannot supply a link on its own.

```ts
import { jump } from '@yaks/ux/jump'
import { equal } from '@yaks/testing'

let source = {
  list: () => [
    { title: 'Profile', href: '/profile', group: 'Account', keywords: 'name' },
  ],
}
let search = jump([source])()
await search('name', new AbortController().signal, (links) => {
  equal(links[0].href, '/profile')
})
```

In a browser, call `palette(document, jump(sources))` from `@yaks/ux/palette`.
Give the returned opener to `bindPalette(document, open)` from
`@yaks/ux/palette-keys`. It binds Cmd-K, Ctrl-K, `/` outside fields, and buttons
marked `data-jump`. A button in a Toolbar starts with the words in its search
field. Arrow keys select a result, Enter follows its link, and Escape returns to
the page.

## Anchored lists

An **anchored list** keeps its reader where they were while the list changes
under them. Where they are is an item, by its id, and how far into it their view
begins. Earlier items put above, an image or a code block above sizing in, a
fold opening and items arriving below all leave the item they were reading where
it was; an item removed hands its place to the one after it. A reader at the end
follows it, and stays at it as items arrive and a reply grows, until they scroll
up from it. Only the reader leaves the end: a scroll counts as theirs within
`GESTURE` (500 ms) of their own touch, wheel, key or press, extended by each
scroll in that time so a fling's glide is theirs too. Any other scroll, such as
the browser clamping the pane as the list shrank, is a change it puts them back
from. A view that reaches the end, a list that shrank to fit included, follows
it again.

`anchored(pane, { content, rows, follow, onFollow, idle, older })` holds the
reader of `pane`, the place that scrolls (or the page's scrolling element): it
watches `content` for changes and sizes, and puts the reader back when it
changes. Size notifications are handled in the next animation frame so that
moving the reader or redrawing the list cannot interrupt resize delivery.
`rows()` gives the items in order, each known by its `id`; `onFollow` hears the
reader come to the end or leave it; while `idle()` is true (the list hidden, or
a layer over it) it moves nothing; `older` is told, after each change or scroll,
while the view is within a screen of the edge away from the newest, a list too
short to scroll included, so its owner can bring older items before the reader
gets there. It turns the browser's own scroll anchoring off on the pane while it
holds it. It returns `newest` (take the reader to the end, sliding unless they
asked for less motion), `read` (take where they are now as their place, after
something else moved them), `hold`, `follows` and `stop`. It draws nothing, so a
list drawn by any renderer, or morphed in by hand, is held the same way.
`Conversation` holds its lines in one.

### Anchor core

`@yaks/ux/anchor` says where a reader stands in a list that changes under them:
its item ID and offset (`Anchor`), or that it follows the end (`ViewportState`).
The browser adapter uses pixels and @yaks/tui's `VirtualList` uses rows.

- `rekey(anchor, was, now)`: the anchor once the list's ids went from `was` to
  `now`; an item removed hands the reader to the nearest one after it that
  stayed, else before it.
- `anchorAt(laid, top)` and `topOf(anchor, laid)`: the anchor of a view
  beginning at `top` in a list laid out as `laid`, and where that view begins
  once it is laid out again. A `Laid` gives the items' `ids` in order and
  `box(index)`, the `{top, height}` of one item read only when asked, or none
  for one not laid out (as in a closed fold).
- `walk(at, by, size, count)`: the item and offset `by` past `at`, measuring
  only the items it passes.
- `follows(follow, {was, now, end})`: whether a reader follows the end after
  their view moved: once at it, and no longer once they moved up.

```ts
import { anchorAt, rekey, topOf } from '@yaks/ux/anchor'
import { equal } from '@yaks/testing'

let boxes = [{ top: 0, height: 100 }, { top: 100, height: 50 }]
let was = { ids: ['a', 'b'], box: (at: number) => boxes[at] }
let anchor = anchorAt(was, 120)!
equal(anchor, { id: 'b', offset: 20 })
// Earlier items load above: the reader stays on b.
let moved = [
  { top: 0, height: 300 },
  ...boxes.map((b) => ({ ...b, top: b.top + 300 })),
]
let now = { ids: ['z', 'a', 'b'], box: (at: number) => moved[at] }
equal(topOf(rekey(anchor, was.ids, now.ids)!, now), 420)
```

`useRows(front, query)` draws the rows of a live query. Pass a page graph or the
default client from the app’s `./api/client.js`. The hook manages the
subscription for the component.

## Fields and submissions

`Fields` renders controlled text fields, choices, checkboxes, file inputs and
repeat groups using @yaks/ui's `Form`, `Field`, `Check` and `Card`. A
`FieldSpec` names the input by `path`, `label` and interface `kind`; optional
`required`, `hint`, `type`, `autocomplete` and `inputMode` describe its control.
Choices supply `options` and `multiple`; repeats supply visible `entries` and
`blank`, the values for an added entry. A field with `beside` shares a
`Form.Row` with the fields before it. The caller supplies visibility, validation
and the values themselves.

```ts
import { createElement as h } from 'react'
import { Fields, type FieldSpec, putValue, type Values } from '@yaks/ux'
import { equal } from '@yaks/testing'

let fields: FieldSpec[] = [
  { path: ['title'], label: 'Title', kind: 'text', required: true },
  {
    path: ['layout'],
    label: 'Layout',
    kind: 'choice',
    options: ['Compact', 'Comfortable'],
  },
]
let values: Values = { title: 'Notebook' }
let tree = h(Fields, {
  at: 'settings',
  fields,
  values,
  onChange: (path, value) => values = putValue(values, path, value),
})
tree.props.onChange(['title'], 'Notes')
equal(values, { title: 'Notes' })
```

`onChange(path, value)` emits edits; `onFile(path, file)` hands a selected file
to its caller. `owed` is a set of dot-separated paths requiring an answer;
`disabled` holds all controls while an operation is pending. Fields hold no page
state and require no host.

`Submit` loads content through `read(at)`, or, with no `read`, draws its form on
the first frame with nothing to wait for, and keeps draft values through the
supplied `drafts` desk, or the enclosing `Ux` host. A desk that offers
`follow(fn)` is followed at the draft's place, so a draft restored once the
person is known, or typed in another tab, draws even where the page's Preact
does not track the desk's signals: a yaks app's `./api/client.js` `drafts()` is
bundled apart from the page. Its caller chooses a stable `place` for that draft.
The `render` callback receives the loaded `content`, `state`, `change`, `send`
and `file` operations and composes the form. It owns validation and the form's
labels. `initial(content)` supplies empty repeat values; `feedback()` optionally
consumes native navigation feedback.

State is `Submit{content, unread, values, tried, sending, sent, said, shown}` on
`submitAt(at)`, emitted through `onChange` and read with `submitOf(e)`. `shown`
is when the content arrived, in epoch milliseconds. Values mirror the durable
draft. `send(at, values, signs)` takes what the page saw of the sending beside
its values, such as how long it took, and passes it to the caller's `send`. A
successful send spends that draft only if nobody edited it while the send
waited; a refusal retains it. The supplied uploader returns `{value}` for a
selected file, or a refusal string. The component has no endpoint or question
vocabulary of its own.

[@yaks/forms/fill](../forms/README.md#filling-forms) supplies a complete adapter
for form questions, including conditional fields, required answers, repeat
groups, upload URLs, native posts and thanks.

## A form from a JSON Schema

`SchemaFields` (`@yaks/ux/schema-fields`) draws one field per property of a JSON
Schema, controlled by the object the schema describes. A tool's input schema is
the usual one. Text, a choice, yes or no, a number, a list of strings and an
object of named properties each get a control; any other type is written as
JSON. A field left empty takes its property out of the value, and words that
don't read as their type yet stay in the value as typed, with a line saying so.

```ts
import { readAs, shapeOf } from '@yaks/ux/schema-fields'
import { equal } from '@yaks/testing'

equal(shapeOf({ enum: ['open', 'done'] }), 'choice')
equal(shapeOf({ type: ['array', 'string'] }), 'loose')
equal(readAs('lines', 'a\n\nb'), ['a', 'b'])
equal(readAs('loose', '["a"]'), ['a'])
```

## Dragging an entity

A drag between two lists on one page says which entity the dragged row stands
for under one type, `DRAGGED`, whichever package drew either list.
`drag(ev, eid)` puts it in the drag as it starts; `drags(ev)` is all a place can
know while the drag moves over it, so a list says it would take one by
cancelling the `dragover`; `dragged(ev)` reads the eid on the drop. Browse's
rows drag their entity, so a row from any list it draws drops on a list a
package draws.

## Putting rows in order

`Order` is a list put in order by dragging its rows. Each row drags the entity
it stands for, so it drops on other lists too, and the list takes any dragged
entity: dropped between two rows, it goes to `onPlace(eid, at)`, its index among
the other rows, whether it was one of them or came from elsewhere. A drop that
leaves a row where it was says nothing. While an entity is dragged over the
list, `Order{at}` on the consumer-named page entity (`orderAt(owner)`) holds the
index of the row it would land before, and that row is marked; its owner keeps
the state bundles from `onChange` as a disclosure's owner does. Without
`onPlace` the rows are a plain list. What each row says is `row(id)`. A row
`open(id)` says is open for reading and typing is no drag handle, so selecting
its text, clicking into it and typing never pick it up.

```ts
import { createElement as h } from 'react'
import { landed, landing, Order, orderAt, placing } from '@yaks/ux'
import { equal } from '@yaks/testing'

let e = { entity: { eid: orderAt('binder/contains') } }
equal(landing(landed(e, 1)), 1)
// b dropped before c stays where it is; a dropped there moves between b and c
equal(placing(['a', 'b', 'c'], 'b', 2), undefined)
equal(placing(['a', 'b', 'c'], 'a', 2), 1)
let list = h(Order, {
  e,
  onChange: () => {},
  ids: ['a', 'b', 'c'],
  row: (id) => id,
  onPlace: () => {},
})
equal(list.type, Order)
```

## State and events

| component      | on                                | what it holds                                                             |
| -------------- | --------------------------------- | ------------------------------------------------------------------------- |
| `Edit`         | `at(owner, eid, comp, prop)`      | `open` while it is changed here, `query` in its picker                    |
| `Disclosure`   | `disclosureAt(owner)`             | `open`, whether its content is shown                                      |
| `Conversation` | `conversationAt(owner, session)`  | `take`, how many lines back it draws; `away`, scrolled up from the newest |
| `Order`        | `orderAt(owner)`                  | `at`, where an entity dragged over it would land                          |
| `Submit`       | `submitAt(at)`, its submission    | `content`, `unread`, `values`, `tried`, `sending`, `sent`, `said`         |
| `Completion`   | field id                          | `caret`, `from`, `to`, `cands`, `pick`                                    |
| `Refused`      | the entity whose value it changes | an event: `said`, why what was typed could not be read                    |

Each state component is `sync: none`: nothing leaves the page. `Edit`,
`Disclosure`, `Conversation`, `Order`, `Submit` and `Completion` are
`durable: connection`, gone with the page and kept across every remount before
that; closing an `Edit` removes it. What is typed over a value is not its state
but the person's draft, in the value's own place (`place(eid, comp, prop)`),
kept by the host's `drafts`: every view of the value, and every interface the
host syncs drafts to, types on from it, and a value whose draft says something
else shows it, open, wherever it is drawn. Leaving a value typed over emits it
and spends the draft, Escape puts the value back and spends it, and being taken
off the page is neither: the draft waits for the remount. `Refused` is
`durable: "0s"`; see [component lifetimes](../vocab/README.md#state-lifetimes).

The state helpers can also be used without rendering a component.

```ts
import {
  at,
  changed,
  label,
  pickLine,
  place,
  put,
  refused,
  source,
  valueOf,
} from '@yaks/ux'
import { equal } from '@yaks/testing'

let e = { entity: { eid: 'book' }, book: { title: 'Draft' } }
equal(
  at('list', 'book', 'book', 'title') == at('detail', 'book', 'book', 'title'),
  false,
)
equal(place('book', 'book', 'title'), 'edit:book:book.title')
equal(put('editing', { open: true }), [
  { entity: { eid: 'editing' }, Edit: { open: true } },
])
equal(
  valueOf(changed(e, 'book', 'title', 'Published'), 'book', 'title'),
  'Published',
)
equal(source({ pages: 12 }), '{"pages":12}')
equal(refused(e, 'Expected a number'), {
  entity: { eid: 'book' },
  Refused: { said: 'Expected a number' },
})
equal(pickLine('Ada', 'person'), 'Ada .person *')
equal(
  label({ id: (b) => b.entity.eid, kind: () => 'book' }, {
    entity: { eid: 'book' },
    doc: { title: 'Dune' },
  }),
  'book — Dune',
)
```

`pickLine` builds a [query](../query/README.md#query-model) for a reference
picker. `useHits` asks `find` once the line has rested `settle` ms (150 by
default; a picker takes its host's `settle`), aborts the previous request, and
clears an empty line without a request. `Find` implementations should honor the
abort signal. `label` uses the returned bundle's `rank.title`, then `doc.title`,
then the host's `kind`.

## Completion

`@yaks/ux/completion` manages [completion](../query/README.md#completion) state,
candidate selection, keyboard actions and presentation for domain adapters such
as [@yaks/filter](../filter/README.md). The domain still decides which
replacements to offer, and `@yaks/ui`'s `Field` and `Choices` present them.

`completion(front, opts)` returns a controller for fields in one front-end
graph. Supply `opts.complete(text, caret)`, returning a `Result` or a promise of
one, and host-owned `drafts{text, type}`. `Result` uses the
[completion shape](../query/README.md#completion), `{from, to, cands, whole}`.
Async results are applied only while the field still has the matching text and
caret.

The default state component is `Completion{caret, from, to, cands, pick}`; text
stays in the host's draft. `opts.component` can name another component:
`@yaks/filter` uses `filter` for its state and supplies query completion.
`opts.Float` hosts the candidate list; without it, the list paints in the flow.

The controller provides `Field` for a managed input, or `bind(id, element)` and
`List` for an existing input. `bind` returns listener cleanup; `dispose()`
releases the controller's graph subscription. Its actions are `type`, `set`,
`move`, `accept`, `dismiss` and `press`, with reactive `row` and `text` reads.
Tab accepts, arrows move the selection, Escape dismisses, and Enter accepts only
when a candidate is selected; otherwise the key belongs to the host. The pure
transitions (`typed`, `placed`, `moved`, `taken`, `dismissed`, `act`) and their
types are exported from the same entry point.

```ts
import { client } from '@yaks/client'
import { desk, draftDoc, drafts } from '@yaks/draft'
import { loadVocab } from '@yaks/vocab'
import { docs } from '@yaks/ux/vocab'
import {
  act,
  completion,
  dismissed,
  moved,
  placed,
  taken,
  typed,
} from '@yaks/ux/completion'
import { equal } from '@yaks/testing'

let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
let draftFront = client(loadVocab(draftDoc), [drafts()], {
  vault: false,
  wireVault: false,
})
let kept = desk(draftFront, { by: () => 'reader' })
let offers = (text: string, caret: number) => ({
  from: 0,
  to: caret,
  cands: text == 'pe'
    ? [
      { text: 'pear', kind: 'fruit' },
      { text: 'peach', kind: 'fruit' },
    ]
    : [],
  whole: false,
})
let c = completion(front, { drafts: kept, complete: offers })
try {
  c.type('field', 'pe')
  equal(c.row('field')?.pick, 0)
  equal(c.press('field', 'ArrowDown'), true)
  equal(c.press('field', 'Enter'), true)
  equal(c.text('field'), 'peach')
  equal(kept.text('field'), 'peach')
  c.set('field', 'pe')
  equal(c.row('field')?.cands, [])
  c.type('field', 'pe')
  c.dismiss('field')
  equal(c.press('field', 'Tab'), false)

  let row = typed('pe', 2, offers('pe', 2))
  equal(taken({ ...row, ...moved(row, 1) }), { text: 'peach', caret: 5 })
  equal(act({ ...row, ...dismissed }, 'Tab'), undefined)
  equal(placed('pear').caret, 4)
} finally {
  c.dispose()
  front.close()
  draftFront.close()
}
```

`Field` supplies a managed input; `bind` attaches the same behavior to an
existing input and `List` draws its candidates. Render these components in your
component tree. Constructing a managed field does not require mounting a DOM:

```ts
import { createElement as h } from 'react'
import { client } from '@yaks/client'
import { signal } from '@preact/signals-core'
import { loadVocab } from '@yaks/vocab'
import { docs } from '@yaks/ux/vocab'
import { completion } from '@yaks/ux/completion'
import { equal } from '@yaks/testing'

let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
let text = signal('')
let c = completion(front, {
  drafts: {
    text: () => text.value,
    type: (_id, value) => text.value = value,
  },
  complete: (_text, caret) => ({
    from: 0,
    to: caret,
    whole: false,
    cands: [{ text: 'pear', kind: 'fruit' }],
  }),
})
try {
  let field = h(c.Field, { id: 'fruit', initial: 'pe' })
  equal(field.props.id, 'fruit')
  equal(field.props.initial, 'pe')
} finally {
  c.dispose()
  front.close()
}
```

## Vim's keys

`walk` moves a **cursor** over a page by vim's keys, one **keymap** for every
door. The cursor is the item the keys stand on, drawn by its own mark
(`data-cursor`), never the browser's focus: standing on a field types nothing
into it. An **item** is anything a person can press or type into that shows
(`items`).

In normal mode h, j, k and l move the cursor to the item left of, below, above
or right of it; gg and G to the first and the last; Enter or Space presses the
item (a link opens, a button presses); H and L go back and forward. Insert mode
is the focus in a field (`typing`): i, or Enter on a field, gives the item under
the cursor the focus, every key is the field's until Esc, and the cursor stays
on the field. Text typed over in place (`Edit.Text`, `role="textbox"`) opens as
a double press opens it. A key held with Ctrl, Alt or Meta, or one a listener
took before it, passes by.

A **layer** is what floats over the page: a peek, a menu, a popover or a dialog
(`role="dialog"`, `role="menu"`, `aria-modal`). The front-most one (`front`)
takes the keys: the cursor walks only its items, and Esc or q sends it `cancel`,
the event an HTML dialog closes on. A layer answers by closing, and the cursor
goes back to what it stood on when the layer opened. A part becomes a layer by
its role and an `onCancel` that closes it; nothing registers it. Without a
layer, the keys walk the whole surface, a sidebar beside the page included.

Where a move lands is pure (`land`): each item's box, from the platform's
`getBoundingClientRect`, and the rules Android's FocusFinder walks a screen by.
An item with no box is out of sight, as a terminal paints only what its window
shows: a walk up or down that finds nothing in sight reaches it in reading
order. `chord` reads keys into moves, a prefix such as the first g pending.

```ts
import { chord, land } from '@yaks/ux/keys'
import { equal } from '@yaks/testing'

let at = (left: number, top: number) => ({
  left,
  top,
  right: left + 10,
  bottom: top + 10,
})
// A link beside a link, and a button under the first.
let page = [at(0, 0), at(20, 0), at(0, 20)]
equal(chord('', 'g'), { pending: 'g' })
equal(chord('g', 'g'), { move: 'first', pending: '' })
equal(land(page, 1, 'left'), 0)
equal(land(page, 0, 'down'), 2)
```

The browser hears the keys as it hears any. @yaks/tui's document sends each key
as a keydown on the element in focus, measures what it painted, and presses,
focuses and reveals as a browser does, so the same walk walks a page there. Its
`key` hears keydowns and its `point` hears presses, which carry the cursor to
the item pressed; a walk from nowhere starts in `start`:

```ts ignore
let keys = walk({
  surface: () => frame,
  start: () => frame.querySelector('main'),
  back: history.back,
  forward: history.forward,
})
document.addEventListener('keydown', keys.key)
document.addEventListener('pointerdown', keys.point)
```

## The host

`h(Ux, { host }, tree)` hands the host to every UX component under it, so one
page may hold several. An inner `h(Ux, { at }, …)` names a consumer within the
one above it, keeping the host: web names each card by its eid and each view
drawn on it by the view's name, so a title in a card's bar and in its body, or
on two cards, keeps a state of its own. The host supplies:

- `vocab`: what a property is, and whether a client may write it.
- `front`: the page's own graph, where each state lives (a @yaks/client over
  this package's `./vocab`).
- `drafts`: where what is typed waits until it is sent or put back, by place
  (`text`, `type`, `spend`); @yaks/draft's `desk` keeps a person's drafts in the
  graph, synced to every interface they use.
- `write(b)`: where an emitted bundle goes when its caller names nowhere else.
- `name`, `id`, `kind`, `when`: what an entity is called, its human id and kind,
  and a moment in words.
- `find(line, limit)`: a server search, the entities a query line answers.

and, where the page has them: `editing` (its input language, @yaks/render
`EditOptions`), `useValues` (a well's values, a hook), `fields` (its query
fields), `markup` (inline markdown), `wears` (what a choice wears beside its
word, a status's dot), and `Float`, the platform's popover (@yaks/ui's, in a
browser); without it a popout paints in the flow, as a terminal wants.

## Limits

UX components do not fetch bodies, keep persistent drafts or decide navigation
URLs. `Submit` calls the reader, sender and uploader supplied by its caller. The
host supplies those policies. Styling belongs to [@yaks/ui](../ui/README.md);
vocabulary declarations belong to [@yaks/vocab](../vocab/README.md); query
syntax and query completion belong to [@yaks/query](../query/README.md).

## Files

| file                  | owns                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `attaching.ts`        | files dropped or pasted on a box, and the Markdown that links a kept one                   |
| `DropField.ts`        | a field's value read from a file chosen, dropped or pasted                                 |
| `kit.ts`              | external kit metadata, boundary validation and vocabulary documents                        |
| `ui.ts`               | the base kit and its browser-safe `./ui` facet and specimens                               |
| `vocab.json`          | the `Edit`, `Disclosure`, `Conversation`, `Order`, `Submit`, `Completion`, `Refused` words |
| `state.ts`            | the bundles: an `Edit`'s eid, its patches, what it emits                                   |
| `live.ts`             | `useEdit`: an `Edit`'s state and its value's draft, read live                              |
| `emit.ts`             | typed or picked input, read as its type, sent as a bundle                                  |
| `host.ts`             | `Host`, `Ux`                                                                               |
| `Edit.ts`             | `Edit`, its controls and faces, `views`                                                    |
| `Text.ts`             | `Edit.Text`                                                                                |
| `Order.ts`            | `Order`, rows put in order by dragging                                                     |
| `Conversation.ts`     | `Conversation`, a session's lines followed at the newest                                   |
| `anchored.ts`         | `anchored`, a browser list holding its reader at an item and an offset into it             |
| `refresh.ts`          | `refreshing`, a refresh that reports a failed read and tries again until it reads          |
| `rows.ts`             | `useRows`: a query's rows in the page's graph, read live                                   |
| `Fields.ts`           | controlled inputs and repeat groups                                                        |
| `schema-fields.ts`    | a form's fields from a JSON Schema                                                         |
| `Submit.ts`           | `Submit`, loading, durable drafts and submission callbacks                                 |
| `hits.ts`             | a picker's line and its debounced search                                                   |
| `read.ts`             | what a property is, off the vocabulary                                                     |
| `completion.ts`       | shared completion controller, field, list and input binding                                |
| `completion-state.ts` | pure completion transitions and candidate types                                            |
| `keys.ts`             | vim's keys: the keymap, where a move lands, the cursor and layers                          |

## Saving several fields

`Save` shows a viewport bar with a change count, Discard and Save. Its host
supplies `count`, `onSave`, `onDiscard` and optional `busy` and `message` props.
`Save.Field` marks a control's wrapper when `changed` is true. The host owns its
values, persistence and writes.

Server-rendered pages can use `bindSave` from `@yaks/ux/save`. It groups named
controls in `form[data-save]`, counts changed names, and marks their fields. One
bar saves page forms together. Dialog forms save individually and can place
their actions with `Save.Slot`. A radio group is one change. The `data-save`
value is a stable draft place for that form. Drafts supply reactive
`text(place)` and synchronous `type(place, text)`; an optional asynchronous
`spend(place)` acknowledges clearing before `saved()` runs. The
[@yaks/draft](../draft/README.md) desk supplies these methods and recovery.

```ts ignore
// In a connected page, with a durable draft desk supplied by its host:
import { bindSave } from '@yaks/ux/save'
let binding = bindSave(document, {
  drafts,
  save: async (form, body) => {
    let response = await fetch(form.action, { method: 'POST', body })
    if (!response.ok) throw new Error('Your changes could not be saved.')
  },
})
// Before replacing the page's forms:
binding.close()
```

The controls say “Saving…” while the write is out, then show the receipt or
refusal. A field's draft stays until its write is confirmed. Newer edits remain
pending and Discard restores the last submitted values. A form with
`data-save-reset` clears its confirmed edits back to their initial values, for
fields such as pasted keys.

## Refining a list

`Refine` narrows and orders a list. Its field holds conditions as pills and
searches the text for any other words; the orders beside it are a short list the
owner names. It is controlled by `Refine{q, sort}`, where `q` is one query in
the [@yaks/query](../query/README.md) grammar and `sort` is an order's key. Its
suggestions come from the `rows` it is given: the components they carry and the
values those hold. A person who knows the grammar can type a condition instead.

A page drawn on a server uses `RefineForm` from `@yaks/ux/refine-form` and loads
`@yaks/ux/refine-browser`, which keeps the choice in the page's address as `q`
and `sort`. Its `view` says where the rows are:

- **The server answers the query** (`action`, `from`): the list is asked again
  in place at `action`, so a list longer than a page is narrowed whole. `from`
  answers the rows suggestions are read from, as JSON, once the field is
  reached.
- **The page holds every row** (`items`): rows are matched where they are. Each
  says what it carries with `carries({…})`; a table's rows are read by their
  headings. Leave out `orders` where the table's own headings sort it.

## Sorting tables

`Sort` draws a controlled table with keyboard-reachable header buttons. It reads
`Sort{column, direction}` from `e` and emits a replacement bundle through
`onChange`. `sortAt(owner)` names its page entity. Pressing a new column sorts
ascending; pressing it again reverses the direction, shown beside its heading
and through `aria-sort`.

Supply `cols`, `heads` and `rows`. Each row has `values` (raw strings, numbers,
or null) and `content` (one or more `Table.Row` elements). Money, counts and
timestamps are numbers; formatting belongs in the content. Related detail rows
move with their parent. Equal values retain input order, and null values stay
last in either direction.

Server-rendered pages use `bindSort(root, {read, write})` from `@yaks/ux/sort`.
The host reads and writes bundles in its page graph; the binding orders the same
row groups without replacing their content. It returns listener cleanup.

## Sending a form

A server-rendered page loads `@yaks/ux/sending` once, and a form the browser
sends shows it in the frame of the press: the pressed button (else the form)
takes `aria-busy="true"` until the next page replaces this one. A send a script
prevents, one into another tab and a dialog's close are left to the page. A page
restored by Back drops the mark.

## Writing and sending

A composer (@yaks/ui `Composer`) sends its form on Enter; Shift+Enter starts a
new line, and the Enter that ends a composition (an IME, a phone's keyboard)
only ends it. A part drawn in the browser asks `sends(event)` from
`@yaks/ux/composer` of its own keys. A server-rendered page loads
`@yaks/ux/composer-browser` once, which binds every `Composer_Field` it holds
and every one a later page swaps in (`composing(document)`); a field whose own
handler took the key is left to it. The field grows with its lines by CSS alone.

## Choosing one of several

A Select (@yaks/ui `Select`) opens the kit's list of its choices: arrow keys,
Home and End walk it, typing the start of a choice's words finds it, Enter,
Space or a click picks it, and Escape shuts it and gives the focus back to the
box. Under a fine pointer `selecting(document)` from `@yaks/ux/select` opens
that list in place of a native select's own; a pick sets the select's value and
fires `input` and `change`, so a form sends it and a script hears it as before.
A phone keeps the browser's own sheet. A Select whose choices are links (a
`Menu.Fold` holding `Select.Button` and `Select.List`, as the space switcher is)
is walked the same way, Down on its box opening it. A server-rendered page loads
`@yaks/ux/select-browser` once; a page drawn in the browser calls
`selecting(document)` as it mounts.

## Face tagger

`bindFaceTagger(root, {store, api, photo, people, label, portrait})` from
`@yaks/ux/face-tagger` mounts a photo with its live face boxes. Pass the app's
`client.js` store, the app's API directory as a URL, and
`photo: {eid, url, alt}`. Set `people` to the component that describes a person
in the app. `label(row)` may supply their display name.

Choosing a person records a confirmation and offers similar untagged faces. You
can reject individual suggestions before confirming the rest. Set
`portrait: {component, property}` to fill an empty person portrait from their
best confirmed crop. The returned function unmounts the tagger and closes its
subscriptions.

## Sidebar navigation

Bind `bindSidebar(document, graph)` once per document. Give the sidebar
`data-sidebar` with its owner's id and include `uxDoc` in the page graph.
`Sidebar{current, collapsed, shut, open, folding}` lives there across page
swaps. The toggle of a `SideNav.Group` sets `open`, and choosing a page in its
tree opens it. A view drawn in place can name its canonical link with
`chooseSideLink`. Only a toggle starts the fold transition. A held page receives
the graph's choice before the navigator applies its markup.

Render the person's saved folds on the server. Run `sidebarScript()` in an
inline `FIRST_PAINT` script after the links and in the picture's `prepare` hook.
The same kit projection restores the folds and resolves the destination from the
address before measurement. Only the folds persist between documents.

## Point to a region, entity or control

Call `bindHighlights(document)` from `@yaks/ux/highlight` once when a page
starts. It follows `#highlight=` links on load and navigation, including when
the item renders later. The function it returns stops listening.

`highlight(document, ref, note?)` scrolls to a screen reference, outlines the
target and optionally shows a short plain text note. A click or Escape dismisses
it. The return value is a URL for the same target, or `null` if the target is
missing. The note stays on this page. To create a link without opening it, use
`highlightLink(url, ref)` with the page’s absolute URL.
