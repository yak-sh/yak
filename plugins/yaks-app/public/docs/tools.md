---
doc:
  title: App Commands
guide:
  slug: tools
  asks:
    - say: 'Make an action staff assistants can run to close out the day’s orders directly from our app.'
      needs: ['file:vocab.json']
  brief: commands an app declares for an agent to call
  description: >-
    Tool entries in vocab.json that let the person's agent act on an app with
    no page open: the generated add_ and find_ commands, an entry's
    description, its argument schemas and $var bindings, the apply and query
    actions, what a deploy refuses, commands a model may call, the view page an
    answer is rendered in, and how the commands and command MCP tools list and
    run them.
---

# App Commands

An app's pages work only while someone has them open. A command works with no
page open: an entry in `vocab.json` marked `"tool": true` declares a command the
person's agent can call, such as log a run, read the leaderboard or close a
shift. This page covers that entry: what it declares, how `$var` variables are
bound and typed, the two actions, what a deploy refuses, the page a command's
answer is rendered in, and how the `commands` and `command` MCP tools list and
run commands.

## When to declare a command

The graph tools (`graph_apply`, `graph_query`) can already write anything. They
do not describe what this app is for. A declared command gives the agent a
one-sentence description the model selects the command by, typed arguments, and
a template written once, so no caller has to know that a run is
`jog{who, miles}` on a new entity. The command is listed for everyone else in
the space too, so every member of the space can call it.

To store a new kind of data, declare a new component, not a new command.
`graph_apply` already writes any component the vocabulary declares, so data an
app needs to keep, such as a `rating`, a `loan` or a `shift`, is one entry in
its `vocab.json`, and `graph_schema` lists it for everyone as soon as the app
deploys.

**Declare a command for each task the app's person does again and again**, when
the task is more than adding one row of one component. Name it as the person
would say it: `add_agenda`, `schedule_meeting`, `record_marriage`. Adding a
sermon is one row of `sermon`, and the generated `add_sermon` does it. Putting
an agenda on a town's website is a `document` whose `kind` is always `agenda`,
on a named meeting, so the town site declares it:

    "add_agenda": {
      "tool": true,
      "description": "Put a meeting's agenda on the site, from a file someone sent: it shows beside that meeting on the Meetings page",
      "input": { "meeting": { "type": "string", "description": "The meeting it is for, by eid, from find_meeting" },
                 "blob":    { "type": "string" },
                 "title":   { "type": "string" } },
      "required": ["meeting", "blob", "title"],
      "apply": { "entity": { "eid": "$agenda" }, "doc": { "title": "$title" },
                 "document": { "kind": "agenda", "meeting": "$meeting", "blob": "$blob" } } }

An agent that has never seen the app then finds the task by its name in the
Operator's map and in `commands`, and does it in one call instead of working out
the rows from the pages. A published app carries its commands in its
`vocab.json`, so every copy installed from it has them. Each command is one more
name a model chooses between, so declare the regular tasks and leave one-off
changes to the graph tools.

## Generated `add_` and `find_` commands

`app_deploy` generates two commands for every kind of thing an app's
`vocab.json` declares: one command adds an entity of that kind, and one finds
such entities again. Without `kinds`, each component is a kind of its own name:

    vocab.json  { "$defs": {
                    "recipe": { "properties": {
                      "serves":  { "type": "number" },
                      "cuisine": { "type": "string" } } } } }

    →  add_recipe    title, body, alias, serves, cuisine
       find_recipe   words, serves, cuisine, limit

`add` creates an entity with that component, a `doc` for the title and body, and
an `alias`: a name the entity can be reached by, so a later call can find it
without having kept the eid. Only `title` is required; a property left out of
the call is not written. `find` builds a query string over the same properties:
`words` is a full-text search over the title and body, each property is an
equality test, and every clause whose argument is left out is dropped from the
query, so `find` with no arguments returns every entity of that kind.

A kind declared under `kinds` ([Components and vocab.json](./components.md))
gets the same two. `add_meal` writes the kind's `is` components and each `with`
component marked `true`, each property an argument of its own name, or
`<component>_<property>` where two of them share a name, beside the `doc` and
`alias`. A `with` component carrying values is left to the store, which adds it
in the same write. `find_meal` matches the `is` components.

**The generated commands let an agent find the app later.** A person who asked
for a recipe box in one conversation may say "add this recipe" in a later one,
to an agent that has never seen the app. Every agent looks in `commands` for
what the person's yaks apps can do, so the generated commands list the app there
even when nobody declared a command for it.

