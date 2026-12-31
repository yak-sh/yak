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
