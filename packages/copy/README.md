# @yaks/copy

An app's copy as a file of keyed snippets: read by key, filled by slot, set by
key, one snippet per line. This package also plans translations of it and reads
a page for lines a visitor would find odd. It takes and returns strings and
values: it reads no file, touches no page and calls no model of its own.

An app's **copy** is the words its pages show, kept apart from the markup that
shows them, in `copy.json` at the app's root. A **snippet** is one piece of it,
plain text under a **key**, and an element names the snippet it shows by key. A
**list** is a JSON array of snippets under one key. A **slot** is a named place
in a snippet, `%{name}`, that an element or value fills.

```ts
import { fill, parse, read, set } from '@yaks/copy'
import { equal } from '@yaks/testing'

let text = '{\n  "cost": {\n    "plans": "Compare plans and limits"\n  }\n}\n'
let copy = parse(text)
equal(read(copy, 'cost.plans'), 'Compare plans and limits')
equal(fill('Tax is included. %{plans}.', { plans: { a: '/pricing' } }), [
  'Tax is included. ',
  { a: '/pricing' },
  '.',
])
// cost.free joins the cost object, after plans
equal(
  set(text, { 'cost.free': 'Your first space is free.' }),
  '{\n  "cost": {\n    "plans": "Compare plans and limits",\n' +
    '    "free": "Your first space is free."\n  }\n}\n',
)
```

## The file

`copy.json` is a JSON object of snippets. A nested object reads as dotted keys,
so `hero.title` is `{"hero": {"title": "…"}}`, and a key written with its dots,
`{"hero.title": "…"}`, reads the same.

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

A list's items can be added, removed and moved:
`"always": {"items": ["Members", "Visitors"]}`. The element holding the items
names it with `data-copy-list`, and each of its child elements is an item, plain
text with no slots. A page draws an item for each snippet, each as its first
item is written.

```html
<ul data-copy-list="always.items">
  <li class="Plan_Item"></li>
</ul>
```

## Slots

A link, a bold word or a part inside a sentence is a slot in the snippet,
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

## Functions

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
| `withCopy(copy, changes)`    | a copy of the value with keys set                                  |
| `format(copy, indent?)`      | a value as file text, one snippet per line                         |
| `merge(ours, theirs, base?)` | the file with each key `theirs` changed from `base` laid over it   |
| `changeNote(changes)`        | what an edit changed, said from each value before and after        |
| `edited(sent)`               | an edit a page sent, bounded for `noting`, or `null`               |
| `noting(run)`                | a writer of an edit's note, `run` asking a model                   |
| `marks(attributes)`          | the keys and slot an element's attributes name                     |
| `names`                      | the attribute names themselves                                     |

### Reading

```ts
import { items, keys, marks, parse, slots, valueAt } from '@yaks/copy'
import { equal } from '@yaks/testing'

let copy = parse('{"a": "%{plans}, please", "always.items": ["Members"]}')
equal(keys(copy), ['a', 'always.items'])
equal(items(copy, 'always.items'), ['Members'])
equal(valueAt(copy, 'a'), '%{plans}, please')
equal(slots('%{plans}, please'), ['plans'])
equal(marks({ 'data-copy': 'cost.plans', 'data-copy-alt': 'cost.photo' }), {
  text: 'cost.plans',
  attrs: { alt: 'cost.photo' },
})
```

### Filling slots

`fill` takes any value for a slot, so a page passes its own child (a DOM node, a
JSX element) and places the parts it gets back. A slot given no value stays as
its `%{name}`, so a missing part shows by name rather than as a gap. A string
given for a slot joins the text around it. `join` is the reverse, and escapes a
`%{name}` that was only text.

```ts
import { fill, join } from '@yaks/copy'
import { equal } from '@yaks/testing'

equal(fill('Hello, %{name}.'), ['Hello, %{name}.'])
equal(
  join(['Tax is included. ', { slot: 'plans' }, '.']),
  'Tax is included. %{plans}.',
)
equal(join(['100%{x}']), '100%%{x}')
```

### Writing and merging

`set` keeps a key where it is. A new key goes at the end of the deepest object a
leading part of it names (`cost.free` into `cost`), or at the end of the file
when none does. A key that is a whole number (`"1"`) is read first in its
object, as JSON objects order them in JavaScript.

`merge` keeps an edit made on an app's page when the app's files are pushed
again: `ours` is the file on disk, `theirs` the live one, and `base` the newest
version both have held. A key `theirs` left as `base` had it keeps `ours`'s
text; any other key takes `theirs`'s. With no base, every key `theirs` holds is
its own.

```ts
import { merge } from '@yaks/copy'
import { equal } from '@yaks/testing'

equal(
  merge(
    '{"a": "uno", "b": "two"}',
    '{"a": "one", "b": "dos"}',
    '{"a": "one", "b": "two"}',
  ),
  '{\n  "a": "uno",\n  "b": "dos"\n}\n',
)
```

## Languages

