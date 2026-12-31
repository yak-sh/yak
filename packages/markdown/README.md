# @yaks/markdown

Parses GitHub Flavored Markdown (GFM) into tokens and draws them as element
nodes through any [rendering host](../render/README.md), in a browser or in
[@yaks/tui](../tui/README.md) in a terminal. It parses with Marked, never
generates HTML strings, and does not store or fetch documents. HTML in a
document is literal text.

A **token** is one parsed piece of a document, Marked's `Token`. A **ref** is an
entity id written in prose: a [human id](../id/README.md) (`T-123`), a
[short handle](../id/README.md) (`#a3f19c024b`), an
[eid](../graph/README.md#data-model) that is a UUID, or a 40- or 64-character
SHA. A ref parses as a token of its own; ids in code stay literal.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '@yaks/markdown'
import { match } from '@yaks/testing'

let page = renderToStaticMarkup(
  h(Markdown, { source: '# Hello\n\n**Shared** rendering.' }),
)
match(page, /<h1 [^>]*>Hello<\/h1>/)
match(page, /<strong [^>]*>Shared<\/strong> rendering\./)
```

## React components

`Markdown` draws a whole document, in a `div.Markdown` of its own.
`MarkdownInline` draws one line's inline markup in a `span`, for a label in a
button; its ids stay words, and with `flat` its links and images do too, for a
line that is itself a link. `Bold`, `Italic`, `Heading`, `Code`, `CodeBlock` and
`Link` are the elements on their own. Creating a node does not mount it: the
application passes it to a browser renderer or a `@yaks/tui` screen, and
terminal escape sequences come from the terminal renderer.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Heading, Link, MarkdownInline } from '@yaks/markdown'
import { equal, match } from '@yaks/testing'

let title = renderToStaticMarkup(h(Heading, { level: 2 }, 'Plan'))
match(title, /^<h2 [^>]*>Plan<\/h2>$/)

let label = renderToStaticMarkup(
  h(MarkdownInline, { source: '[the plan](https://x.app/) today', flat: true }),
)
equal(label, '<span>the plan today</span>')

let link = renderToStaticMarkup(h(Link, { href: 'javascript:alert(1)' }, 'no'))
equal(link.includes('href'), false)
```

## Parsing and drawing without React

`@yaks/markdown/structural` holds everything below that does not need React; the
root exports it too. `parse(source)` returns the tokens. By default a single
newline is a line break, which suits chat messages; pass `{ breaks: false }` for
a document whose prose wraps across source lines. `parseInline(source)` parses
one line's inline markup with no paragraph around it.

`render(tokens, h)` draws the tokens through a host `h`, inside a
`div.Markdown`; `blocks(tokens, h)` returns the same blocks without it, for a
caller that holds them in its own element.

```ts
import { blocks, parse, render } from '@yaks/markdown/structural'
import { h, plain } from '@yaks/text'
import { equal } from '@yaks/testing'

let tokens = parse('one\ntwo')
equal(plain(render(tokens, h)), 'one\ntwo')
equal(plain(blocks(tokens, h)), 'one\ntwo')

let types = (source: string, breaks: boolean) =>
  (parse(source, { breaks })[0] as { tokens: { type: string }[] }).tokens
    .map((t) => t.type)
equal(types('one\ntwo', true), ['text', 'br', 'text'])
equal(types('one\ntwo', false), ['text'])
```

The elements cover headings, emphasis, strike, inline and fenced code, links,
lists and task lists, quotes, rules, tables and line breaks. A picture kept in
the page's own blob store (a `/blob/<sha>` path) is shown; any other image
becomes a link carrying its alt text, so drawing fetches nothing remote. A
terminal lays tables out in aligned, wrapped columns, and a narrow one as header
and value records.

`code(text, language)`, an option of `render` and `blocks`, colors a fenced
block: it returns runs of `{ text, classes }`. Without it code is plain.

## Parts

A **part** is something a text shows in place: a fenced block whose language is
`show`. Its body is a ref (a stored entity), a
[query](../query/README.md#query-model) (its rows, in an app's store when
written `<app>: <query>`), or a JSON bundle that is not stored, which
`{"$name": {…}}` names for other parts to read. The word after `show` asks for a
view. `partOf(text, info)` reads one block, and `parts(source)` lists a text's
parts so a host can read what they name before drawing.

A host draws parts by passing `{ part }` to `render` or `blocks`. Without it,
and for a body that is none of the three, the block is drawn as code.

````ts
import { blocks, parse, parts } from '@yaks/markdown/structural'
import { h, plain } from '@yaks/text'
import { equal } from '@yaks/testing'

let text = [
  'Here it is:',
  '```show',
  'T-12',
  '```',
  '```show Tile',
  'recipes: .recipe .limit=5',
  '```',
  '```show',
  '{"$rate": {"Slider": {"value": 5}}}',
  '```',
].join('\n')
equal(parts(text), [
  { id: 'T-12' },
  { view: 'Tile', app: 'recipes', query: '.recipe .limit=5' },
  { bundle: { Slider: { value: 5 } }, name: 'rate' },
])
let part = (p: { id?: string }) => h('p', null, p.id ? `[${p.id}]` : '[part]')
equal(
  plain(blocks(parse(text), h, { part })),
  'Here it is:\n\n[T-12]\n\n[part]\n\n[part]',
)
equal(parts('```show\nnot one of them\n```'), [])
````

## Refs and eids

The host of a page says where each ref leads with `Refs`,
`(id) => href | undefined`, passed as `{ refs }`. A ref the host can open is an
`a.Body_Ref` carrying `data-ref`; one it cannot open stays words, and with no
`refs` every ref is words. A code span holding a hex word, the way a commit is
quoted, is asked about too. `[words](T-123)` is a link to a ref. React
components take the same options from the `Host` context.

An eid is never drawn whole. `Ids`, `(eid) => id | undefined`, passed as
`{ ids }`, names it with the entity's human id; otherwise it is drawn as its
short handle, and `data-ref` keeps the eid.

`drawn(source, ids)` does the same to the text itself, for a model or a
printout, and `shown(id, ids)` is the form one id takes. `eids(source)` lists
the eids, so a host can read them before drawing. `mentions(tokens)` lists what
a document points at, entities and addresses, and `named(href)` says whether a
link's target is a ref.

```ts
import { drawn, eids, mentions, parse, shown } from '@yaks/markdown/structural'
import { equal } from '@yaks/testing'

let eid = '352e9920-08ae-436c-94e2-14bd02a37b2d'
let ids = () => 'P-1'
equal(drawn(`see ${eid} and \`${eid}\``, ids), `see P-1 and \`${eid}\``)
equal(shown(eid), '#352e992008')
equal(eids(`see ${eid}`), [eid])
equal(mentions(parse('T-12, then [docs](https://yaks.app/docs)')), [
  { kind: 'entity', id: 'T-12' },
  { kind: 'link', href: 'https://yaks.app/docs' },
])
```

A **wiki link** is `[[Name]]`, drawn as written. `topicNames(source)` lists the
names, and `linked(source, at)` writes each one that `at` answers an eid for as
`[Name](<eid>)`; a store composing [@yaks/topic](../topic/README.md) does this
on the way in.

```ts
import { linked, topicNames } from '@yaks/markdown/structural'
import { equal } from '@yaks/testing'