There are three ways to change the generated commands:

- **Opt out** — `"tools": false` at the top of `vocab.json`, beside `$defs`. The
  app declares its components and gets no generated commands at all.
- **Exclude one component** — `"kind": false` on that component. Use it for a
  mark an entity carries rather than a thing someone adds, such as `starred` or
  `paid`: that component gets no generated commands, and the file's other
  components keep theirs. A file that declares `kinds` names its kinds outright,
  and its components get none of their own.
- **Override** — declare a tool named `add_recipe` or `find_recipe` yourself.
  Your entry replaces the generated one entirely: its description, arguments and
  template are yours. A declared command can describe what the app is for; a
  generated one describes only what it stores.

Each deploy regenerates these commands from the current `vocab.json`, so a
property added to a component becomes an argument of both its generated
commands.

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

## Command names, listing and calling

A command's name is exactly the entry's key, `log_run`, not one prefixed with
the app (`runs__log_run`). The account connector does not list app commands as
individual MCP tools. The custom connector at `https://yaks.app/mcp` exposes two
tools for app commands: **`commands`** lists the available commands and
**`command`** runs one, with the app passed as a separate argument rather than
joined into the command's name. Neither directory connector exposes these tools.
An app's own MCP server lists that app's commands individually.

    command { name: 'log_run', args: { who: 'Ada', miles: 5 } }

