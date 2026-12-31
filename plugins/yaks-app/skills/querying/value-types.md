## Value types

The platform's own properties are typed, and a value of the wrong type is
refused with an error rather than matching nothing:

    .task.status=finished
    → task.status is one of cancelled, done, open — got 'finished'

    .filed.priority=high
    → priority is a finite number, optionally P-prefixed (P2, p02, 1.5)
      — got 'high'

- **text** — as typed. `.doc.title~=cake`
- **number** — `.recipe.serves>=4`, decimals fine.
- **enum** — `task.status` is `open`, `done` or `cancelled`. It is read, never
  written: `.task.status=done` selects the entities that have a `completed`.
- **priority** — a number, and `P` is optional: `.filed.priority<=2` and
  `.filed.priority<=P2` ask the same thing.
- **time** — a stamp or a phrase; the next section is only about those.
- **url** — text with a shape. Quote it (below), or the `&` in its query string
  starts a second predicate.
- **eid** — a reference to another entity, by its eid: `.comment.target=940d…`,
  `.filed.assignee=dc5e…`, `.created.by=<who.person>`.

Your _own_ properties compare by the type your `vocab.json` gives them:

- A `boolean` is stored as `1` or `0`, and `true` and `false` name those:
  `.reading.done=true` and `.reading.done=1` both find the finished ones.
- A `date-time` is kept as written, so write ISO stamps
  (`new Date().toISOString()`), and compare it with a stamp or a time phrase:
  `.reading.started>=2026-01-01`, `.reading.started>1-hour-ago`.
- A `number` compares as a number: `.recipe.serves>=4`.
