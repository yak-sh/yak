# @yaks/text

Serializes element trees as Markdown or plain text, for mail, documents, a CLI
or a terminal. It is a rendering host for [@yaks/render](../render/README.md),
but imports no DOM or UI framework and stores no data.

An **element tree** is the objects this package's `h` returns: a tag, its props
and its children (`Node`). A **mode** is the format a tree is serialized as,
`'markdown'` or `'plain'` (`Mode`). `markdown` and `plain` serialize a tree:

```ts
import { h, markdown, plain } from '@yaks/text'
import { equal } from '@yaks/testing'

let node = h(
  'p',
  null,
  'Open ',
  h('a', { href: 'https://yaks.app' }, 'yaks.app'),
)
equal(markdown(node), 'Open [yaks\\.app](https://yaks.app)')
equal(plain(node), 'Open yaks.app (https://yaks.app)')
```

## Rendering a bundle

`render(registry, bundle, view, vocab, ctx?, mode?)` draws a
[bundle](../graph/README.md#data-model) with a [registry](../render/README.md)
and serializes the result. The first five arguments are those of the other
rendering hosts, and `mode` defaults to `'markdown'`.
`ctx.render(view, overrides?)` composes nested views through the same registry.
Every view is drawn with `readOnly: true`, nested ones included, so a portable
editor displays its value. A view nothing matches produces an empty string.

`tree` takes the same first five arguments and returns the element tree
unserialized, for a view that holds other entities' views as its children.

```ts
import { define } from '@yaks/render'
import { markdown, render, tree } from '@yaks/text'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let registry = define([{
  view: 'Tile',
  match: true,
  render: (b, h) => h('h2', null, b.entity.eid),
}])
let bundle = { entity: { eid: 'a' } }
let vocab = loadVocab([])
equal(render(registry, bundle, 'Tile', vocab), '## a')
equal(render(registry, bundle, 'Tile', vocab, {}, 'plain'), 'a')
equal(markdown(tree(registry, bundle, 'Tile', vocab)), '## a')
equal(render(registry, bundle, 'Missing', vocab), '')
```

## Elements

| Elements                                                              | Markdown                                 | Plain text            |
| --------------------------------------------------------------------- | ---------------------------------------- | --------------------- |
| `h1`–`h6`                                                             | Heading markers                          | Heading words         |
| `p`, `div`, `section`, `article`, `main`, `header`, `footer`, `aside` | Block spacing                            | Block spacing         |
| `ul`, `ol`, `li`                                                      | Bullets/numbering and nested indentation | Same list structure   |
| `dl`, `dt`, `dd`                                                      | One `term: value` line per property      | Same property lines   |
| `a`                                                                   | Link syntax                              | Label and destination |
| `code`                                                                | Backtick span                            | Literal code          |
| `pre`                                                                 | Fenced code                              | Literal code          |
| `strong`, `b`, `em`, `i`                                              | Emphasis markers                         | Words                 |
| `br`                                                                  | Hard line break                          | Line break            |
| `span` and unknown tags                                               | Children                                 | Children              |

Arrays flatten, numbers become words, and null, undefined and booleans are
empty. Inline siblings keep the spaces their renderer supplies, and the output
has no added trailing newline. Literal Markdown punctuation is escaped; code
chooses a delimiter longer than any backtick run in its content. An ordered list
honors an integer `start`. A plain link omits the destination when the label
already equals it. Event handlers and other props meant for a live DOM are
ignored.

```ts
import { h, markdown, plain } from '@yaks/text'
import { equal } from '@yaks/testing'

let list = h('ol', { start: 3 }, h('li', null, 'Sift'), h('li', null, 'Fold'))
equal(markdown(list), '3. Sift\n4. Fold')

let facts = h('dl', null, h('dt', null, 'Pages'), h('dd', null, 412))
equal(plain(facts), 'Pages: 412')

equal(markdown(h('code', null, 'a ` b')), '``a ` b``')
equal(markdown([h('em', null, 'a'), h('em', null, 'b')]), '*a*<!-- -->*b*')
```

Markdown uses an empty HTML comment between adjacent emphasis or code elements,
and between independent lists, so their delimiters do not merge. Nested emphasis
is written as inline HTML to keep its nesting. A consumer that removes HTML
loses those two distinctions.

## Content boundary

Every text node and `href` loses the whole C0, DEL and C1 control class before
formatting: tabs, literal newlines and control-character search highlights
included. Use `br` or block and list elements for line breaks, inside `pre` too;
only this package writes formatting newlines. Code and unknown wrapper elements
cross the same boundary. A link destination also has the characters that would
break Markdown's syntax encoded. No URL scheme policy is applied.

`safe(text)` and `safeHref(href)` are that boundary, exported:

```ts
import { h, plain, safe, safeHref } from '@yaks/text'
import { equal } from '@yaks/testing'

equal(safe('one\ttwo\nthree'), 'onetwothree')
equal(safeHref('https://yaks.app/\u001b'), 'https://yaks.app/')
equal(plain(h('pre', null, 'one', h('br', null), 'two\u0007')), 'one\ntwo')
```

## Possessives

`possessive(name)`, also at `@yaks/text/possessive`, makes a name possessive: a
name ending in `s` takes the apostrophe alone.

```ts
import { possessive } from '@yaks/text/possessive'
import { equal } from '@yaks/testing'

equal(possessive('Ada'), 'Ada’s')
equal(possessive('James'), 'James’')
```

## Runtime

Deno, Node, browsers and workers. Runtime dependencies are `@yaks/render` and
its portable matcher and vocabulary dependencies. React, LinkeDOM and the
Markdown parser are used only in tests.

`deno task test packages/text` runs an example for every element kind, covers
the control ranges and formatting edges, and compares one fixture renderer
mounted through React with the same renderer emitted as Markdown.

## Counts and dollars

`@yaks/text/money` writes numbers as a person reads them. A sum under a cent
keeps two figures. A price in whole cents is `amount`, and `priceTag` says it
with the interval it is charged over.

```ts
import { count, dollars, priceTag } from '@yaks/text/money'
import { equal } from '@yaks/testing'

equal(priceTag({ cents: 500, interval: 'month' }), '$5 per month')
equal([count(12345), dollars(4.216), dollars(0.00123)], [
  '12,345',
  '$4.22',
  '$0.0012',
])
```
