---
name: querying
description: 'Query Syntax (yaks.app). The filter grammar used everywhere a store is read (watch(), readOnce(), ./api/query, graph_query, commands, workers), with examples: presence and absence, contains, comparisons, ranges, time phrases, following references and back-references, count, tally and distinct, limit, reading one entity by id, full-text search, similarity with .near — and why a row carries only the components its filter named.'
---

# Query Syntax

Everything that reads an app's store uses one filter grammar. On a page,
`watch()` and `subscribe()` keep the answer live, and `readOnce()` takes a
snapshot. The same syntax works in `GET ./api/query` underneath them,
`graph_query` in an agent's tools, a `query` in the app's own commands, and
`env.STORE.fetch` from a worker. This page describes that grammar with examples:
what selects rows, which components a returned row carries, and the few things
this store refuses.

For a one-time read of values held by connected peers, such as a live game
position, use `GET ./api/query?live=1&q=<encoded filter>` or the same path
through `env.STORE.fetch` in an app worker. The response uses the ordinary
bundle shape; a peer value disappears when its connection closes or its declared
duration expires. For stored data, `GET ./api/query?q=<encoded filter>` accepts
the same encoded filter; the bare `?<filter>` form also works for page links.

The examples use a kitchen app whose `vocab.json` declares

    { "$defs": {
        "recipe": { "properties": {
          "serves":  { "type": "number" },
          "minutes": { "type": "number" },
          "cuisine": { "type": "string" } } },
        "chore": { "properties": {
          "every": { "type": "number" } } },
        "reading": { "properties": {
          "pages":   { "type": "number" },
          "started": { "type": "string", "format": "date-time" },
          "done":    { "type": "boolean" } } } } }

beside the platform's own components — `doc`, `task`, `comment`, `archived`,
`created` and the rest.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Filter syntax](filter-syntax.md)
- [Selecting by component: ., !, ? and *](selecting-by-component-and.md)
- [Which components a row carries](which-components-a-row-carries.md)
- [Operators](operators.md)
- [Value types](value-types.md)
- [Time phrases](time-phrases.md)
- [The created and updated stamps](the-created-and-updated-stamps.md)
- [Quoting values](quoting-values.md)
- [Following references and back-references](following-references-and-back-references.md)
- [Several queries in one line](several-queries-in-one-line.md)
- [Counting: .count, .tally and .distinct](counting-count-tally-and-distinct.md)
- [Limiting results with limit](limiting-results-with-limit.md)
- [Store read budget](store-read-budget.md)
- [Reading entities by id](reading-entities-by-id.md)
- [Querying one app or every app (.in=)](querying-one-app-or-every-app-in.md)
- [Restoring deleted app rows](restoring-deleted-app-rows.md)
- [Listing apps in the trash](listing-apps-in-the-trash.md)
- [Full-text search](full-text-search.md)
- [Similarity search (.near)](similarity-search-near.md)
- [Unsupported filters](unsupported-filters.md)
- [Example filters](example-filters.md)
- [Searching uploaded documents](searching-uploaded-documents.md)
