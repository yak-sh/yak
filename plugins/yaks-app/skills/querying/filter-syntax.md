## Filter syntax

A filter is predicates joined by `&`. Each one is a dot, a component, a
property, an operator, a value:

    .recipe.minutes<=30
     ^      ^       ^ ^
     |      |       | value
     |      |       operator
     |      property of that component
     component

    await readOnce('.recipe.minutes<=30&?doc')

    GET ./api/query?.recipe.minutes<=30&?doc

Every predicate joined by `&` must hold. `|` is "or" and binds more loosely than
`&`, so use parentheses to group: `(.recipe|.chore)&?doc` is recipes and chores,
each with its doc, which is how a page asks for every kind it draws in one
request (<https://yaks.app/docs/speed.md>). Any-of on one property is written
inside its predicate (see Operators, below). A predicate ends where the next `&`
begins: `.recipe&.doc` is two filters, where `.recipe.doc` would be one path.

A property is always written with its component: `.recipe.serves`, `.doc.title`.
A name by itself is a component, so `.serves` asks for entities that have a
`serves` component. Where no component has that name the query is refused, and
the refusal names the form to write: `.recipe.serves`. So a component you
declare can never change what another name in a filter means.

A kind listed by `graph_schema` can also be used as a presence filter. If a kind
named `dish` consists of `recipe` and `doc`, `.dish` selects the same rows as
`.recipe&.doc`. To filter by a property, name the component that declares it, as
in `.recipe.serves>=4`. Each store has its own vocabulary. For example, the
space's Operator reads its session rows with
`graph_query(self: true, q: '.session')`.

When querying the platform directory, call `graph_schema` with
`{"app":"yak/platform"}` to look up its fields. A space's address uses
`space.slug`. An app's address uses `app.slug` and its display title comes from
`doc.title` on the same entity. Use those qualified names in filters, `.fields`,
and `.order`.

    graph_query {"q":".space.slug=yak&.in=yak/platform"}
    graph_query {"q":".app&.fields=app.slug,doc.title&.in=yak/platform"}

An empty filter selects nothing. There is no filter for "everything":
`readOnce('')` and a bare `readOnce('limit=50')` both return `[]`. To list what
you saved, name a component those rows have: `.doc`, `.recipe`.
