# @yaks/connector

yaks.app's MCP connector: what a person's AI agent connects to, the guide it
reads, the commands it runs, and what a host lends the tools that answer it. It
imports what it needs of [@yaks/platform](../platform/README.md), which does not
import it. Each name below is `@yaks/connector/<name>`.

## The connector

A host lends its plugins, stores and the caller's standing; these decide what a
call may do and what its answer carries.

- `connector-roster`: the tools a connector offers beside its stores' own, each
  plugin's declared tools bound to take the caller
- `connector-request`: what a request says of itself before a tool runs: its
  session, client, instrument and how much of the caller's reach it reads
- `connector-serving`: the guide, pages and prompts served beside the tools, and
  what a result carries back
- `connector-calls`: one tool run for one person, its answer and what is unseen
  in the space it worked in
- `connector-news`: what a client's `subscriptions/listen` stream hears
- `preauth`, `anon`: what answers before anyone has signed in
- `vocab`, `tools`: the declarations and code of the tools below
- `support-tools`: `feedback` and `about`
- `guide-tools`: `guide`, over the pages the host lends it; `vocab`'s
  `guideSlots` names them in its words
- `command-tools`, `command-pool`: the fixed pair that lists and runs the
  commands apps and connected sources change
- `address-arguments`: the names and former addresses the app and space tools
  accept
- `file-operation`, `attachment-text`, `kit-advice`: what the app file and
  release tools read of their arguments and say back
- `refusal-loop`: telling a caller to stop retrying the same refusal
- `wire`: the Wire Durable Object, which keeps the MCP stream log, connector
  activity and refusal streaks
- `person-wire`: the calls a host makes to a person's Wire: the stream, replies
  owed, notices, connected activity and each session's last app

`aim`, `tool-reach` and `connector-upload` are
[@yaks/platform's](../platform/README.md#tools-across-a-persons-spaces), because
packages below this one read them.

## Connected agents and their guide

`agent-guide` says how a person connects each agent, `agents-view` and
`agents-browser` draw the Agents and New app pages, `agent-consent` draws the
approval page and `agent-token` mints an app agent's credential. `mcp-repl` and
`mcp-repl-browser` are the page at `/repl` for calling the MCP tools by hand.
`person-said` keeps what a person told their assistant.

## Apps as MCP servers

`app-mcp` is an app's own MCP server, and `app-agent` serves its agent guide and
approved calls. `app-guide` builds that guide from one release and caller, and
`guide-door` reads the connector's guide as the serving kernel has it.

## Commands

- `app-acts`: an app's write, read and file handover as one person, which its
  commands run over
- `app-commands`: an app's commands as its release declares them: `commandsOf`,
  its manifest's own (and `readTools` for a store's kept ones, each read through
  @yaks/vocab's older documents) with the two each kind is worth (`withKinds`,
  `kindsOf`, `generated`), and `index`, each kind in a line
- `app-command`: running one for a caller through the acts its host lends
  (`Acts`): `commandReply`, its floor checked and its answer said; `listed`, the
  commands a caller can discover; `workerReply`, the app worker's answer as a
  command's
- `app-command-run`: an app's commands as every door runs them (`appCommands`),
  over the declarations, app workers and customer record a host lends
- `capture`: what a connector answers a fixed corpus of MCP requests, to diff
  one checkout's against another's
- `tool-reach`: an app a caller was admitted to as its tools take it, an upload
  link and a space's connections (`toolReach`), over what a host lends
- `browser-reach`: what the managed browser tools reach for a caller
  (`browserReach`), over the sign-ins, machines and attachments a host lends
- `connector-door`: the connector itself (`connectorDoor`): `/mcp` for a person
  who signed in and for a stranger, its stream and its notices, over the
  directory, sign-in, tools and guide a host lends
- `code-tools`: code_mode over a door's tools (`codeTools`): a script's nested
  calls run as its caller, over the reach, kept results, REPLs and evaluator a
  host lends
- `outlasted-call`: a call that may outlast its caller (`outlasted`), run in an
  object a host lends, and its answer picked up later by its handle
  (`resultOf`); `outlast-home` names the object each run is kept in
