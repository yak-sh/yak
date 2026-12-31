## Changing the vocabulary across deploys

The rule: **a component or property is dropped only when nothing is stored under
it.**

- **Adding a property** takes a deploy, which reports `added: recipe.source`.
- **A property keeps its type while any row holds a value under it.** Declare
  `pages` as `text` where it was `number`, with pages already written, and the
  deploy is refused:
  `vocab.json: book.pages is
  already number — a property keeps the type its rows were written under`.
  A property with no stored values takes the new type, and the deploy reports it
  as `added`.
- **A property the new manifest no longer declares is kept while any row holds a
  value under it.** The deploy reports it:

      kept, not in vocab.json (the rows are there): note.text — name it in
      vocab.json again to keep writing it, or move its rows to the new word
      yourself, a row at a time with graph_query then graph_apply. Nothing is
      migrated behind you; once no row holds a value under it, the next deploy
      drops it.

  That line is how a rename shows up. Rename `minutes` to `mins` and you have
  two properties: the new one starts empty, the old one keeps every value
  already written, and rows read back as `"minutes": 46, "mins": null` until you
  move the values yourself. Clear the old values as you move them, deploy again,
  and `minutes` is dropped.

- **A component or property the manifest no longer declares is dropped once it
  holds nothing.** `dropped (nothing stored in it): jot, recipe.title`: the
  table or the column is removed, so a name you tried once or renamed does not
  stay in the app forever. A component that still has rows stays declared and
  writable.

- **The whole manifest is checked before anything is created.** A refusal names
  every conflict at once and leaves the store unchanged, so testing whether a
  name is free costs one deploy and changes nothing.

A deploy's report lists everything it did to the vocabulary: `components:`, then
`added:`, then `kept:`, then `dropped:`. Read it: it is the only place an
unfinished rename is ever reported.
