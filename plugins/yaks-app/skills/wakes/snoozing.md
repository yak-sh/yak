## Snoozing

To set something aside until a time, write `snoozed: { until }` on it. At
`until` the store removes `snoozed` and writes `resurfaced`, which says the row
is back. Removing `snoozed` yourself brings it back at once. No `wake` is
needed.

    await apply({ entity: { eid }, snoozed: { until: '2026-09-21T13:00:00Z' } })

A list that should leave snoozed rows out asks for `!snoozed`, and `.resurfaced`
finds the ones that came back.