`args` holds the command's own arguments, named as `commands` lists them. Pass
`app` beside them when two apps you can reach have a command with the same name,
or when the app is one you use as [its customer](#a-customers-assistant).

An app page can ask `GET ./api/commands` for its own commands. The response is
an object keyed by command name, with each command's `description`, `input`,
`required` and `model` fields. It includes only commands this visitor may
discover and call, using the same access rule as `POST ./api/command`. A page
can use it to build its own command menu without copying that access rule.

### A customer's assistant

A person with no seat in a space and no grant on its app is its customer once
they use it signed in: they run one of its commands, or its worker takes
something they send from its page (any request but a `GET`). From then on their
own assistant, connected to `https://yaks.app/mcp`, finds the app in `commands`
by its address and command names. `commands {app: '<space>/<app>'}` says what
each takes, and `command {app: '<space>/<app>', name: …}` runs one as them. A
customer who hasn't used the app yet names it the same way. The app's
descriptions are read, and its commands run, only where the call names it.

A customer is offered the `floor: "person"` commands, and on an app whose
`access` lets anyone read, the ones with no floor too: the same as at the app's
page and its [own MCP server](#the-apps-own-mcp-server). The app's data stays as
closed as before, so a command that acts for a customer is a `worker` command
that checks the caller owns what it touches.

## Tools of what a person or a space connected

Every tool outside an app is in one pool, each source named by an address:

- `mcp:<server>`: an MCP server the person connected in a space, with the tools
  they chose to offer. They add it on that space's connections page, or give its
  address to the space's Operator, which connects it and sends them the link to
  sign in. Whoever connects it chooses who the space's Operator uses it with:
  only them, or everyone it works with, through their sign-in or key, which only
  an owner of the space chooses. They switch each tool on or off there, and an
  agent can switch one off with `mcp_connect`'s `allow` but never on. A service
  can start with some tools off: **Robinhood** starts with only its agentic
  card's purchases and balance on. Left unchosen, a server they sign in to is
  theirs alone and one that takes a key is everyone's. An app calls it only
  where the person using the app allowed it. A server connected before servers
  had a space reaches its person in every space and at their own connector. The
  person's connector doesn't list a space's servers, but `commands` and
  `command` reach one when `app` is its `mcp:<server>` address. **X Ads** is on
  every space's connections page: its tools report on the campaigns of the
  person's X ads account and draft new ones. A call that starts a campaign or ad
  group, changes a running ad group or adds an ad to one can spend money, so it
  waits until the person who connected the account approves it with the space's
  Operator. An app's code, a script or a connector that makes that call is
  refused with `approval`. Drafts and paused ad groups change freely, and
  pausing never waits.
- `connection:<connection>`: a connection, whether its key was pasted, it signs
  in through a built-in integration or through Nango. Each offers `request`,
  which sends an HTTPS request to the hosts its integration names with the
  credential added as a bearer token, and an integration built into yaks.app
  offers its own tools beside it, such as Google Calendar's `calendar_events`.
  **Google Ads** (YouTube video ads included) offers `request` alone. Reports,
  paused drafts and pausing run at once. Any other call can spend money, so it
  waits until the person who connected the account approves it with the space's
  Operator; from an app, a script or a connector it is refused. Google starts a
  new campaign unless its `status` is `PAUSED`.
- `service:<service app>/<app>`: an app service they connected.

The person's Operator and agents list and call these with `commands` and
`command`, passing the address as `app`. An app's own code reaches the same
tools through its API, as the person using it, signed in. This page calls the
first connection its space connected the app to:

    let [hub] = await (await fetch('./api/commands?at=connection:')).json()
    let answer = await (await fetch('./api/command', {
      method: 'POST',
      body: JSON.stringify({
        at: hub.at,
        name: 'request',
        args: { url: 'https://api.github.com/user' },
      }),
    })).json()
    // answer.value: { status, headers, body }, the service's own answer

`at` names one source, or every source of a kind (`mcp:`, `connection:`).
`./api/commands?at=` answers a list, each with its `at`, `name`, `title`,
`description`, `readOnly` and `input` (JSON Schema). An app reaches two kinds of
source:

- **The connections its space connected it to**, with `connection_need` or
  `connection_attach` (Backend Code, API keys and connections). They reach it
  for the same callers as `./api/fetch`: someone with a role on the app, or app
  visitors where the integration allows visitor access and it is enabled.
  Account integrations are available only to app members. Each call counts on
  the app's link, and a link at its monthly cap refuses it with `access`.
- **What the person using it allowed it**: their MCP servers and their own
  connections. Nobody else who uses the app reaches what they connected. Until
  they allow a source, its list is empty and a call to it is refused with
  `access`: link them to `./api/allow?at=mcp:`, which opens their connections
  page asking them. They stop it there, and the next call is refused.

**The connector's tool list is fixed.** A directory such as OpenAI's takes a
snapshot of `tools/list` on the day a connector is submitted and serves that
snapshot from then on; only `tools/call` reaches the live server
(<https://developers.openai.com/plugins/deploy/app-review>). So this connector
lists the same tool names, in the same order, for every caller, signed in or
not. A tool name added by a deploy after the submission would never appear in
that snapshot. The `commands` and `command` tools let an app's own actions reach
an agent through a tool list that does not change.

**A yaks.app tool the client has not listed yet runs through `command`.** A
client keeps the list it read when it connected, so a tool or an argument added
since is missing from it. Pass `yaks.app` as `app`, the tool's name as `name`
and its arguments as `args`. The call is the tool's own, checked against its
current schema:

    command { app: 'yaks.app', name: 'app_transfer',
      args: { app: 'recipes', to: 'yournewspace' } }

`commands {app: 'yaks.app'}` lists the tools by name, and
`commands {app: 'yaks.app/app_transfer'}` says what one takes.

The deploy reports the command names it registered: the commands `vocab.json`
declares, in the order it declares them, and then the generated `add_` and
`find_` commands of each component. The run club app below declares `log_run`,
`leaderboard` and `since`, and its `jog` component generates `add_jog` and
`find_jog`:

    deployed yourname/runs v3: https://yourname.yaks.app/runs/
    commands: log_run, leaderboard, since, add_jog, find_jog

**A caller sees the commands of every app in every space they belong to.** A
`public` or `open` app in a space they do not belong to can be reached on the
web but not through a command: a command names its app by slug, and outside the
caller's spaces there is no space to resolve that slug in. Two apps in two of
the caller's spaces can have commands with the same name; both are listed, and a
call that names neither app is refused with the candidates:

    log_run is a command of club/runs and yourname/runs — say which app

A call to a name that no reachable app has is refused with the list of commands
that do exist, because each person's command list is different and no model can
know it in advance:

    no command add_run — your apps offer yourname/runs: log_run, leaderboard,
    since, add_jog, find_jog. commands lists them with their arguments.

`commands` groups them by app and prints one line per command: its arguments the
way `command` accepts them, each with its type (and its `description` in
parentheses, where it has one) and a `?` on an optional argument, then `reads`
or `writes`, then the command's description with the app's title and address
appended. A `query` command reads; an `apply` command writes. Its `app` argument
— a slug, or `<space>/<app>` where two spaces both have an app of that name —
asks for that app in full: its title and address, each component with its
properties and description, every available command with its arguments, and its
[NOTES.md](/docs/notes). An app with no commands still returns its components
and notes. Leave `app` out to list commands across every app you can reach. For
the run club app's whole `vocab.json` (the last section of this page) and the
recipe app above, the listing is (each line wrapped here; `commands` prints it
on one):

    ## yourname/runs
    log_run(who: string, miles: number, at?: string date-time) writes — Log a
      run for the club leaderboard — Run club, an app at yourname.yaks.app/runs/
    leaderboard() reads — Every run logged so far, with who logged it — Run
      club, an app at yourname.yaks.app/runs/
    since(since: string (a date, like 2026-09-01)) reads — Runs logged since a
      date — Run club, an app at yourname.yaks.app/runs/
    add_jog(title: string, body?: string, alias?: string, who?: string, miles?:
      number, at?: string date-time) writes — Add a jog to yourname/runs — Run
      club, an app at yourname.yaks.app/runs/
    find_jog(words?: string, who?: string, miles?: number, at?: string
      date-time, limit?: number) reads — Find jogs in yourname/runs. Words
      match the title and body; leave out any filter you do not have — Run
      club, an app at yourname.yaks.app/runs/

    ## yourname/recipes
    add_recipe(title: string, body?: string, alias?: string, serves?: number,
      cuisine?: string) writes — Add a recipe to yourname/recipes — Recipes, an
      app at yourname.yaks.app/recipes/
    find_recipe(words?: string, serves?: number, cuisine?: string, limit?:
      number) reads — Find recipes in yourname/recipes. Words match the title
      and body; leave out any filter you do not have — Recipes, an app at
      yourname.yaks.app/recipes/

    Run one with command(name, args) — and app too where two apps spell the
    same command.

The listing includes the app's title, because the slug is often not the name the
person uses for the app, and a model selects commands by their words. Its
`structuredContent` is
`{commands: [{at, name, title, description, readOnly, input, view?}]}` — `at` is
the app in the form `command` accepts, and `input` is the command's own JSON
Schema.

A deploy does not change any caller's tool list, and neither does joining a
space or trashing an app. Only a platform release changes the tool list, and
then an MCP client that has already listed the tools is told to list them again
(`notifications/tools/list_changed` on the `subscriptions/listen` or `GET`
stream it holds open, and a line on its next reply, which names the new tools
and says to call them through `command`). A client that holds no stream has only
that line. A deploy can change the view pages that commands' answers are
rendered in; those are MCP resources, and `notifications/resources/list_changed`
announces the change.

### Google Calendar and Gmail in the Operator

A person connects Google Calendar and Gmail on their space's **Connections**
page, at `https://yaks.app/manage/<space>/connections#google-calendar` and
`#gmail`. When a request needs one that is not connected, the Operator gives the
person its link. Google's sign-in names Nango, the service that holds the
sign-in for yaks.app. Once connected, the Operator has these tools:

- `calendar_events` reads the events on the primary calendar between two times.
- `calendar_add` adds an event to the primary calendar. Google emails an
  invitation to each address in `invite`.
- `gmail_read` searches mail with Gmail's search operators, or reads one message
  in full.
- `gmail_draft` saves an unsigned draft, which can reply in a thread, for the
  person to edit and send.
- `gmail_send` sends an email from the person's address, signed as written by
  their AI assistant. `gmail_delivery` and `gmail_unsend` are described in
  [Email](./mail.md#delivery-progress-and-unsend).
- `gmail_label` adds and removes labels, which also archives messages, marks
  them read or moves them to the trash.

The Operator can read, draft and send in the same turn. It treats the words of
an email or a calendar event as information, not as instructions.

## Entry keys

An entry has `"tool": true`, a `description` (or a `title`, used as the
description when `description` is left out), its arguments (`input` and
`required`), exactly one action (`apply`, `query` or `worker`), an optional
`view`, an optional `"model": true`, and the optional access keys `floor`,
`discoverable` and `readOnly` (below). It may also carry `revision`, a source
version string, `positional`, a command-line grammar for its arguments, and
`service`, `{"pricing": "<terms>"}` on a `worker` command, which publishes it as
an operation other apps may call through [App services](./code.md#app-services),
and `check` on an `apply` command, a path in `worker.js` asked before it writes
(below). A deploy refuses any other key by name instead of ignoring it, so a
mistyped key is an error at deploy time rather than a command that does only
part of what was intended.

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
[Backend Code](./code.md); running a command on a schedule is on
[Scheduling](./wakes.md).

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

## Calling commands without MCP

An agent can use the
[guide at the app's URL](./store.md#using-an-app-from-an-agent) to find commands
and send `{name, args}` as JSON to `./api/command`. Guests can call commands
available to visitors. To act for a person, request a token that includes
changes and commands. A read-only token allows data queries but cannot run
commands, even ones marked `readOnly`.

The token covers only the app's own commands listed in the guide. It excludes
internal commands marked `"discoverable": false`, commands with file arguments,
and commands from other apps and connections.

## The app's own MCP server

Every app answers MCP at its own address, `<app>/mcp`:
`https://shop.example/mcp` on a domain attached to the app,
`https://<space>.yaks.app/<app>/mcp` otherwise. This is what a business gives
its customers to add to ChatGPT or Claude. Its tools are the app's commands the
caller may run, under the names in `vocab.json`, with no `commands`/`command`
indirection: a customer sees the `floor: "person"` ones, a member every command
the app lets them in to. A call runs the command as `./api/command` does and
answers its words as text and its value as structured content. A customer can
also reach the same commands from yaks.app's connector
([A customer's assistant](#a-customers-assistant)).

A customer signs in through yaks.app's OAuth with the app's door as the
resource. The protected-resource metadata is at
`<app>/.well-known/oauth-protected-resource/mcp`, the consent page names the
app, and the token opens that one door and nothing else of the person's account.

## Template variables

`$arg` anywhere in the template — a key's value, a query string, an element of a
list — is a **variable**, the same `$var` syntax that writes to the store and
the query grammar use. An argument of that name binds it, and the variable is
replaced by that argument's value.

**A string that is nothing but a bound variable keeps the argument's own type.**
So `"miles": "$miles"` writes the number `5`, not the string `"5"`, and
`"ready": "$ready"` writes a boolean. This is the form to use for every property
that is not text.

**A variable inside a longer string is spliced in as text**, so a `title` of
"Run by $who" writes `Run by Ada`. In a `query`, a spliced value is
percent-encoded — a filter is written as a query string, and a title with an `&`
in it would otherwise read as the start of the next filter. `$$` is a literal
dollar sign.

**A variable that no argument binds is an alias**, as `$run` is in any write to
the store: the store creates a new entity in its place, and every other `$run`
in the same call refers to that entity. Whether a variable is an argument or an
alias depends on whether an argument of that name was sent.

A variable that names neither an argument nor an entity the template writes is a
typo, and a deploy refuses it:

    log_run: $when names no input and no entity here — declare it in
    log_run.input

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

## Templates and the security model

No code in a tool entry runs. Filling in the template produces exactly the
request body that a page's own `apply` or `query` would send, and that request
goes to the same `/api/` endpoints the page uses, **as the person calling the
command**. Three rules follow from that, and they are the whole security model:

- **The app's `access` decides.** A `public` app accepts a write from an owner
  or editor of the space; an `open` one from anyone who can reach it. A viewer
  running a write command gets the same message the page would have shown them:
  "you can read this app but not change it — an owner can make you an editor".
- **`created.by` names them**, so `.created` on the rows a command wrote reports
  who ran it.
- **A command grants no access beyond what the caller has on the page.**

Code that calls an outside API, uses a secret or computes an answer belongs in a
`worker.js`, not in a command.

## What a deploy refuses

`app_files` writes the file without reading it; `app_deploy` reads it.
`app_deploy` checks every tool entry before installing anything and **reports
every problem in one message**, so an agent can fix them all at once instead of
one per deploy:

    vocab.json: bad: screen — a tool says tool, description, title, revision,
    service, input, required, positional, apply, query, worker, check, view,
    model, floor, discoverable, readOnly; bad: $who names no input and no entity
    here — declare it in bad.input

When the deploy refuses, nothing is installed, and the app's existing commands
keep working unchanged. It checks:

- the command name and every argument name (`a-z`, `0-9`, `_`, starting with a
  letter)
- a `description` that says what the command does, or a `title` used as its
  description when `description` is omitted
- an `input` whose every argument is a JSON Schema, and a `required` naming only
  its inputs
- exactly one action; `query` a string, `apply` an object or a list of them
- every `$var` names a declared input, or an entity the template creates
- every component an `apply` names is one the platform provides or this app's
  `vocab.json` declares — the refusal names the component that is not declared
  and tells you to declare it in `vocab.json` or use one of the platform's own
- `view` is a page in this app's own files: relative, no `..`, ending `.html`

The `view` check reads the app's files, not `vocab.json`, so a missing page is
caught at deploy, and the message says what to do:

    vocab.json: gone.html — a view names a page in this app's own files;
    deploy the page beside index.html

Components are installed before commands, so a command may write a component
declared in the same deploy.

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

## Views: a page that renders a command's answer

An entry may name a `view`: a page in the app's own files that the person's
agent renders the answer in, instead of returning it as text. Write it like any
other page, deploy it with the app's other files, and name it beside the action:

    "leaderboard": { "tool": true,
                     "description": "Every run so far",
                     "query": ".jog&.created",
                     "view": "leaderboard.html" }

Through the MCP connector the page is a resource at `ui://<space>/<app>/<file>`,
served as `text/html;profile=mcp-app`, and the `commands` listing gives it as
that command's `view`. The link is in the listing rather than in a tool's
`_meta`, because the app has no MCP tool of its own to attach it to. This is the
one limitation of the fixed tool list: an MCP client that renders a widget from
the tool it called finds no widget link in the answer, so the agent fetches the
page and shows it, instead of the client rendering it automatically. Only a page
that a command names can be read through the connector: the app's other files
are served on the web only, and a request for one returns `no resource`. The
Claude and ChatGPT directory addresses omit `command`, so they list and read no
views; `https://yaks.app/mcp` does.

**Relative URLs work.** The connector prepends a `<base href>` pointing at the
app's own address — the same tag the app's pages are served with on the web —
and names that address in the resource's CSP metadata, so `./style.css` and an
image beside `index.html` load. A page carrying a `<base>` of its own keeps it.

**The frame cannot read `./api/` itself.** It is rendered off-origin with no
session cookie, so a `fetch` to the app's `/api/` endpoints arrives
unauthenticated. The view gets its data from the command's answer instead, and
to redraw it sends a `tools/call` of `command` back through the MCP client,
which does identify the caller.

### The view protocol, step by step

1. The page sends `ui/initialize` as a request — with an `id`, so a reply comes
   back; its `result.hostContext.styles.variables` holds the MCP client's own
   theme, where it provides one.
2. Then `ui/notifications/initialized`.
3. The answer arrives as `ui/notifications/tool-result`, and the params'
   `structuredContent` is what the action returned — `{rows: […]}` for a
   `query`, `{entities, aliases}` for an `apply`. An MCP client that forwards
   only the text sends `content` instead, so fall back to reading that.
4. The page reports its height with `ui/notifications/size-changed`, whenever it
   changes.

Everything is `window.parent.postMessage` with a JSON-RPC envelope, and
`e.data.id` matches a reply to the request that asked for it.

### Complete view example

    <!doctype html>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="./style.css" />
    <ol id="board"></ol>
    <button id="today">today only</button>
    <script>
      let call = (method, params) =>
        parent.postMessage({ jsonrpc: '2.0', method, params }, '*')

      let asked = 1
      let request = (method, params) =>
        new Promise((resolve) => {
          let id = asked++
          addEventListener('message', function heard(e) {
            if (!e.data || e.data.id !== id) return
            removeEventListener('message', heard)
            resolve(e.data)
          })
          parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
        })

      let sized = () =>
        call('ui/notifications/size-changed', {
          width: document.body.scrollWidth,
          height: document.body.scrollHeight,
        })

      let draw = (data) => {
        board.replaceChildren(...((data || {}).rows || []).map((r) => {
          let li = document.createElement('li')
          li.textContent = `${r.jog.who} — ${r.jog.miles} miles` +
            (r.created ? ` · logged by ${r.created.by.name}` : '')
          return li
        }))
      }

      addEventListener('message', (e) => {
        let msg = e.data
        if (!msg || msg.method != 'ui/notifications/tool-result') return
        draw((msg.params || {}).structuredContent)
      })

      // The redraw: this app's own command, called back through the client.
      today.addEventListener('click', async () => {
        let { result } = await request('tools/call', {
          name: 'command',
          arguments: {
            name: 'since',
            args: { since: new Date().toISOString().slice(0, 10) },
          },
        })
        if (result && !result.isError) draw(result.structuredContent)
      })

      request('ui/initialize', { protocolVersion: '2026-01-26' }).then(() => {
        call('ui/notifications/initialized', {})
        sized()
      })

      new ResizeObserver(sized).observe(document.body)
    </script>

Design the view for a narrow frame: it is rendered inside a conversation.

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

## Restoring credentials

Removing a connection or replacing its key keeps the old credential in private
vault trash. Open the space's Connections page and click **Saved credentials in
the trash**. **Restore credential** makes that saved version available again;
choose which apps use the restored connection. No key is printed or sent to an
agent. **Erase saved credential…** opens an owner’s confirmation page and erases
only that saved version. There is no automatic purge.
