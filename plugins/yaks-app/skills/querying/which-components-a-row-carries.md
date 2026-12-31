## Which components a row carries

**A row carries only the components its filter named.** This is the most
important rule on this page: a page that ignores it draws `undefined`.

A row is `{kind, entity: {eid}, ...those components}`. So this page code is
wrong:

    for (let r of await readOnce('.recipe')) {
      draw(r.doc.title)                  // TypeError: no doc on the row
    }

    → [{ kind: 'recipe', entity: {eid: '940d…'},
         recipe: {serves: 4, minutes: 20, cuisine: 'american'} }]

and this is correct:

    for (let r of await readOnce('.recipe&?doc')) {
      draw(r.doc.title, r.recipe.minutes)
    }

    → [{ kind: 'recipe', entity: {eid: '940d…'},
         doc: {title: 'Pancakes', body: 'flour, milk, eggs'},
         recipe: {serves: 4, minutes: 20, cuisine: 'american'} }]

A component that any predicate mentions counts as named, whatever the operator:
`.doc.title~=cake` carries the doc, `.task.status=open` carries the task,
`.created.at=today` carries the stamp. Three forms do _not_ name a component: an
absence (`!archived` asks for rows without one, so there is nothing to carry),
the `*` form, which asks for all of them, and a bare word, which searches the
docs without naming any component to leave out, so a filter of only words
returns whole entities, as a filter by id does.

A declared property that has never been written is on the row with the value
`null`, not missing from it, so test the value and not `in`. The platform's own
properties read back the same way, `doc.title` included.

`entity` and `kind` are on every row: `entity.eid` is the id to write back to,
and the only name an entity has here; `kind` is what the entity is: the first
component it has, which may be one the app declares.

Three kinds of row are left out of a listing unless the filter names them: the
platform's stamps (`.created`, `.updated`), the platform's own diagnostic rows
(`.exception`, `.refusal`, `.error`), and the `person` rows the store keeps so a
byline has a name (`.person`). So by default a listing returns only what your
app saved. Asking for `.entry` also admits transcript `refusal` rows, but not
exceptions; naming `.exception` does not opt in the other diagnostics.

`subscribe(filter, cb)` returns the same rows by the same rule, so a page can
replace one call with the other and change nothing else.
