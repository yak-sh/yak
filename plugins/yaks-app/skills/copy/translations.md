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
