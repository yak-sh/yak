## `graph_query` with no app named

With an app named, you get that app's own answer, unchanged. With `app` left
out, the query is asked of every app in reach (every app the person may read, in
every space they belong to), and the answer is one bundle per entity.

    graph_query { q: '.book&?loan' }
    → [ { kind: 'book', entity: { eid: '…' },
          book: { pages: 245 }, loan: { to: 'Maya' },
          _stores: { book: 'yourname/reading-list', loan: 'yourname/lending' } } ]

- `.` names which entities the answer is _about_; `?` asks for a component
  beside them without filtering on it. So `.book&?loan` is every book, with its
  loan where it has one, and `.book&.loan` is only the books that are out: `&`
  is an intersection across apps exactly as within one.
- `_stores` names which app holds which component. It appears only on a bundle
  that spans two apps, which is where you need it: to write one component back,
  you need to know which app holds it.
- `kind` is one of the apps' own components, never a platform one. When a row
  carries components from two apps, `kind` is the one the filter required, so
  `.book&?loan` and `?loan&.book` both return books.
- `.count` counts _entities_, not rows: summing each store's own count would
  count an entity that spans two stores twice.
- `limit=` bounds each part before the parts are combined, so a mixed filter's
  window is the newest of each side, then the newest of what they had in common.
- `.distinct` and `.tally` read one app at a time, and refuse when no app is
  named: name one with `app`, or ask for the rows and reduce them yourself.
- A component nobody in reach declared is a refusal, not an empty answer:
  `no component called sandwich`.
- `search` with no app named merges every app's ranked hits, best first.
