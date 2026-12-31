## Seed data and imports

An app's store can start with rows in it. Write a `seed.json` beside
`index.html` (a JSON list of the same bundles `apply` accepts), and the first
`app_deploy` writes them into the app's store:

    [ {"entity": {"eid": "$soup"}, "doc": {"title": "Lentil soup"},
       "recipe": {"serves": 4}},
      {"entity": {"eid": "$note"}, "doc": {"body": "double the cumin"},
       "comment": {"target": "$soup"}} ]

A `seed.yml` is the same list written as YAML, and is read the same way:

    - entity: {eid: $soup}
      doc: {title: Lentil soup}
      recipe: {serves: 4}

For a large seed, write a `seed/` folder of `*.json` (or `*.yml`) files instead
(`seed/01-places.json`, `seed/02-menu.json`) and upload them one call at a time.
All of them are _one_ batch, read in filename order, so an alias minted in one
file resolves in the next and the files can reference each other's rows. Both
layouts work, and a `seed.json` with a `seed/` folder beside it is still one
batch, with `seed.json` first. One batch holds at most 2,000 entities, or 1.9 MB
of them; a seed bigger than that makes the deploy fail, and the rest of the data
belongs in a data folder that `store_load` writes.

How seeding behaves:

- The first seed runs once per store, after the app's own `vocab.json` is
  installed (so a seed may write the app's own components), and it is then
  marked as done. A store that was never seeded runs the first seed it is given,
  even one added to an app whose store already holds rows: give a live app a
  seed of rows it already has, and the deploy writes a second copy of each
  beside them.
- A later deploy whose seed changed brings the store's seeded rows up to date.
  For each row with a fixed eid, a value the seed changed moves where the store
  still holds what the previous seed said; a value the person changed since
  stays, and the deploy answer names it
  (`seed left seed.json[3] (…) as a
  person changed it: builder.query`). A row
  the seed adds is written; a row the person deleted, or the seed dropped, stays
  as it is. A row named by a `$alias` is written only by the first seed, so give
  a row the seed will change a fixed eid.
- `app_install` gives the copy its own store, so the seed runs again there. That
  is how a published app installed in somebody else's space starts with its seed
  data.
- A seed writes only its own app's store. Where the app uses a word another app
  in the space already holds, a seed row wearing that word is that app's kind of
  row, which it already has: the seed leaves the row out, and the answer says so
  (`seed left 4 entities to township, whose board, page, posting, site they
  wear`).
  A second copy of an app in the same space seeds nothing of the first's. A
  `builder` or `step` whose query reads such a word is left out too, with the
  seed rows that name it: it runs only over the store that holds it, so it
  belongs in the seed of the app that keeps the word.
- A bundle the store refuses refuses the whole deploy, and nothing is written.
  The refusal names the file and the entry, then explains what was wrong:
  `seed/02-menu.json[7] was refused: unknown property: recipe.serving`. A file
  that is not JSON is named the same way.
- The seed files are internal to the app, like `vocab.json` and `worker.js`:
  they are never served to the web. `app_files` reads them back.

A row with a name can be loaded twice safely:

    {"entity": {"eid": "$soup"}, "alias": {"name": "recipe:lentil-soup"},
     "doc": {"title": "Lentil soup"}, "recipe": {"serves": 4}}

A row carrying `alias{name}` lands on the entity that already holds that name
instead of writing a second one, so the same seed loaded again is a patch, not a
duplicate. The name works wherever an eid does, too: in a property that
references an entity, in `id=`, and in `graph_show`. Where a value could be read
as either, the eid wins.

Seed rows are for data the person is meant to edit. For a table of constants
your page reads (an emoji list, a lookup table), a plain `.js` file beside the
page is simpler, and nobody can change it.

Data added later is loaded with `store_load`, which deliberately reads the same
file format. `store_load(app, path)` writes one JSON file already in the app
(`data/cities.json`), or every `*.json` and `*.csv` under a folder you name,
into the store immediately, as you. It is one batch, in filename order, with
aliases resolving across the files, and a refusal names the file and the entry
exactly as a seed's does. Unlike a seed it has no run-once mark, so calling it
again loads the file again. That is safe when the rows carry `alias{name}`: a
named row lands on the entity that already holds the name, so the second load is
a patch rather than a set of copies. It applies whatever the file contains: a
bundle carrying `tombstone: {}` deletes that entity, and the store decides
whether you may. So an import takes two calls, with no data copied into a tool
call by hand: `app_files(op: 'fetch')` writes the bytes of a public dataset into
the app, and `store_load` writes them into the store, reporting the files it
read and how many entities it wrote.

A store serves no other request while it writes one batch, so a batch holds at
most 2,000 entities, or 1.9 MB of them. A bigger load is written in parts of
that size, one after another, each its own batch, written whole or not at all.
An alias like `$here` resolves within its own part only; a row that later parts
reference needs an `alias{name}`, which resolves across parts. If a part is
refused, the parts before it stay written and the refusal says which were
written; fix the file and call again with the `part:` it names to continue from
there. A call that has been writing for a minute stops between parts the same
way, and its response names the part to continue from.

Data a person already has is often a spreadsheet. A `.csv` loads with the same
call and one more argument, `as`, because a CSV file does not say what a row is:
`as` names the component. Each row becomes one entity with that component, and
the header row names its properties.

    id,name,serves
    lentil,Lentil soup,4
    fig,Fig tart,8

`store_load(app, path: 'data/menu.csv', as: 'recipe')` writes those two as
`recipe{name, serves}`, each value coerced to the type `vocab.json` declares for
the property: `serves` is a number, a `bool` accepts true/yes/1 and false/no/0,
an `object` or `array` cell is JSON (`["bread","vegan"]`), and an empty cell is
left unwritten rather than written null. A `title` or `body` header goes into
the row's `doc`. An `id` (or `alias`) column is the row's name, `alias{name}`,
which lands on the entity already holding it, so loading the file again patches
the same rows instead of minting a second set, and the name works wherever an
eid does. Without that column, every load mints new rows. A header the component
has no property for is refused by name: rename it with
`map {"Serves how many": "serves"}`, or declare the property in `vocab.json`. A
cell that cannot be coerced is refused, naming the row and the header, and the
whole file is one batch, the same as a JSON load.
