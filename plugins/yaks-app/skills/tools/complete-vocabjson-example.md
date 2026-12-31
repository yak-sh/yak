## Complete vocab.json example

The run club app's component and its commands, in one file:

    { "$defs": {
        "jog": { "properties": {
          "who":   { "type": "string" },
          "miles": { "type": "number" },
          "at":    { "type": "string", "format": "date-time" } } },
        "log_run": {
          "tool": true,
          "description": "Log a run for the club leaderboard",
          "input": { "who":   { "type": "string" },
                     "miles": { "type": "number" },
                     "at":    { "type": "string", "format": "date-time" } },
          "required": ["who", "miles"],
          "apply": { "entity": { "eid": "$run" },
                     "doc": { "title": "Run by $who" },
                     "jog": { "who": "$who", "miles": "$miles",
                              "at": "$at" } } },
        "leaderboard": {
          "tool": true,
          "description": "Every run logged so far, with who logged it",
          "query": ".jog&.created",
          "view": "leaderboard.html" },
        "since": {
          "tool": true,
          "description": "Runs logged since a date",
          "input": { "since": { "type": "string",
                                "description": "a date, like 2026-09-01" } },
          "required": ["since"],
          "query": ".jog&.created&.created.at>=$since",
          "view": "leaderboard.html" } } }

Two commands share one view: the connector lists the page once, and each
command's answer is rendered in it. Deploy this file beside `index.html` and
`leaderboard.html`, and the club has five commands that the person's agent can
call in any conversation, with the same access the person has on the page: the
three the file declares, and `add_jog` and `find_jog`, which `app_deploy`
generates for the `jog` component. The deploy reports all five:

    commands: log_run, leaderboard, since, add_jog, find_jog

The whole guide, covering everything else an app can do, is at
<https://yaks.app/docs.md>.
