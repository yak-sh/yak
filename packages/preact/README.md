# @yaks/preact

Renders registry-selected views with Preact and binds them to an entity store,
with subscriptions scoped to mounted components. The package stores no entities
and persists no edits.

## Terms

- A [bundle](../graph/README.md#data-model) is one entity's components as a JSON
  object. A [registry](../render/README.md#selection), a **view** and a
  **renderer** are [@yaks/render](../render/README.md)'s.
- A **portable renderer** builds its tree with the `h` it is handed, so any host
  of @yaks/render draws it.
- A **native renderer** (`ComponentRenderer`) is `{view, match, Render}`, where
  `Render` is a Preact component with hooks and state of its own.
- A **store** is a synchronous function from an eid to its bundle, with an
  optional `subscribe(eid, notify)` that returns an unsubscribe.
- The **bound `Entity`** is the component `entity` makes from a registry, a
  vocabulary and a store: `<Entity eid='a' view='Tile'/>`.

## Binding a store

`entity` makes the bound `Entity`. Make it once, outside any component's render.
It reads the store again on each notification, and once after subscribing, so a
change between the first render and the subscription is seen. It draws nothing
for a missing bundle or an unmatched view, and releases its listener when the
eid changes or it unmounts. Without `subscribe`, a parent's render still reads
the store again.

```ts
import { entity } from '@yaks/preact'
import { draw } from '@yaks/preact/draw'
import { define } from '@yaks/render'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { h } from 'preact'
import { parseHTML } from 'linkedom'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
  },
})
let registry = define([{
  view: 'Tile',
  match: parse('.doc'),
  render: (b, h) => h('h2', null, (b.doc as { title: string }).title),
}])
let bundles = new Map([['a', {
  entity: { eid: 'a' },
  doc: { title: 'Soup' },
}]])
let changed = () => {}
let Entity = entity({
  registry,
  vocab,
  store: (eid) => bundles.get(eid),
  subscribe: (_eid, notify) => {
    changed = notify
    return () => {
      changed = () => {}
    }
  },
})

let { document } = parseHTML('<main></main>')
Object.assign(globalThis, { document: document })
let root = document.querySelector('main')!
let stop = draw(h(Entity, { eid: 'a', view: 'Tile' }), root)
equal(root.textContent, 'Soup')

bundles.set('a', { entity: { eid: 'a' }, doc: { title: 'Stew' } })
changed()
await new Promise((done) => setTimeout(done, 0))
equal(root.textContent, 'Stew')
stop()
delete (globalThis as { document?: unknown }).document
```

`draw` (`@yaks/preact/draw`) draws a node into an element of a tree the caller
paints itself (a test's document, a terminal, a native view) and answers what
takes it down. In a browser, `render` from `preact` does the same. Preact
creates elements through the global `document`, so outside a browser the caller
sets one, as these examples do with linkedom.

## Views, composition and edits

`render(registry, bundle, view, vocab, ctx?)` builds a Preact node directly, for
a caller that owns the subscription. A renderer draws another view of the same
bundle with `ctx.render(view, overrides?)`.

A portable `onChange` can be an [action](../render/README.md#actions). On the
control's change event this package calls `run(bundle, input)`, with a
checkbox's checked state or another control's value, and passes the patch to
`ctx.onPatch(patch, bundle)`; the application applies it. An edit that throws
sets and reports the control's validity message and calls `ctx.onError`.
Ordinary event functions pass through unchanged. `Events` is the type of these
callbacks.

```ts
import { render } from '@yaks/preact'
import { draw } from '@yaks/preact/draw'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { parseHTML } from 'linkedom'
import { equal } from '@yaks/testing'

let registry = define([{
  view: 'Card',
  match: true,
  render: (_b, h, ctx) => h('article', null, ctx?.render?.('Title')),
}, {
  view: 'Title',
  match: true,
  render: (b, h) =>
    h('input', {
      value: (b.doc as { title: string }).title,
      onChange: {
        name: 'retitle',
        run: (_: unknown, title: unknown) => ({ doc: { title } }),
      },
    }),
}])
let bundle = { entity: { eid: 'a' }, doc: { title: 'Soup' } }
let patches: unknown[] = []
let node = render(registry, bundle, 'Card', loadVocab([]), {
  onPatch: (patch) => patches.push(patch),
})

let window = parseHTML('<main></main>')
Object.assign(globalThis, { document: window.document })
let root = window.document.querySelector('main')!
let stop = draw(node, root)
let input = root.querySelector('input')!
input.value = 'Stew'
input.dispatchEvent(new window.Event('change'))
equal(patches, [{ doc: { title: 'Stew' } }])
stop()
delete (globalThis as { document?: unknown }).document
```

A native renderer is mounted, never called as a function: this package builds
`h(Render, {e: bundle, ...ctx})`, so Preact owns its hooks and identity, and a
change of component runs its cleanup. Both kinds of renderer live in one
registry. An application whose entities are not bundles registers
`ComponentRenderer<MyEntity>` and passes the typed entity as the sixth argument,
`render(registry, bundle, view, vocab, ctx, {e: mine, ...ctx})`: selection reads
the bundle and the component gets the entity.

```ts
import { type ComponentRenderer, render } from '@yaks/preact'
import { draw } from '@yaks/preact/draw'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { h } from 'preact'
import { useState } from 'preact/hooks'
import { parseHTML } from 'linkedom'
import { equal } from '@yaks/testing'

let Count: ComponentRenderer['Render'] = ({ e }) => {
  let [n] = useState(1)
  return h('b', null, `${e.entity.eid} ${n}`)
}
let registry = define([
  { view: 'Count', match: true, Render: Count } as ComponentRenderer,
])
let { document } = parseHTML('<main></main>')
Object.assign(globalThis, { document: document })
let root = document.querySelector('main')!
let stop = draw(
  render(registry, { entity: { eid: 'a' } }, 'Count', loadVocab([])),
  root,
)
equal(root.textContent, 'a 1')
stop()
delete (globalThis as { document?: unknown }).document
```

A bound `Entity` given `registry` as a function reads it at each render, so a
replaced registry draws on the next one. `@yaks/preact/renderer` names the
modules (`preact`, `preact/hooks`, `react` through `preact/compat`) a host hands
a loaded app's view, and `paint(view, props, into)` draws one.

## Drawing a page from a views module

A **views module** is a page script that exports `views`, a @yaks/render
registry, the way a package's `/views` facet does. The **page host**
(`@yaks/preact/host`) imports a views module, binds its registry into an
`Entity` and draws the page into a root element. The page keeps its client and
its page graph: the host is given them, as `client` or as `vocab`, `store` and
`subscribe`, and never creates or closes them.

`draw` returns what the root holds, so the page can wrap the `Entity` in its own
providers, such as [@yaks/ux](../ux/README.md)'s `Ux`. `page.registry()` is the
registry drawn now, and `page.close()` stops following writes and empties the
root. A `load` option replaces `import()`, as here, where the modules are
supplied in the example itself and one write to the draft is delivered:

```ts
import { host } from '@yaks/preact/host'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { h } from 'preact'
import { parseHTML } from 'linkedom'
import { equal } from '@yaks/testing'

let views = 'https://a.test/views.ts'
let module = (tag: string) => ({
  views: define([{
    view: 'Page',
    match: true,
    render: (b, h) => h('b', null, `${tag} ${b.entity.eid}`),
  }]),
})

let window = parseHTML('<main></main>')
let { document } = window
Object.assign(globalThis, { document })
Object.defineProperty(document, 'baseURI', { value: 'https://a.test/' })
let root = document.querySelector('main')!
let page = await host({
  root,
  views,
  vocab: loadVocab([]),
  store: (eid) => ({ entity: { eid } }),
  draw: (Entity) => h(Entity, { eid: 'soup', view: 'Page' }),
  load: (url) =>
    Promise.resolve(module(url.includes('yak-draft') ? 'new' : 'old')),
})
equal(root.textContent, 'old soup')

let write = new window.CustomEvent('yak-draft', {
  cancelable: true,
  detail: { files: [{ path: 'views.ts', sha: 'abc', url: views }] },
})
window.dispatchEvent(Object.assign(write, { reload: () => {} }))
await page.settled()
equal(root.textContent, 'new soup')
page.close()
delete (globalThis as { document?: unknown }).document
```

### A preview that takes a write in place

On a yaks.app draft preview link, each write to the app's draft reaches the page
as a cancelable `yak-draft` event on `window`, whose `detail.files` names each
file written, its sha, its address and the page entries its imports reach. When
a write reaches only the views module, the host cancels the event, so the page
does not reload, and then:

1. imports the new module from the views module's address with
   `?yak-draft=<sha>` added, so the browser imports it again;
2. replaces the registry and draws again into the same root, through the same
   Preact tree; the client, its socket and the page graph are never closed;
3. puts back the window's scroll, each scrolled element's scroll, and the
   focused element and its caret, wherever the draw replaced those elements.

A portable renderer's output is patched in place, so its elements, focus and
scroll stay as they are. A native renderer whose `Render` is a new function
remounts its subtree: Preact runs the old component's cleanup and mounts the new
one. State kept in the page graph survives the remount; state kept in hooks does
not. A component that skips its render (`memo`) draws the new renderers the next
time it renders.

A `vocab.json` write fetches the page vocabulary from `api/vocab.json` (override
with `vocabulary`, relative to the page's base URI). The client adopts it only
when every existing component keeps its declaration and only new components are
added. The graph, socket, watches and stored drafts stay open; new renderers
read the larger vocabulary. A changed or removed declaration reloads instead. A
write containing both vocabulary and views adopts the vocabulary first. The
`fetch` option supplies the vocabulary fetch in an in-process check.

When the new module throws on import, exports no registry, or throws during its
first draw, the host keeps the old registry, draws it again and calls the
event's `reload()`, the reload the page would have had, keeping its scroll and
typed fields. When writes land faster than their modules import, only the newest
is drawn. `taken(detail, views)` is the test the host applies: the sha to
import, or null.

A write that names any other file reaches the page's own handling: a stylesheet
the page links is swapped, and anything else reloads the page. That includes a
file the views module imports, `vocab.json`, and `index.html`. A change of page
vocabulary reloads too, since a running page graph keeps the vocabulary it was
created with.

The views module meets the page's own Preact and toolkit instances only when it
is compiled as its own page entry: load it from the page with
`<script type="module" src="views.ts"></script>` beside the main script, and do
not import it from the main script. yaks.app compiles each module script a page
loads as an entry that imports Preact, Signals and the `@yaks/` packages from
shared modules, and the new module imports the same shared modules. An app file
that both the main script and the views module import is bundled into each, so
keep state in the page graph, not in module variables. Outside a preview link no
`yak-draft` event arrives, and the host only draws.

## The example page

From this directory, `deno task example` serves a page with one portable
renderer, a function store and a button that updates it through `subscribe`. It
runs from this repository and isn't published.

## Exports

| export                    | what it holds                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `@yaks/preact`            | `entity`, `render`, `ComponentRenderer`, `HostRegistry`, the `Vocabulary` and `Registry` contexts |
| `@yaks/preact/host`       | `host`, `taken`, `addressed`                                                                      |
| `@yaks/preact/draw`       | `draw`, `paintFrames`, `frames`                                                                   |
| `@yaks/preact/renderer`   | `aliases`, `modules`, `paint`                                                                     |
| `@yaks/preact/test-utils` | Preact's `act`                                                                                    |

## Limits

The package applies no patch, keeps no entity and installs no global document.

## Compatibility

Deno and Node for module loading and rendering with an injected DOM; browsers
for mounting. Imports `preact` and `preact/hooks`, using the repository's Preact
10 version. Both names must resolve to the same Preact instance. A browser can
map them to esm.sh as the example does. The package itself has no Deno globals
and never installs a global document.
