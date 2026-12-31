## Commands a model may call

Mark an [app command](/docs/tools) with `"model": true` to let a model use it.
By default the model receives the marked `apply` and `query` commands. Set
`sending.tools` on a turn or builder to list exactly which marked commands to
offer. Include a `worker` command by name to let the model call app code.

For example, a story builder with `"sending": { "tools": ["spark"] }` can call
this command in the app's `vocab.json`.

    "spark": { "tool": true, "model": true,
               "description": "Suggest a fresh story idea.",
               "worker": "/service/spark" }

The worker receives a POST with the declared arguments. The caller is the person
who asked for the turn, or the app for a builder the app runs. The command's
access floor still applies. The model receives the worker's reply.

An `apply` command's [`check`](/docs/tools) asks the worker before the write.
When it refuses, the model receives the reason and can call again before it
replies.

In an `apply` or `query` template, `$session` identifies the transcript. An
`apply` command writes with the caller's permissions and stamps the transcript
in `created.via`.

`created.via` reads as empty to anyone who can't read the transcript. When
everyone needs to know which of your app's voices wrote a row, say so with a
property the store fills. It is `"stamped": true`, so no page can write it, and
`"turn"` names the property of the transcript to copy. Here each conversation
has a `talk{villager}`, and a `move` a villager's turn writes says which
villager's it was, without showing anyone the conversation:

    "talk":  { "properties": { "villager": { "type": "string" } } },
    "going": { "properties": {
      "go": { "type": "string" },
      "speaker": { "type": "string", "stamped": true, "turn": "talk.villager" } } }

Only an `apply` command your app's model calls in a turn fills it. Any other
write of `going`, a worker command's included, clears `speaker`, so a row a page
wrote or changed never carries it.
