## Choosing between a property and `doc.body`

`doc.body` is text. Anything can be stored there, but it is meant for one thing:
**the text a person reads and search should find**, such as a recipe's method, a
note's text, or a book's blurb.

Use a property when the app will filter, sort, count or display the value as a
field: `serves`, `minutes`, `rating`, `started`. A query such as
`.recipe.minutes<=30` can filter on a property; the same number written into
`body` cannot be found by any query.

Use `body` when the value is prose, when it is long, or when it varies from row
to row in a way a property cannot describe. JSON can be stored in `body` too,
which suits a shape you have not settled yet; but once you want to filter on a
key inside it, make that key a property.

Do not store in a property what the graph already holds. Who wrote it is
`created.by`; whether it is done is `completed`; whether it is hidden is
`archived`; what it belongs to is `filed.project` or a `contains` edge. A second
copy in a declared property gets out of sync.

The exception is a date that belongs to the row's content. `created.at` is when
the store received the row, which is correct for a page someone is typing into
and wrong for anything imported or seeded, where it reads today for something
that happened in April. When the date is part of the row's data, store it in a
`time` property the app declares.
