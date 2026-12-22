# @yaks/react

`@yaks/react` renders entities with React. It selects a view from a
[registry](../render/README.md), reads the entity from a store the application
supplies, and draws into a browser document or an in-memory tree.

```sh
deno add jsr:@yaks/react
```

## Terms

A [bundle](../graph/README.md#data-model) is one entity's components as a JSON
object. A [view, renderer and registry](../render/README.md) are @yaks/render's.
This package adds:

- A **component renderer** is a registration with a `Render` React component
  instead of a `render` function (`ComponentRenderer`). React owns its hooks and
  identity. Its props are the context, with the bundle as `e`. One registry may
  hold renderers and component renderers together (`HostRegistry`).
- A **store** is a synchronous read of one entity, `(eid) => bundle` or
  `undefined` when the store does not hold it (`Store`).
- A **subscribe** function watches one entity, `(eid, notify)`, and returns what
  stops watching (`Subscribe`).
- A **surface** is one React root over an element (`surface()`).

## Mounting an entity

`entity()` binds a registry, a vocabulary, a store and a subscribe function
once, and returns the `Entity` component. `<Entity eid view />` reads its own
bundle, draws nothing while the store does not hold it, and draws again when
notified.

```ts
import { createElement as h } from 'react'
import { install } from '@yaks/dom'
import { parse } from '@yaks/query'
import { define } from '@yaks/render'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { entity } from '@yaks/react'
import { surface } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'

let vocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
})
let title = 'Dune'
let notify = () => {}
let registry = define([{
  view: 'Tile',
  match: parse('.doc'),
  Render: ({ e }) => h('h2', null, (e.doc as { title: string }).title),
}])
let Entity = entity({
  registry,
  vocab,
  store: (eid) => ({ entity: { eid }, doc: { title } }),
  subscribe: (_eid, changed) => {
    notify = changed
    return () => {}
  },
})

let screen = install()
let view = surface(screen.root as unknown as Element)
try {
  await act(() => view.draw(h(Entity, { eid: 'a', view: 'Tile' })))
  equal(screen.root.textContent, 'Dune')
  title = 'Emma'
  await act(() => notify())
  equal(screen.root.textContent, 'Emma')
} finally {
  view.close()
  screen.free()
}
```

## Rendering one bundle

`render(registry, bundle, view, vocab, context?)` selects a renderer and returns
a React node, or `null` when none matches. Use it where the caller already holds
the bundle. A renderer's `h` builds React elements, and an `onPatch` in the
context receives what its edit controls write. `renderSelected()` builds the
node for a renderer the caller already selected.

```ts
import { define } from '@yaks/render'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { render } from '@yaks/react'

let registry = define([{
  view: 'Tile',
  match: true,
  render: (bundle, h) => h('b', null, bundle.entity.eid),
}])
let node = render(registry, { entity: { eid: 'a' } }, 'Tile', loadVocab([]))
equal(node?.type, 'b')
equal(render(registry, { entity: { eid: 'a' } }, 'Page', loadVocab([])), null)
```

Two React contexts let a host replace what mounted entities draw with: an
`Entity` reads `Registry` and `Vocabulary` first, and what it was bound with
when they hold nothing.

## Drawing into a tree

`@yaks/react/draw` draws into a browser element or an in-memory element, such as
one a terminal paints ([@yaks/dom](../dom/README.md)). Each draw commits before
it returns.

| Export                 | Does                                                         |
| ---------------------- | ------------------------------------------------------------ |
| `surface(into, fell?)` | Returns `draw(node)` and `close()` over one React root       |
| `draw(node, into)`     | Draws once and returns what takes it down                    |
| `render(node, into)`   | Draws into the element's retained root; `null` takes it down |
| `hydrate(node, into)`  | Attaches to existing HTML and retains the root               |

`fell(error)` receives an error React could not hand back to a `draw` call.

```ts
import { createElement as h } from 'react'
import { install } from '@yaks/dom'
import { equal } from '@yaks/testing'
import { draw } from '@yaks/react/draw'

let screen = install()
try {
  let close = draw(
    h('p', null, 'Ready'),
    screen.root as unknown as Element,
  )
  equal(screen.root.textContent, 'Ready')
  close()
  equal(screen.root.textContent, '')
} finally {
  screen.free()
}
```

## Following a draft

`@yaks/react/host` draws a page from a views module, a module exporting `views`,
a registry. A write to that module replaces the registry in place and keeps the
page's client, scroll and focus ([@yaks/render/host](../render/README.md)). The
example needs a browser that can import the module, so it does not run as a
test:

```ts ignore
import { createElement as h } from 'react'
import { host } from '@yaks/react/host'

let page = await host({
  client, // the page's @yaks/client
  root: document.querySelector('main')!,
  views: './views.js',
  draw: (Entity) => h(Entity, { eid: 'a', view: 'Tile' }),
})
```

## The entity being rendered

`Rendered` (`@yaks/react/rendered`) is a React context holding the eid of the
entity a component renderer is drawing, so a nested control can address it
without a prop.

```ts
import { createElement as h, useContext } from 'react'
import { install } from '@yaks/dom'
import { define } from '@yaks/render'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { render } from '@yaks/react'
import { draw } from '@yaks/react/draw'
import { Rendered } from '@yaks/react/rendered'

let Control = () => h('button', null, useContext(Rendered))
let registry = define([{
  view: 'Tile',
  match: true,
  Render: () => h(Control),
}])
let screen = install()
try {
  let close = draw(
    render(registry, { entity: { eid: 'a' } }, 'Tile', loadVocab([])),
    screen.root as unknown as Element,
  )
  equal(screen.root.textContent, 'a')
  close()
} finally {
  screen.free()
}
```

## Testing a view

`@yaks/react/testing` drives a view from a test.

- `await act(run)` draws what `run` changes at once and resolves when the
  renders and effects it scheduled have finished, in React's development and
  production builds alike. The test runner runs React's production build.
- `actNow(run)` runs one synchronous action and draws before it returns.
- `useValue(source)` reads mutable fixture state, a `{value, subscribe}` object.

```ts
import { createElement as h } from 'react'
import { install } from '@yaks/dom'
import { equal } from '@yaks/testing'
import { surface } from '@yaks/react/draw'
import { actNow, useValue } from '@yaks/react/testing'

let changed = () => {}
let count = {
  value: 1,
  subscribe: (listener: () => void) => {
    changed = listener
    return () => {}
  },
}
let Count = () => h('p', null, useValue(count))
let screen = install()
let view = surface(screen.root as unknown as Element)
try {
  actNow(() => view.draw(h(Count)))
  count.value = 2
  actNow(() => changed())
  equal(screen.root.textContent, '2')
} finally {
  view.close()
  screen.free()
}
```

## Limits

This package draws with React and holds no data. The query registry and edit
actions are [@yaks/render](../render/README.md)'s; the page's graph and live
subscriptions are [@yaks/client](../client/README.md)'s; Preact rendering is
[@yaks/preact](../preact/README.md)'s.

## License

Apache-2.0
