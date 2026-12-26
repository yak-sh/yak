---
doc:
  title: Copy and On-Page Editing
guide:
  slug: copy
  asks:
    - say: 'Let me change the welcome wording on the page without opening the code editor.'
      needs: ['file:copy.json']
  brief: copy.json, translations, and on-page editing
  description: >-
    An app's default copy kept in copy.json and translations in copy.<lang>.json, a
    key per snippet: nested objects and dotted keys, plain-text values, and
    named slots (%{name}) for a link or a bold word inside a sentence, and
    lists whose items can be added, removed and moved. Marking an element with
    data-copy, data-copy-list for a list, data-copy-<attr> for alt, placeholder, title,
    aria-label or a meta tag's content, and data-copy-slot; the platform
    fills each marked element as it serves the page, in previews too, and a
    key the file lacks leaves the element's own content. Text a script draws,
    read from the page’s language and marked the same way. Editing copy on the
    page: the pencil a member who writes the app sees, drafts kept as they
    type, and discarding them. Moving an existing app's
    text into copy.json when its owner asks.
---

# Copy and On-Page Editing

The map is at <https://yaks.app/docs.md>. This page covers an app's copy: the
file it is kept in, how a page names the snippets it shows, text a script draws,
and editing the copy on the page itself.

An app's **copy** is the words its pages show: headings, paragraphs, button
labels, placeholders, the page's title and description. Write a new app's copy
in `copy.json` rather than in its HTML and scripts. The person who owns the app
can then change any word where they see it, on the page, without asking you, and
a change of words never touches the markup.

Name the thing in UI copy. As Jeff put it, “try not to use pronouns in UI;
they're ambiguous”. A role field can say “Role”. An access option can say “All
of %{space}”. A refusal can name the affected app, space or record. Read labels
and messages on their own to check that the subject is clear.

## copy.json

`copy.json` sits at the app's root, beside `index.html`. It is a JSON object of
**snippets**, each a key and its text. A nested object reads as dotted keys, so
`cost.plans` is `{"cost": {"plans": "…"}}`, and a key written with its dots,
`{"cost.plans": "…"}`, reads the same. Group the keys by page and section:

```json
{
  "cost": {
    "title": "What it costs",
    "note": "A space is your address, like %{yours}, with its apps, their data and the people you invite.",
    "limits": "Tax is included. Going over a limit never deletes your apps or data. %{plans}.",
    "plans": "Compare plans and limits"
  }
}
```

Write it one snippet per line. When two people change different snippets, they
change different lines.

A snippet's value is plain text, never markup. A link, a bold word or any
element inside a sentence is a **slot**, `%{name}`, described below. `%%{name}`
is the literal text `%{name}`, and a lone `%` is a percent sign.

## Marking elements

An element names the snippet it shows with `data-copy`, and leaves its own text
out:

```html
<h2 data-copy="cost.title"></h2>
```

The platform fills each marked element from the release's `copy.json` as it
serves the page, so the page arrives with its words in it: a crawler, a link
preview and a page whose scripts have not run yet all read them. A preview of
the draft (`app_preview`) fills from the draft's copy files.

An attribute whose value is words names its snippet with `data-copy-<attr>`:

| attribute                  | names                                                   |
| -------------------------- | ------------------------------------------------------- |
| `data-copy="<key>"`        | the snippet that is the element's text                  |
| `data-copy-<attr>="<key>"` | the snippet that is its attribute `<attr>`'s value      |
| `data-copy-slot="<name>"`  | the slot of its parent's snippet that the element fills |

`<attr>` is any attribute that holds words: `alt`, `placeholder`, `title`,
`aria-label`, or a meta tag's `content`.

```html
<title data-copy="page.title"></title>
<meta name="description" data-copy-content="page.description">
<input type="search" data-copy-placeholder="search.hint"
  data-copy-aria-label="search.label">
<img src="team.jpg" data-copy-alt="about.photo">
```

