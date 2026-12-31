## The `query` action

`query` is a filter written as a query string, the same grammar boards and
`query()` use, and it returns the same listing a page gets:

    "leaderboard": {
      "tool": true,
      "description": "The leaderboard: every run, with who logged it",
      "query": ".jog&.created" },
    "since": {
      "tool": true,
      "description": "Runs logged since a date, or every run",
      "input": { "since": { "type": "string",
                            "description": "a date, like 2026-09-01" } },
      "query": ".jog&?doc&.created.at>=$since" },
    "longest": {
      "tool": true,
      "description": "Runs over a distance",
      "input": { "miles": { "type": "number" } },
      "required": ["miles"],
      "query": ".jog.miles>=$miles&?doc&limit=20" }

A row carries only the components its filter names, so name every component the
answer must show: `.jog` alone returns no titles, and `&?doc` adds the `doc`.
`.created` gives the leaderboard its bylines: a reference to a person the store
knows reads back as `{eid, name}`, so the answer names who ran instead of
"someone". The answer's text starts with a line giving the command's name, the
row count and the app, followed by each row's fields; its `structuredContent`
holds the rows:

    leaderboard: 12 rows in yourname/runs
    { "rows": [ { "kind": "jog", "entity": { "eid": "4f3c…" },
                  "jog": { "who": "Ada", "miles": 5 },
                  "created": { "at": "2026-09-01T…",
                               "by": { "eid": "…", "name": "Ada" } } } ] }
