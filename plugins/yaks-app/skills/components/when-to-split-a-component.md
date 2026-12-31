## When to split a component

The test is cohesion: **a component describes a single aspect of an entity.** If
half the properties are always written together and the other half are written
by a different action, at a different time, they are two components.

The reading list above is an example. `book` describes the book itself: it never
changes, and two people would agree on it. `reading` records what happened
between you and the book: it is written later, changes often, and might never be
written. Splitting them makes `.book&!reading` list the unread books, avoids a
row of nulls on a book not yet started, and leaves room for a lending app to add
a third component.

Split when either half can be true without the other. Keep one component when
the properties are always written and removed together, as `image` keeps `w` and
`h`.