A key the file does not have leaves the element as it was written, its own text
and attributes standing. With no `copy.json`, the markup keeps its own words.

## Shared page parts

Write a footer, header, navigation, or other repeated markup once as an HTML
fragment under `_partials/`. For example, put a footer in
`_partials/footer.html` and include it wherever it belongs on a page.

```html
<template data-include="footer"></template>
```

The platform replaces the template with that fragment from the same release or
draft as the page. The fragment can contain `data-copy` marks, which are filled
from the same language as the rest of the page. Relative URLs in the fragment
use the including page's base URL. Use letters, numbers, hyphens and underscores
in the name. A missing fragment leaves the template in place. Includes are
expanded once, on the server, in HTML from files and app workers.

## Slots

A slot is a named part of a snippet that an element fills. The marked element's
child with `data-copy-slot="<name>"` takes the place of `%{name}`, and that
child can name a snippet of its own:

```html
<p data-copy="cost.limits">
  <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans"></a>
</p>
```

With the `copy.json` above, this is served as

```html
<p
  data-copy="cost.limits">Tax is included. Going over a limit never deletes your apps or data. <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans">Compare plans and limits</a>.</p>
```

The sentence stays one snippet, so whoever edits it can move the link within it,
and the link keeps its address and its own snippet. A slot with no child to fill
it is shown as its `%{name}`, so a missing part shows by name rather than as a
gap.

Use a slot for anything inside a sentence that is not plain text: a link, a
`<strong>`, a number the page computes (`<span data-copy-slot="count">`).

## Lists

A list whose items the person may add to, remove or reorder is a JSON array of
snippets in `copy.json`, and the element holding the items names it with
`data-copy-list`. Its child elements are its items, each one plain text:

```json
{
  "always": {
    "title": "Free on every plan",
    "items": ["Members and invitations", "Visitors to your apps"]
  }
}
```

```html
<ul class="Plan_List" data-copy-list="always.items">
  <li class="Plan_Item"></li>
</ul>
```

The platform draws an item for each snippet in the list, each one as the first
item is written: its tag and attributes. Write one item and leave the rest to
the file. An item holds no slots and no element of its own; a list whose items
need a link or a bold word keeps each item a snippet of its own, as above.

## Translations

`copy.json` holds the default language. Each translation has the same keys in
its own file, such as `copy.sv.json`, `copy.es.json`, or `copy.lg.json`. Use
canonical BCP 47 language tags, such as `pt-BR` for Brazilian Portuguese.
Missing translated keys show their default text.

Ask the Operator to add a language to the app. To configure languages in files,
use `app_files` to add the language tag to `languages` in `copy.locale.json`.
Keep the existing languages and their settings. If the file is new, set
`default` to the language of `copy.json`. Release the draft with `app_deploy`.

```json
{
  "default": "en",
  "languages": {
    "sv": {},
    "es": {},
    "lg": {}
  },
  "suggestions": true
}
```

The platform generates `copy.<lang>.json` for each translation and records the
source for each key in `copy.locale.json`. Deploying the app or saving source
copy with the pencil translates missing keys and keys whose default text
changed, then releases all the files together. A correction made on the page or
in a translation file stays until its source text changes. Machine translations
use the space's AI budget.

Put the language switch where visitors can find it. The platform fills it with
links and remembers the visitor's selection for the app.

```html
<nav data-copy-languages></nav>
```

A language address such as `/cookbook/?lang=sv` selects that language. Without
one, the page uses the remembered choice, the browser's preferred languages in
order, then the default. The server sets the document's `lang` attribute and
adds `hreflang` links to the corresponding addresses.

On a translated page, select a snippet with the pencil to see the source. Edit
the translation, or send a translation note for that snippet. The Operator
applies translation feedback and can keep a wording preference for the app and
language. It keeps an existing human correction while its source stays the same.
Edit mode flags overflow it detects at phone width.