let text = '[[Laurel Ridge]] and `[[code]]`'
equal(topicNames(text), ['Laurel Ridge'])
equal(linked(text, () => 'q1'), '[Laurel Ridge](q1) and `[[code]]`')
```

## Storing refs as eids

`typed(source)` lists the human ids and short handles typed in prose, and
`stored(source, eids)` replaces each one `eids` answers with that eid, leaving
the rest as typed. Stored text then names the entity in any store and under any
number. Given the text it replaces, `stored(source, eids, was)` swaps only the
ids the new text adds: an id `was` already kept as typed stays typed, so it is
never bound to whatever later takes that number.

```ts
import { stored, typed } from '@yaks/markdown/structural'
import { equal } from '@yaks/testing'

let eids = (id: string) => (id == 'T-12' ? 'e12' : undefined)
equal(typed('do T-12 before `T-13`'), ['T-12'])
equal(stored('do T-12, not T-99', eids), 'do e12, not T-99')
equal(stored('T-12 again', eids, 'T-12'), 'T-12 again')
```

`@yaks/markdown/graph` does this inside a
[graph](../graph/README.md#data-model). Its `plugins(host)` contributes a
`Prose` [plugin](../graph/README.md#data-model): every property that declares
`prose` in the [vocabulary](../vocab/README.md#vocabulary) keeps each ref as the
eid it names. A human id is swapped only where its letter is one the entity
answers to, so `K-12` in a sentence about schools is not taken for whatever
holds the number 12. An id naming nothing stays as typed.

## Sites and links

A link to another host opens in a new tab. `@yaks/markdown/away` decides it for
every link: `leaves(href, site)` is whether an `http` or `https` address is on a
host other than the page's own `site` (`www.` aside), and `away(props, site)`
adds `target="_blank" rel="noopener"` to such a link that names no target.
`render` and `blocks` take `{ site }`, and React components the `Site` context
(`@yaks/markdown/site`). Unset, the site is the location's host in a browser and
none on a server, where every address leaves.

```ts
import { away, leaves } from '@yaks/markdown/away'
import { equal } from '@yaks/testing'

equal(leaves('https://www.yaks.app/pricing', ['yaks.app']), false)
equal(away({ href: 'https://discord.com/x' }, ['yaks.app']), {
  href: 'https://discord.com/x',
  target: '_blank',
  rel: 'noopener',
})
```

`safeHref(href)` allows relative addresses and `http`, `https` and `mailto`
ones, and returns nothing for any other scheme or an address holding control
characters or spaces. `Link` and the renderer use it.

```ts
import { safeHref } from '@yaks/markdown/structural'
import { equal } from '@yaks/testing'

equal(safeHref('/pricing'), '/pricing')
equal(safeHref('javascript:alert(1)'), undefined)
```

## Previews and contents

`clip(source, most)`, at `@yaks/markdown/clip`, cuts one line of Markdown at the
last word within `most` characters as it reads, keeping links whole and closing
emphasis. `headings(tokens)` lists a document's headings with the ids `render`
gives them, for a contents list, and `slugs()` is the function that names them.

```ts
import { clip } from '@yaks/markdown/clip'
import { headings, parse, slugs } from '@yaks/markdown/structural'
import { equal } from '@yaks/testing'

equal(clip('It is **very much done** now', 12), 'It is **very**…')
equal(headings(parse('## Set up\n\n## Set up')), [
  { depth: 2, text: 'Set up', id: 'set-up' },
  { depth: 2, text: 'Set up', id: 'set-up-2' },
])
equal(slugs()('What’s new?'), 'whats-new')
```

`sections(source, most)`, at `@yaks/markdown/sections`, cuts a long document at
its second-level headings, for a reader that opens one piece at a time. A
section over `most` bytes is cut again at its subheadings, then between blocks.
The `lead` and the pieces joined give the document back.

```ts
import { sections } from '@yaks/markdown/sections'
import { equal } from '@yaks/testing'

let { lead, sections: cut } = sections('# Tea\n\n## Brew\n\nBoil.\n', 1000)
equal(lead, '# Tea\n\n')
equal(cut.map((s) => [s.id, s.body]), [['brew', '## Brew\n\nBoil.\n']])
```
