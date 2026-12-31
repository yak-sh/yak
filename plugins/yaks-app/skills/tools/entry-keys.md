## Entry keys

An entry has `"tool": true`, a `description` (or a `title`, used as the
description when `description` is left out), its arguments (`input` and
`required`), exactly one action (`apply`, `query` or `worker`), an optional
`view`, an optional `"model": true`, and the optional access keys `floor`,
`discoverable` and `readOnly` (below). It may also carry `revision`, a source
version string, `positional`, a command-line grammar for its arguments, and
`service`, `{"pricing": "<terms>"}` on a `worker` command, which publishes it as
an operation other apps may call through
[App services](../code/app-services.md#app-services), and `check` on an `apply`
command, a path in `worker.js` asked before it writes (below). A deploy refuses
any other key by name instead of ignoring it, so a mistyped key is an error at
deploy time rather than a command that does only part of what was intended.

### description

Required. The description is the only information a model has about the command,
and the model selects the command by it, so write the sentence the person would
say, not a description of the row: "Log a run for the club leaderboard", never
"Writes a jog component". Copy the style of the platform's own tools, which say
what the command does and then when to use it: "Every run since a date, newest
first. Ask for it when someone wants the board." The platform appends the app's
title and address; do not include them.

### input and required

`input` is an object of argument names to JSON Schemas, one per argument, the
way a component declares its properties: `{ "type": "string" }`,
`{ "type": "number" }`, `{ "type": "boolean" }`, and any other JSON Schema
keyword, such as a `format`, an `enum`, or a `description` the model reads. An
argument name is `[a-z][a-z0-9_]{0,39}`, like a command's, and a command with no
arguments leaves `input` out. Together they are the JSON Schema `commands`
prints and `command` checks `args` against.

`required` lists the arguments a caller must send. An argument it does not list
may be left out of a call, and then everything that uses its variable is left
out too: a key whose value is only that variable is not written, a string the
variable is spliced into is not written either, and a query clause that names it
is dropped from the filter, so a `find` with nothing to filter by reads
everything. `commands` marks an optional argument with a `?`.

An argument arrives as whatever the model sent and is converted to the type its
schema declares: `"5"` for a `number` becomes `5`, `"true"` for a `boolean`
becomes `true`. A value that cannot be converted is refused by name, and nothing
is written:

    miles is required
    miles is a number
    ready is true or false
    who is text                    ← an object where a string was declared

An undeclared argument is dropped, not refused: it binds no variable, and
refusing it would only make the model retry with another guess.

### Managed browser arguments

Pass the full `run` reference from `browser_start` and the same `space` to
`browser_act` in the same conversation. You do not need to pass `connection`
with that reference. If a `navigate` action is outside the site's enrolled
pages, the refusal lists the accepted paths and path patterns.

### File arguments

An argument with `"format": "file"` takes one of the caller's own files from the
space's Operator: one they attached in a conversation with it, or one
`browser_act` downloaded for them from a website. Another member's file is
refused as missing. The caller sends its attachment id, as the conversation
names it (`attachment <id>`), or `{"attachment": "<id>", "name": "receipt.pdf"}`
to give the name it is kept under. yaks.app keeps the bytes among the app's
uploads as the caller, the same write `POST ./api/blob` makes, so the app's
upload floor and the types its `blob` accepts still hold, and hands the command
the upload:

    { "url": "./api/blob/<sha>/<eid>", "sha": "<sha>", "name": "receipt.pdf",
      "type": "application/pdf", "size": 48213 }

An argument declared `{"type": "string", "format": "file"}` is handed the `url`
alone, which an `apply` template can keep on a row. A `worker` command reads the
bytes with `env.STORE.fetch(url.replace('./api/', ''))`. Only a member of the
space hands an attachment to its apps, so an Operator, an agent and a scheduled
Operator run can, and a guest of one app cannot:

    "receipt_add": {
      "tool": true,
      "description": "File a receipt PDF",
      "input": { "file": { "type": "object", "format": "file" },
                 "date": { "type": "string" } },
      "required": ["file"],
      "worker": "/receipts"
    }

### The action: `apply`, `query` or `worker`

An entry has exactly one of `apply`, `query` or `worker`. A deploy refuses an
entry with none or more than one:

    log_run does one thing: apply (a bundle to write), query (a filter line
    to read), or worker (a path in its server code)

`apply` and `query` are templates over the app's store, described in the next
sections. `worker` is an absolute path in the app's `worker.js`, such as
`"/tick"`: a call to the command sends a `POST` to that path with the arguments
as a JSON body, and the worker's response is the command's answer. The worker
gets up to 5,000 ms of CPU per call, and a response that is not 2xx fails the
call with the worker's status and body. A `worker` command is the one kind a
template cannot express: it can call another service, compute, or write several
bundles in steps. The worker side, its `env` and its limits are on
[Backend Code](../code/SKILL.md); running a command on a schedule is on
[Scheduling](../wakes/SKILL.md).

An `apply` command may add `check`, an absolute path in `worker.js`, for a rule
only the app's code can work out. The path receives the same `POST` as a
`worker` command, before anything is written. A 2xx lets the write go ahead. A
4xx refuses the command and writes nothing, and the caller reads the reason sent
as `{"error": "…"}`, so a model can correct its arguments in the same turn:

    "offer": { "tool": true, "model": true,
               "description": "Offer the visitor a trade",
               "input": { "give": { "type": "string" },
                          "take": { "type": "string" } },
               "required": ["give", "take"],
               "check": "/offer/check",
               "apply": { "entity": { "eid": "$o" },
                          "deal": { "give": "$give", "take": "$take" } } }

The check guards this command only. Another write of `deal` does not pass
through it.

### floor, discoverable and readOnly

- **`floor`** is the least authority a caller needs: `"person"` (anyone signed
  in), `"editor"` (a member who may write) or `"owner"`. Without it, anyone the
  app's `access` lets in may call the command. `"person"` opens the command to
  anyone signed in even on a private app: a shop's checkout, open to customers
  who are not its members. The store and the worker still check each read and
  write the command makes.
- **`"discoverable": false`** leaves an internal command out of `commands`,
  `./api/commands` and the list a refused call offers. It can still be run by
  name with `command` (within its `floor`) and by scheduled work in the store.
- **`"readOnly": true`** is only for a `worker` command, and says it leaves the
  store unchanged, so `commands` lists it as `reads`. A `query` command always
  reads and an `apply` command always writes, so neither takes it.
