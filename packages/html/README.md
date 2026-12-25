# @yaks/html

Renders graph records as HTML strings, using the same view functions as
`@yaks/react` and `@yaks/text`.

A [registry](../render/README.md) holds the view functions and the predicates
that select one for a [bundle](../graph/README.md#data-model); the
[vocabulary](../vocab/README.md#vocabulary) describes the bundle's components.

## Render a view

`render(registry, bundle, view, vocab, ctx?)` uses `@yaks/react` for view
selection and tree construction, then React's server renderer for serialization.
An unmatched view returns an empty string.

```ts
import { render } from '@yaks/html'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let registry = define([{
  view: 'Tile',
  match: true,
  render: (b, h) => h('p', { title: 'a"b' }, b.entity.eid),
}])
let vocab = loadVocab([])
let page = { entity: { eid: 'a&b' } }
equal(
  render(registry, page, 'List.Tile', vocab),
  '<p title="a&quot;b">a&amp;b</p>',
)
equal(render(registry, page, 'Board', vocab), '')
```

Dotted views, fallback views and property context follow `@yaks/render`. Text
and attribute values are escaped by React's serializer; void elements, boolean
attributes and nested children use its HTML semantics. Renderers own their tags,
props and URL policy, just as they do in the browser. Event handlers are not
serialized, including portable editor actions, and no client script or hydration
is added. Property lists compose their editors through the same registry; pass
`readOnly: true` to display values instead of controls.

## Trusted HTML

`raw(html)` from `@yaks/html/raw` puts HTML the application generated into a
view as it stands, without a wrapping element. Everything else in the view is
still escaped. `markup(node)` serializes a React node that holds such fragments.

```ts
import { createElement as h } from 'react'
import { markup } from '@yaks/html'
import { raw } from '@yaks/html/raw'
import { equal } from '@yaks/testing'

equal(
  markup(h('p', null, 'a&b ', raw('<i>c</i>'))),
  '<p>a&amp;b <i>c</i></p>',
)
```

A view that imports `raw` from `@yaks/html/raw` loads neither renderer.

## Draw into a document

In the browser, `fragment(doc, node)` from `@yaks/html/dom` draws the same view
as the document's own nodes, through React DOM, which the page already loads.
React's server renderer is far larger and is never sent to a browser.

```ts
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { fragment } from '@yaks/html/dom'
import { raw } from '@yaks/html/raw'
import { equal } from '@yaks/testing'

let { document } = parseHTML('<!doctype html><body></body>')
document.body.append(
  fragment(document, h('p', null, 'a&b ', raw('<i>c</i>'))),
)
equal(document.body.innerHTML, '<p>a&amp;b <i>c</i></p>')
```

## Parse HTML

`@yaks/html/parse` reads HTML without a DOM. `parseDocument` builds the tree,
`select` and `matches` apply CSS selectors to it, and `elements` walks it in
document order, leaving a `<template>`'s contents inside the template.

```ts
import { elements, matches, parseDocument, select } from '@yaks/html/parse'
import { equal } from '@yaks/testing'

let { children } = parseDocument(
  '<ul><li class="on">a</li><li>b</li><template><li>c</li></template></ul>',
)
let [on] = select('li.on', children[0])
equal([on.name, matches(on, '.on')], ['li', true])
equal(elements(children, (el) => el.name == 'li').length, 2)
```

## Exports

| Import             | What it offers                                   |
| ------------------ | ------------------------------------------------ |
| `@yaks/html`       | `render`, `markup`, `raw`                        |
| `@yaks/html/dom`   | `fragment`                                       |
| `@yaks/html/raw`   | `raw`                                            |
| `@yaks/html/parse` | `parseDocument`, `select`, `matches`, `elements` |

`@yaks/html/escape` is `esc(s)`, text escaped for HTML and quoted attributes on
server and browser, and `unesc(s)`, which reads it back.

## Limits

The caller supplies the registry, vocabulary and context; this package neither
loads entities nor persists edits. For portable renderer selection and editor
contracts, see [@yaks/render](../render/README.md).

`render` and `markup` need no DOM or runtime globals, so they run in Deno, Node,
browsers and workers; `fragment` draws into the document it is given. `react`
and `react-dom` must resolve to the same React instance.
