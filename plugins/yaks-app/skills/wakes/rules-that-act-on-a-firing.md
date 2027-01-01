## Rules that act on a firing

A wake carries no action. What happens when it fires is decided by your app's
rules that match `fired`, and a rule is a `vocab.json` entry like a component,
with no code to write and nothing to deploy separately:

    { "$defs": {
        "plant":   { "properties": { "window": { "type": "string" } } },
        "watered": { "properties": { "by": { "type": "string" } } },
        "waters": {
          "rule": true,
          "description": "a plant whose wake has fired has been watered",
          "match": ".plant, .wake, .fired, +!watered, +watered.by=wake"
        } } }

The `match` is a filter with two extra operators:

- **`+comp`** writes that component (`+watered.by=wake` writes
  `watered { by: "wake" }`).
- **`+!comp`** is a gate: the rule fires only while that component is absent,
  and once the rule has written it, it is no longer absent. That is how a rule
  fires once per entity rather than on every later write to the row.

The other clauses (`.plant`, `.wake`, `.fired`) mean what they mean in any
query. The rule runs inside the firing's transaction, so the row comes out of
`apply` already carrying what the rule wrote, and a page watching that row sees
one batch, not two.

A rule can match any write, not only a firing. `.invoice, .paid, +!receipt` has
the same shape and acts on a different event.

A rule runs on everyone's writes, so it can't write what only an owner may: a
deploy refuses one that writes a `grant`, a `member`, an `access`, a role, an
`order` or a `step`. Write those rows directly, as someone allowed to.