`copy.json` holds the app's default language. Each **translation** of it is a
file with the same keys, `copy.<lang>.json`, and `copy.locale.json` names the
default language, the others, and the source text each translated key was made
from. `language(tag)` returns a canonical language tag, or `undefined`.
`locales(text)` reads `copy.locale.json`, and `languagesOf` lists its languages,
the default first. `localeFile`, `copyLanguage` and `isCopyFile` name the files.

```ts
import {
  copyLanguage,
  isCopyFile,
  language,
  languagesOf,
  localeFile,
  locales,
} from '@yaks/copy'
import { equal } from '@yaks/testing'

equal(language('pt-br'), 'pt-BR')
equal(localeFile('sv'), 'copy.sv.json')
equal(copyLanguage('copy.sv.json'), 'sv')
equal(isCopyFile('index.html'), false)
equal(languagesOf(locales('{"default": "en", "languages": {"sv": {}}}')!), [
  'en',
  'sv',
])
```

### Choosing a visitor's language

`chooseLanguage(available, request)` takes the language the address names
(`?lang=`), else the remembered choice, else the first of the browser's
`Accept-Language` preferences that is available, else the first available.
`requestLanguage(request, mount)` reads those three from a `Request`, where
`mount` is the path the app is served under, and `languageCookie(mount)` names
the cookie that remembers the choice. `languageAt` is the address of a page in a
language. `browserLanguages(header)` lists a header's languages, the preferred
one first. `copyVariant(request, headers, mount)` answers the language a cached
page must be drawn again in: `headers` are the cached page's, whose
`x-yak-copy-languages` header lists what the app offers.

`localized(source, translation)` is the copy to draw: the translated snippets,
and the source wherever one is missing or has other slots or a different number
of list items (`compatible`).

```ts
import { chooseLanguage, languageAt, localized } from '@yaks/copy'
import { equal } from '@yaks/testing'

equal(chooseLanguage(['en', 'sv'], { browser: 'sv-SE,en;q=0.8' }), 'sv')
equal(chooseLanguage(['en', 'sv'], { explicit: 'fr' }), 'en')
equal(
  languageAt('https://ada.yaks.app/cookbook/', 'sv').href,
  'https://ada.yaks.app/cookbook/?lang=sv',
)
equal(localized({ a: 'Hi', b: 'Bye' }, { a: 'Hej' }), { a: 'Hej', b: 'Bye' })
```

### Translating

`translateFiles(before, files, translate, feedback?)` returns the translation
files and `copy.locale.json` to release with `files`, given the files of the
release they replace. It translates keys that are missing or whose source
changed, and keeps a translation a person corrected until its source changes. A
translation that would turn text into a `javascript:`, `vbscript:` or `data:`
address is refused.

`translate` is the caller's: one call per language, given the snippets to
translate. `translating(run)` makes one from a function that sends a chat
request to a model and returns its JSON reply, and asks once more for shorter
words when a translation is much longer than its source (`longTranslations`).

```ts
import { translateFiles } from '@yaks/copy'
import { equal } from '@yaks/testing'

let files = {
  'copy.json': '{"hello": "Hello"}',
  'copy.locale.json': '{"default": "en", "languages": {"sv": {}}}',
}
let out = await translateFiles(
  {},
  files,
  () => Promise.resolve({ copy: { hello: 'Hej' } }),
)
equal(out['copy.sv.json'], '{\n  "hello": "Hej"\n}\n')
```

`translationPlan(source, translated, origins?, previous?)` is the step inside
it: which keys are still current and which are `pending`.
`translated(plan, answer)` applies an answer to the pending keys, and throws
when a snippet's slots changed.

```ts
import { translated, translationPlan } from '@yaks/copy'
import { equal } from '@yaks/testing'

let plan = translationPlan({ a: 'One', b: 'Two' }, { a: 'Ett' })
equal(plan.pending, { b: 'Two' })
equal(translated(plan, { b: 'Två' }).current, { a: 'Ett', b: 'Två' })
```

## The cold reader

A **cold reader** is a model that knows nothing of how a page was made and reads
it as a visitor does. A writer who knows how a page was made can't see the lines
that only make sense to someone who was there: "No photos of children, ever!"
answers a question nobody asked, and "Sold out marks come straight from the
stall." explains the system. A cold reader finds them odd.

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
shows. A single word counts as shown only where it is a label of its own, so a
key such as `health` is not taken for the label "Spiritual health".

```ts
import { appWords, isWorded, onPage } from '@yaks/copy'
import { equal } from '@yaks/testing'

let words = appWords({
  'index.html': '<h1>Recipes</h1><input placeholder="Search">',
  'copy.json': '{"a": "Add one"}',
})
equal(words, 'Add one\nRecipes\nSearch')
equal(isWorded('style.css'), false)
equal(onPage([{ line: 'Elsewhere', why: 'x' }], words), [])
```

`COLD` and `coldAsk(page)` are the instructions and the page as `coldReader`
sends them, and `odd(reply, page)` reads a reply, for a caller that makes the
model call itself.
