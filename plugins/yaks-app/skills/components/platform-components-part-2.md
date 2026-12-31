**`created`** — no writable properties; the store sets `by` (eid), `at` (time)
and `via` (eid). **`updated`** — the same three. Who wrote the row and when. You
rarely write either: the store stamps the writer and the time itself, and a
listing omits them unless the query asks for them.

See
[Author names on rows](https://yaks.app/docs/store.md#author-names-on-rows-createdby)
for an example that draws a live list with its authors' names.

`created.at` is **when this store first received the row**, and it cannot be set
to an earlier time, by a page or by `graph_apply`. So a row with a date of its
own stores that date in a `time` property of its own: when the diary entry was
written, when the message was left, when the seedling was planted. That is not a
second copy of the stamp; they are two different facts, and they differ in
exactly the case where it matters: an import.

    { "$defs": {
        "jotting": { "properties": {
          "written": { "type": "string", "format": "date-time" } } } } }

    graph_apply { app: 'diary', entities: [
      { doc: { body: 'Beans in, back bed.' },
        jotting: { written: '2026-04-11T12:00:00Z' } } ] }

If you seed two weeks of guestbook entries, every `created.at` reads today, and
that is correct: today is when you wrote them. Display `jotting.written`.

**`exception`** — `type`, `value`, both server-set: the error thrown while
producing an answer or transcript entry. Defect reports are kept by the tracker;
`app_errors` reads the app's tracked occurrences. A failed tool call in a
session stays in that session's history.

**`edge`** — `from` (eid), `to` (eid), `ord` (number). A link between two
entities, on an entity of its own beside the component naming the relation; see
the last section, "Edges: relations between entities".