- `outlast-object`: the Durable Object that runs those calls and keeps their
  replies and receipts. The host supplies the tool context, runner, and preview
  builder.
- `tool-reporter`: what a connector files when a tool breaks (`reporter`), with
  its client and whose account it was
- `call-ledger`: the in-memory graph a door records its calls in (`ledger`),
  passing what a tool wrote to the caller's graph
- `graph-commands`: the app's declared commands in its graph (`graphCommands`),
  as authorized by the store. A model turn runs a graph command there or takes
  the judged caller to the host to run a worker command.
- `store-commands` and `store-calls`: the commands and recorded calls an app's
  store owes, run outside it over its door (`storeCommands`, `storeCalls`)
- `app-roster`: what those apps say about themselves (`appRoster`): each one's
  address, what it holds, its commands and its notes, with a space's memories
- `app-reach`: the apps a caller reaches (`appReach`): those of their spaces,
  those they use as a customer, and one they address
- `command-sources`: what the command pool runs beside apps' own commands
  (`commandSources`): app services, MCP servers and connections
- `app-views`: the pages an app's commands draw in, as `ui://` resources a
  caller lists and reads (`appViews`), and the news that they moved
  (`viewsMoved`, `reachChanged`)
- `app-mcp-door`: the HTTP door of an app's own MCP server (`appMcp`), its OAuth
  metadata, and the app an MCP address names (`appAt`)

```ts
import { commandsOf } from '@yaks/connector/app-commands'
import { manifest } from '@yaks/store/manifest'
import { equal } from '@yaks/testing'

let source = {
  $defs: { recipe: { properties: { serves: { type: 'number' } } } },
}
let doc = manifest(source)

// each component is a kind, and a kind is worth two commands
equal(Object.keys(commandsOf(source, doc, 'recipes', [])), [
  'add_recipe',
  'find_recipe',
])
```

`tool-by-name` calls a tool by its name through `command`, for a client whose
kept tool list lacks it.

## Connected activity

`connected-activity` is the private feed of what a person's agents are doing:
`connected-activity-wire` keeps it, `connected-activity-view` draws it,
`connected-activity-browser` mounts it and `connected-work` sends what the
connector observed to the person's sessions.

## MCP conversation metadata

An authenticated MCP client with a durable conversation reference can put its
opaque identifier in `tools/call` metadata at
`params._meta["app.yaks/conversation"]`. Use 1–160 printable ASCII characters.
Send the same reference for each call in that conversation. Without it,
`conversationIn` reads the key the client already sends: `openai/session`
(ChatGPT), `com.anthropic/session` (Claude), `gen_ai.conversation.id` (Cursor),
`vscode.conversationId` (VS Code) or `sessionId` (Codex). yaks.app scopes it to
the person and the connection and keeps only the derived grouping key. A client
without a reference can keep its connector session by returning the
`Mcp-Session-Id` header from initialization. Clients can send a machine name in
`params._meta["app.yaks/machine"]` to label their calls in the account's private
feed. Use up to 48 ASCII letters, digits, periods or hyphens, beginning with a
letter or digit.

`listings` holds the MCP addresses: `/mcp`, which any MCP client connects to,
and one for each directory listing whose rules limit what its calls may do.
`connectorPath(path)` says whether the connector answers there, and
`withholdsOf(path)` which outputs calls to it may start no model for.
`listingOf(path)` holds all its limits, the tools it `omits` among them, and
whether it is `viewless`, offering no page of an app's as a `ui://` resource:

```ts
import { connectorPath, listingOf, withholdsOf } from '@yaks/connector/listings'
import { equal } from '@yaks/testing'

equal(connectorPath('/mcp/claude'), true)
equal(connectorPath('/mcp/other'), false)
equal(withholdsOf('/mcp'), undefined)
equal(withholdsOf('/mcp/claude')?.outputs, ['image', 'video', 'audio'])
equal(listingOf('/mcp/chatgpt').omits?.test('code_mode'), true)
equal(listingOf('/mcp/claude').viewless, true)
```
