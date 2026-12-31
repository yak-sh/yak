## Declaring a command in vocab.json

A command is a `$defs` entry of `vocab.json` (or `vocab.yml`) marked
`"tool": true`, beside the components it writes: the same form a yaks package
declares its own tools in. The entry's key is the command's name, so a command
cannot have the same name as a component:

    { "$defs": {
        "jog": { "properties": {
          "who":   { "type": "string" },
          "miles": { "type": "number" } } },
        "log_run": {
          "tool": true,
          "description": "Log a run for the club leaderboard",
          "input": { "who":   { "type": "string" },
                     "miles": { "type": "number" } },
          "required": ["who", "miles"],
          "apply": { "entity": { "eid": "$run" },
                     "jog": { "who": "$who", "miles": "$miles" } } } } }

`app_deploy` installs the command. Every deploy replaces the app's commands
entirely: a declaration stores no rows, so there is nothing to migrate, and an
entry removed from `vocab.json` is a command the app no longer has after the
next deploy. A `tools.json` file, where commands used to be declared, is refused
at deploy, with a message that says where each of its entries goes now.
