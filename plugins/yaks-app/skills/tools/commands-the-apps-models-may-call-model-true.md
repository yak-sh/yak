## Commands the app's models may call (`"model": true`)

Mark a command with `"model": true` to let the app's own models call it. For a
`worker` command, also include its name in `sending.tools` on the turn or
builder. See
[Commands a model may call](/docs/models#commands-a-model-may-call).

    "set_mood": { "tool": true, "model": true,
                  "description": "Say how the smith feels",
                  "input": { "feeling": { "type": "string" } },
                  "apply": { "entity": { "eid": "$m" },
                             "mood": { "feeling": "$feeling",
                                       "of": "$session" } } }

In such a command, `$session` is the transcript the turn belongs to: here, the
smith whose mood it is. No argument can bind it, so a model cannot be persuaded
to name another transcript, and a command that uses `$session` runs only in a
model's turn; a call to it through `command` is refused. Every row such a call
writes has the transcript in `created.via`, so a page can tell rows the smith's
turn wrote from rows of the same shape that a visitor wrote.
