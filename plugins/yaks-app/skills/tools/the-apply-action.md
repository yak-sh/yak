## The `apply` action

`apply` is an entity bundle — one entity and the components written onto it — or
a list of them: exactly what `apply()` accepts on a page. A `$alias` creates a
new entity, and the answer reports the eid it was given. This command creates a
new entity on every call:

    "log_run": {
      "tool": true,
      "description": "Log a run for the club leaderboard",
      "input": { "who":   { "type": "string" },
                 "miles": { "type": "number" } },
      "required": ["who", "miles"],
      "apply": { "entity": { "eid": "$run" },
                 "doc": { "title": "Run by $who" },
                 "jog": { "who": "$who", "miles": "$miles" } } }

Two entities in one call, the second pointing at the first by its alias:

    "log_with_note": {
      "tool": true,
      "description": "Log a run and a note about how it felt",
      "input": { "who":   { "type": "string" },
                 "miles": { "type": "number" },
                 "note":  { "type": "string" } },
      "required": ["who", "miles", "note"],
      "apply": [
        { "entity": { "eid": "$run" },
          "jog": { "who": "$who", "miles": "$miles" } },
        { "entity": { "eid": "$said" },
          "doc": { "body": "$note" },
          "comment": { "target": "$run" } } ] }

Aliases and arguments share one namespace, so an alias and an argument cannot
have the same name: the alias here is `$said` because `$note` is already an
argument. For the same reason an eid can be an argument: put a bound variable
where the eid goes, and the bundle patches the entity that argument names and
leaves its other components unchanged. A bundle's own keys (`entity`,
`tombstone`, `was`) work in a template beside the components; a link is a bundle
of its own, `edge{from, to}` with the relation's component
([Edges](https://yaks.app/docs/components.md#edges-relations-between-entities)).
A command that deletes an entity:

    "drop_run": {
      "tool": true,
      "description": "Delete a run somebody logged by mistake",
      "input": { "run": { "type": "string" } },
      "required": ["run"],
      "apply": { "entity": { "eid": "$run" }, "tombstone": {} } }

The answer says what was written and carries the ids in `structuredContent`, so
the agent's next call, or a view's redraw, can read the entity back by the eid
this call created:

    log_run: wrote 1 entity in yourname/runs: $run=4f3c…
    { "entities": ["4f3c…"], "aliases": { "$run": "4f3c…" } }
