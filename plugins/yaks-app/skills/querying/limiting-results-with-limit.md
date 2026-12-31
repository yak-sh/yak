## Limiting results with `limit`

A window (`limit`) caps the number of rows in the answer without changing what
matches.

    limit=20            the newest 20 matches

Without an explicit order, a plain listing is oldest first and a windowed
listing is newest first. Use `limit` to read the first page of a feed:

    let page = await readOnce('.doc&limit=20')

Both forms work (`limit=20` and `.limit=20` are the same window), and an invalid
bound is refused rather than ignored:

    .limit=abc
    → .limit takes a whole number: .limit=200

A window without a filter selects nothing: `limit=50` alone returns `[]`,
because an empty filter selects nothing.

For `graph_query`, use at most 10,000 rows per page. Scope the query to one
store when paging, and keep its filters, fields, and order for each call.
Replace `<last-eid>` with the last row's `entity.eid` and stop when a page has
fewer rows than requested. For a count of all matches, use `.count`.

    graph_query {"q":".app&.fields=app.slug,doc.title&.limit=1000&.in=yak/platform"}
    graph_query {"q":".app&.fields=app.slug,doc.title&.limit=1000&.in=yak/platform&.after=<last-eid>"}
