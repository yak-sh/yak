# @yaks/copy

An app's copy: the words its pages show, kept apart from the markup that shows
them. The copy lives in `copy.json` at the app's root as keyed snippets, and an
element names the snippet it shows by key. This package is pure logic and data:
it takes and returns strings and values, and reads no file and touches no page.

## The file

`copy.json` is a JSON object of snippets. A nested object reads as dotted keys,
so `hero.title` is `{"hero": {"title": "…"}}`, and a key written with its dots,
`{"hero.title": "…"}`, reads the same. A snippet's value is plain text.

```json
{
  "cost": {
    "note": "A space is your address, like %{yours}, with its apps, their data and the people you invite.",
    "limits": "Tax is included. Going over a limit never deletes your apps or data. %{plans}.",
    "plans": "Compare plans and limits"
  }
}
```

The file is written one snippet per line, so a text merge of two edits works by
key: two people changing different snippets change different lines.

## Lists

A list is a JSON array of snippets, so its items can be added, removed and
moved: `"always": {"items": ["Members", "Visitors"]}`. The element holding the
items names it with `data-copy-list`, and each of its child elements is an item,
plain text with no slots. A page draws an item for each snippet, each as its
first item is written.

```html
<ul data-copy-list="always.items">
  <li class="Plan_Item"></li>
</ul>
```

## Slots

A link, a bold word or a part inside a sentence is a named slot in the value,
`%{name}`, as Rails interpolates. The element's own child marked
`data-copy-slot="name"` fills it, and that child can carry a snippet of its own:
above, `%{plans}` is filled by the link, whose text is `cost.plans`. `%%{name}`
is the text `%{name}`, and a lone `%` is just a percent sign.

## An element's names

| attribute                  | names                                                   |
| -------------------------- | ------------------------------------------------------- |
| `data-copy="<key>"`        | the snippet that is the element's text                  |
| `data-copy-<attr>="<key>"` | the snippet that is its attribute `<attr>`'s value      |
| `data-copy-slot="<name>"`  | the slot of its parent's snippet that the element fills |
| `data-copy-list="<key>"`   | the list whose items are the element's children         |

`<attr>` is any attribute whose value is words: `alt`, `placeholder`, `title`,
`aria-label`, a meta tag's `content`. `slot` and `list` are the names taken.

```html
<p data-copy="cost.limits">
  <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans"></a>
</p>
<input data-copy-placeholder="search.hint">
```

## Calls

| call                         | what it does                                                       |
| ---------------------------- | ------------------------------------------------------------------ |
| `parse(text, file?)`         | a file's text as its value; blank text is an empty file            |
| `read(copy, key)`            | the snippet at a key, or `undefined`                               |
| `items(copy, key)`           | the list at a key, its snippets in order, or `undefined`           |
| `valueAt(copy, key)`         | what a key holds: a snippet or a list                              |
| `same(a, b)`                 | whether two values are the same snippet or the same list           |
| `keys(copy)`                 | every snippet's and list's key, in the file's order                |
| `fill(value, values)`        | the snippet's parts in order: text, and each slot's given value    |
| `slots(value)`               | the slots a snippet names                                          |
| `join(parts)`                | a snippet from `fill`'s parts: text escaped, each slot by name     |
| `set(text, changes)`         | the file's text with keys set, a list whole, order and indent kept |
| `format(copy, indent?)`      | a value as file text, one snippet per line                         |
| `merge(ours, theirs, base?)` | the file with each key `theirs` changed from `base` laid over it   |
| `marks(attributes)`          | the keys and slot an element's attributes name                     |
| `names`                      | the attribute names themselves                                     |

```ts
import { fill, parse, read, set } from '@yaks/copy'

let text = '{\n  "cost": {\n    "plans": "Compare plans and limits"\n  }\n}\n'
let copy = parse(text)
read(copy, 'cost.plans') // 'Compare plans and limits'
fill('Tax is included. %{plans}.', { plans: 'LINK' }) // ['Tax is included. ', 'LINK', '.']
set(text, { 'cost.free': 'Your first space is free.' })
// cost.free joins the cost object, after plans
```

`fill` takes any value for a slot, so a page passes its own child (a DOM node, a
JSX element) and places the parts it gets back. A slot given no value stays as
its `%{name}`, so a missing part shows by name rather than as a gap.

`merge` is how `yak admin push` keeps an edit made on an app's page: `ours` is
the checkout's file, `theirs` the live one, and `base` the newest version both
have held. A key `theirs` left as `base` had it keeps `ours`'s text; any other
key takes `theirs`'s. With no base, every key `theirs` holds is its own.

`set` keeps a key where it is. A new key goes at the end of the deepest object a
leading part of it names (`cost.free` into `cost`), or at the end of the file
when none does. A key that is a whole number (`"1"`) is read first in its
object, as JSON objects order them in JavaScript.

## The cold reader

A writer who knows how a page was made can't see the lines that only make sense
to someone who was there: "No photos of children, ever!" answers a question
nobody asked, and "Sold out marks come straight from the stall." explains the
system. A model that knows nothing of it finds them odd.

`coldReader(ask)` reads a page that way, one model call per page. It is given
the page as a visitor sees it, `{text, for}`: its visible text, and who it is
for in the person's own words, never a brief an agent wrote. `ask` sends `COLD`
(the reader's instructions) and the page to a model and answers the reply's
text; `odd` reads the reply as the lines the page holds that a visitor would
find odd, each `{line, why}`. A line the page does not hold is dropped.

```ts
import { coldReader, oddLines } from '@yaks/copy'

// A model that finds the stall's second line odd.
let ask = () =>
  Promise.resolve(
    '{"odd": [{"line": "Sold out marks come straight from the stall.", "why": "explains the system"}]}',
  )
let read = coldReader(ask)
let odd = await read({
  text: 'Wren’s Stall\nSold out marks come straight from the stall.',
  for: 'my farm stand',
})
oddLines(odd) // '- "Sold out marks come straight from the stall." (explains the system)'
```

An app no browser has opened is read from its files: `appWords(files)` is the
words its pages show (`copy.json`'s snippets, the text and worded attributes of
markup, the text between JSX tags), a line each, and `isWorded(path)` says which
files hold any. `onPage(odd, text)` keeps the lines of such a read that one page
shows.

app_preview reads an app's words as it starts, beside its build and its browser,
and says the lines each page it renders shows (workers/yak/preview.ts). The
behavior trials score each app an attempt built with it (@yaks/trial/run).
