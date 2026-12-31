## A component's home app

When a second app in the same space declares `book`, no second `book` table is
created. The first app in the space to declare a component is its _home_; a
later manifest naming it is a use, not a second declaration. The deploy reports
that:

    uses: book from reading-list
    components: loan

`book` is left out of `components:` because the lending app is the home of
`loan` only. Its store never creates a `book` table, so asking that store for
one is refused, and all the rows are in one store:

    graph_query { app: 'lending', q: '.book' }
    → no component called book

    graph_query { app: 'reading-list', q: '.book' }
    → both books, however they were written

`graph_query` with an app named asks that store directly. The lending page's
`./api/query`, its local graph and its socket follow the app's declared uses and
can read `book` from its home, the reading list.

A property the borrowing app declares is added to the home's table (properties
are only ever added), and can then be written from either app:

    lending/vocab.json: { "$defs": {
      "book": { "properties": {
        "title": { "type": "string" },
        "isbn":  { "type": "string" } } },
      "loan": { "properties": {
        "to": { "type": "string" } } } } }
    → added: book.isbn

From an agent's tools, an app's commands and its page, a borrowed component is
stored in one place, its home.
`graph_apply { app: 'lending', entities: [{ book: … }] }` is written to the
reading list's store, and a command of the lending app may name `book` in its
`apply` or its `query`. The lending page can query, apply and subscribe to
`book` through its own `./api/` endpoints. Its vocabulary includes the borrowed
schema, so a local `@yaks/client` graph can watch `.book` too. A filter such as
`.book&?loan` joins the reading list's `book` to lending's `loan` on their
shared eid.
