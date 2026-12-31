## Selecting by component: `.`, `!`, `?` and `*`

Four ways to name a component rather than one of its properties:

    .recipe      has a recipe
    !recipe      has no recipe
    ?recipe      asks for the recipe without filtering on it
    *             every component this store holds (the debugging form)

`!` and `=` _select_. `?` neither selects nor excludes anything; it only asks
for the component to be returned on the rows the rest of the filter selected:

    await readOnce('.chore&!completed&?doc')   // chores not yet done
    await readOnce('.recipe&?doc')              // recipes, with their titles

`?` is safe for a component this store does not declare: asking for one does not
assert that it exists, so `.recipe&?loan` returns the recipes without a loan.
`.loan` for a component this store does not declare is refused instead, because
an empty answer would misreport the store's contents.

`*` returns every component of every row it selected. Use it to inspect data,
not to render a page:

    await readOnce('.doc.title~=drizzle&*')

It is part of the filter, so it works wherever a filter does: `subscribe()`
keeps running the same query, and the updates it sends carry the same whole
rows.
