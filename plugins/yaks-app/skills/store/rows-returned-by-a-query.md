## Rows returned by a query

    { kind: 'recipe',
      entity: { eid: '4f3c…' },
      doc: { title: 'Lemon cake', body: '…' },
      recipe: { serves: 8, minutes: 45 } }

`entity` and `kind` identify the row. Every other key is one of the components
the filter named: by presence (`.recipe`), by request (`?doc`), or by a
predicate on it (`.recipe.minutes<=30`). A component asserted _absent_
(`!archived`) filters the rows without adding anything to them. `*` asks for
every component, which is useful when you are inspecting data rather than
drawing a page.

A declared property that has never been written is on the row with the value
`null`, not missing from it, so test `row.entry.mood` to learn whether it was
written, never `'mood' in row.entry`. The platform's own properties behave the
same way: `doc.title` comes back null too, and `doc.body` (a content-addressed
blob) comes back null when there is none.

A query leaves out three things unless the filter names them: the platform's
stamps (`created`, `updated`, `notified`, `opened`, `quarantined`; `.created`
asks for them back); the platform's own rows about the app (`exception`,
`refusal` and `error`, what the platform recorded when something broke or a
request was declined; name each diagnostic separately, such as `.exception` or
`.refusal`, and asking for the stamps does _not_ ask for these); and `person`
rows, which the store mints for whoever writes to it and
`readOnce('.person&?doc')` lists by name. Asking for `.entry` also returns
transcript `refusal` rows, but not exceptions.