To let visitors suggest a translation, set `"suggestions": true` and put an
optional button alongside the snippet. The button appears on translated pages.

```html
<h1 data-copy="hero.title"></h1>
<button data-copy-suggest="hero.title" hidden></button>
```

A visitor's suggestion also asks each owner's Operator, which decides whether
that owner needs to know.

## Text a script draws

A script can read the default file from `./copy.json`. In a multilingual app,
read `./api/copy?lang=<tag>` using the document's language to get the matching
copy with default fallback. Resolve the endpoint from the app's mount. Mark the
text the script draws with `data-copy` so it can be edited on the page.

```js ignore
let copy = await (await fetch('./copy.json')).json()
let text = (key) =>
  copy[key] ?? key.split('.').reduce((o, part) => o?.[part], copy)

let empty = document.createElement('p')
empty.dataset.copy = 'list.empty'
empty.textContent = text('list.empty')
list.append(empty)
```

Fetch it beside the page's other first reads, not after them
(<https://yaks.app/docs/speed.md>). A message built from data, such as "3 items
left", is a snippet with a slot, `"list.left": "%{count} items left"`, with the
number placed where the slot is.

Read saved data from the app's store. See
[Building an installable app](https://yaks.app/docs/sharing.md#building-an-installable-app)
for what belongs in the store and what ships with a copy.

## Editing on the page

Owners and editors see a pencil tab beside the yak in the corner of each app
page. If the tabs are folded, select the yak to see them.

1. Select the pencil to open the edit pane. Every marked element is outlined.
2. Click one and type over its text where it stands. Links and buttons do not
   act while editing, and a slot's own element is edited on its own.
3. In a list, Enter adds an item after the one being typed in, drawn as the
   list's other items are, and Backspace in an empty item removes it. Each item
   has a handle beside it: drag it, with a mouse or a finger, to move the item.
   Alt with the up or down arrow moves it too.
4. Each change is kept as the person's draft of that snippet, `copy:<key>`, or
   of the whole list, `copy-list:<key>`, as it is typed: it is there after a
   reload and on their other devices. The pane counts the changes. Discard
   clears them. Typing a snippet back to its original words removes that change.
   Once typing pauses, an AI model writes a note of what changed and why from
   the edit and the page, on the space's budget. Change it, clear it or keep it.
   Saving does not wait for it: a release or proposal without a note is
   described by the words that changed, old and new.
5. With build access, **Save** releases the changed snippets and lists in
   `copy.json` or the selected language's file. A source edit also updates its
   translations. Other unreleased files stay in the draft, and two people saving
   different snippets each keep theirs. The pane shows the saved version and
   offers Undo while that version is live. Undo restores the earlier release and
   makes the changes drafts again. `app_versions` lists each release and
   `app_rollback` can restore one later.
6. With a content editing role, **Send for review** puts the wording changes in
   the role reviewer's Updates. They can release the changes or return them with
   a reason. The page keeps serving its current wording until the proposal is
   released. If sending fails, the edits stay in the person's draft.
7. Select Done, close the pane or switch to another tab beside the yak to leave
   edit mode. Unsaved changes stay in your drafts. Reloading the page with the
   edit pane open returns you to edit mode.

A page with nothing marked says so, and offers to ask the Operator to move its
copy into `copy.json`.

## Moving an existing app's copy

An app written before `copy.json` keeps working as it is, and nothing moves it.
When its owner asks for its words to be editable on the page, move them:

1. Read the app back, `app_files(app, op: 'read')`.
2. For each page, give each piece of text a key named for its page and section,
   write it into `copy.json`, and mark its element with `data-copy`, removing
   the text from the element. A link or a bold word inside a sentence becomes a
   slot.
3. Mark attributes that hold words (`alt`, `placeholder`, `title`, `aria-label`,
   the page's `<title>` and description), and change each script that draws text
   to read `./copy.json`.
4. Check the draft with `app_preview` at both widths: every page shows the same
   words it showed before.
5. `app_deploy`.
