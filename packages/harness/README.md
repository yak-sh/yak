# @yaks/harness

Runs agent sessions over a yak graph: what the session runner is lent (models,
tools, skills and a machine, where the host has one) and the terminal app. It is
a plugin for `yak` ([@yaks/cli](../cli/README.md)): `yak session new` and
`yak session send` run sessions, and `yak session tui` opens the terminal app.
The harness opens no graph of its own. The `yak` config says which packages a
graph is made of, and its host supplies the storage, blob stores and credential
storage.

## Terms

Other packages define these terms:
[entity, bundle and batch](../graph/README.md#data-model),
[tool](../graph/README.md#tools), [call](../tools/README.md#calls-and-answers),
[session, transcript and entry](../session/README.md#sessions-and-transcripts),
[claim](../session/README.md#claims), [task](../task/README.md),
[model and provider](../model/README.md#model-interface),
[host](../host/README.md), [machine and workspace](../machine/README.md),
[process](../process/README.md#stored-components),
[effect](../effects/README.md#declare-an-effect-and-handle-it) and
[persona](../persona/README.md).

This README adds:

- The **runner** is [@yaks/session](../session/README.md#running-a-transcript)'s
  loop, which asks the model and runs the calls it makes.
- To **lend** is to give the runner or a plugin a capability, as an option or
  through the host: a model, tools, a workspace binding.
- The **agent** (`Agent`) is what `agent()` and `local()` return: the runner
  working a graph, with methods that start, send to and read sessions.
- A **`Harness`** is a graph a `yak` config composed, as `hosted()` hands it to
  `local()`: its graph, effects, vocabulary, vault and artifacts. "The harness"
  is this package.
- A **native session** is a session the runner runs, marked `native{}`, as
  opposed to an outside CLI's session.
- An **ask** is the entry that records one model request.
- A session is **settled** when its current turn has finished with no calls left
  to run, and it can take new input.
- A **child** is a session another session started with `spawn` or `fork`; a
  **fork** is a child that begins with its parent's transcript.

## Use

List `@yaks/harness` among a `yak` config's plugins, beside the packages whose
vocabulary it uses: `@yaks/session`, `@yaks/tools`, `@yaks/context`,
`@yaks/model` and the providers it may ask, `@yaks/blob`, `@yaks/machine`,
`@yaks/process`, `@yaks/secrets`, `@yaks/key`, `@yaks/alias`,
`@yaks/connections`, `@yaks/mcp-client`, `@yaks/git`, `@yaks/effects`, and the
work (`@yaks/doc`, `@yaks/edge`, `@yaks/task`, `@yaks/project`). `PLUGINS` in
`@yaks/harness/testing` is such a list, in a config's order. Then:

```sh
yak session new 'reply with the word pong'
yak session new 'inspect the task graph' --persona <persona>
yak session new 'what is an entity?' --topic <topic>
yak session tui
yak session send <session> 'and again'
yak session send <session> 'continue here' --provider openai --model gpt-6.2-sol
yak session list
yak session peek <session>
yak task list
yak model list
yak auth openai
```

`session new` and `session send` write the input, wait while the transcript runs
wherever the graph's effects are worked, and answer with the entry it settled
on, so a command line prints the reply. `session send` can select another
provider and model on the same session. `yak session new '…' --tui` opens the
terminal app selected on that session. `yak session tui` opens it without
creating a session; `yak session` still lists its subcommands. The transcript
scrolls and word-wraps beside the Sessions and Context usage panels. Enter
starts a session (or sends to the selected one); Shift+Enter inserts a newline.
In NORMAL mode, `b` opens a 20-row session browser, `>` and `<` change pages,
and Ctrl+N / Ctrl+P or Alt+Down / Alt+Up select roots on the visible page.
Ctrl+O selects a new session, PgUp / PgDn scroll, and Ctrl+C quits. Shift+Enter
needs a terminal supporting kitty keyboard sequences (Alt+Enter also inserts a
newline). On a new session, NORMAL `P` chooses a persona from the graph for that
session. `--persona` accepts a persona id or registered name; the session keeps
that choice, and each of its asks is told the persona as it reads then.

`--topic` opens the session on a topic ([@yaks/topic](../topic)): it keeps the
topic as `session.topic`, wears the oracle persona (`ORACLE`) unless `--persona`
names another, and each of its asks is told the topic tree compiled from it
(what `yak topic read` prints) after the persona's text. A question the topic
already answers is answered with no tool call.

`local()` runs the harness over a host's graph, here one held in memory:

```ts
import { local } from '@yaks/harness/local'
import { memory } from '@yaks/harness/testing'
import type { Model } from '@yaks/model'

// A local model for this example; replace it with a provider adapter.
let model: Model = async (request) => ({
  id: crypto.randomUUID(),
  model: request.model,
  items: [{ kind: 'assistant', text: 'pong' }],
})
let a = await local({
  name: 'example-model',
  h: memory(),
  model,
  tools: [],
})
try {
  let s = await a.start('reply with the word pong')
  await a.idle(s)
  for (let e of await a.transcript(s)) console.log(a.line(e))
} finally {
  await a.close()
}
```

Pass the graph as `h`; closing the agent runs its `close`. Do not spread it into
the options: `local({ ...hosted(host) })` is rejected by both the type contract
and a runtime check.

## Exports

| Import                  | Main exports                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/harness`         | `agent`, `lend`, `begin`, `seed`, `sessionTitle`, `titleOf`, `defaultUsing`, `usingFor`, `HARNESS`, `selectedUsing`; web platform only |
| `@yaks/harness/local`   | `local`, `here`, `hosted`, `harnessTools`, `graphTools`, `artifactTools`                                                               |
| `@yaks/harness/worn`    | `openedAs`, `personaOf`, `offeredTo`, `dropsFor`: what a transcript's persona gives it                                                 |
| `@yaks/harness/skills`  | `skillItems`, `skillRead`                                                                                                              |
| `@yaks/harness/machine` | `machineTools`, `workspaceTools`, `machineDeclared`, `rooted`, from [@yaks/machine](../machine/README.md)                              |
| `@yaks/harness/vocab`   | `docs`, the harness's own vocabulary                                                                                                   |
| `@yaks/harness/tools`   | `runs(host)`, the functions behind the tools `vocab.json` declares                                                                     |
| `@yaks/harness/effects` | `effects`: handles `session_run`                                                                                                       |
| `@yaks/harness/routes`  | `routes(host, options)`: model steps and whole turns answered for another host                                                         |
| `@yaks/harness/cli`     | `commands`, `yak session tui`                                                                                                          |
| `@yaks/harness/tui`     | `App`, `changes`, `views` (a lone session or entry drawn as the terminal app) and `open`                                               |

- `agent()` lends a graph the session runner (@yaks/session `running`), works
  the runs its commits owe, and exposes session methods. Whatever touches a
  machine is an option its host lends: tools, remote tools, what a new session
  opens with, defect reports, and what to release on close. `lend()` is that
  runner alone.
- `local()` is `agent()` over a graph a `yak` config composed: it lends
  provider-backed machine tools, images, MCP and the OpenRouter sign-in
  (`here()`), and adds the terminal's entry rendering.
- `@yaks/harness/effects` handles `session_run` where a `yak` host lists the
  harness: the same runner and configured workspace bindings, wherever that
  host's effects are worked.
- `hosted()` is a graph a `yak` config composed (@yaks/cli `compose`), as the
  runner and its tools use it. Which packages that graph is made of, and so what
  a write means, is the config's.
- `harnessTools()` combines machine, delegation and graph tools.
- `@yaks/harness/vocab` and `/tools` are its facets as a plugin (@yaks/cli
  `compose`): its own vocabulary and the functions behind its tools. `/tui` is
  its terminal view.

`agent()` needs only a graph, its effects, its vocabulary and the process
working it. `memory()` from `@yaks/harness/testing` is such a host over a graph
held in memory, with no config or plugin to load, `memoryHost()` is the host its
effects and routes take over that graph, and `harness()` composes the plugins
over SQLite. This example and several below use the first:

```ts
import { agent } from '@yaks/harness'
import type { Model } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'pong' }],
  })
let { g, fx, vocab, me, close } = memory()
let a = agent({ h: { g, fx, vocab, me }, model, release: close })
try {
  let s = await a.start('reply with the word pong')
  await a.idle(s)
  let replies = (await a.transcript(s)).filter((e) => e.output)
  equal(replies.map((e) => e.content), [{ body: 'pong' }])
} finally {
  await a.close()
}
```

## Tools

What a session is offered is its work's to say: a persona that contains
registered tools, itself or through a persona it includes (@yaks/persona
`offer`), offers exactly those tools to every session wearing it, chosen or
common, however it was started, and to its children. The names are any the host
can run: the runner's own (`shell`, `read`, `fork`) and the host's others
(`task_new`, `decision_new`, `search`, `spend_show`, `session_new`). The runner
reads them from the persona for each ask, with its text (`wear`, below), and the
ask records them as its `sending.tools`: a tool the persona gains or loses
reaches a session on its next ask, however long it has run. Each turn is offered
those and nothing else, and no skill catalogue unless `skill_read` is among
them. A persona containing no tool leaves the runner's own set and
[the host's tools](#the-hosts-tools), and an input that selected its own
(`sending.tools`, as a trial's or a builder's does) keeps them whatever the
persona contains. A tool is the `tool{name}` entity its host registers
(`.tool.name=topic_find`), and a persona offers it by a `contains` edge to that
entity.

`harnessTools(graph)` is the machine, delegation, artifact, text and graph
tools, and `local()` adds the skill loader to them:

```ts
import { harnessTools } from '@yaks/harness/local'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let h = memory()
let names = harnessTools(h.g).map((tool) => tool.name)
for (let name of ['shell', 'spawn', 'artifact_import', 'graph_query']) {
  equal(names.includes(name), true)
}
await h.close()
```

A host's own tool is one more entry in `tools`. A result longer than
`outputLimit` reaches the model as a summary
([Large tool results](#large-tool-results)):

```ts
import { agent } from '@yaks/harness'
import type { Model, Request } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let requests: Request[] = []
let model: Model = (request) => {
  requests.push(request)
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: requests.length == 1
      ? [{ kind: 'call', id: 'c1', name: 'greet', args: '{"name":"Ada"}' }]
      : [{ kind: 'assistant', text: 'done' }],
  })
}
let { g, fx, vocab, me, close } = memory()
let greet = {
  name: 'greet',
  description: 'Greet a person.',
  parameters: { type: 'object', properties: { name: { type: 'string' } } },
  run: (args: Record<string, unknown>) => `hello ${args.name} `.repeat(200),
}
let a = agent({
  h: { g, fx, vocab, me },
  model,
  tools: [greet],
  outputLimit: 512,
  release: close,
})
try {
  let s = await a.start('greet Ada')
  await a.idle(s)
  let result = (await a.transcript(s)).find((e) => e.result)!
  equal((result.content as { body: string }).body, 'hello Ada '.repeat(200))
  let sent = requests[1].items.find((item) => item.kind == 'result')!
  equal(sent.kind == 'result' && sent.output.length < 2000, true)
} finally {
  await a.close()
}
```

### The host's tools

A session whose persona contains no tool is told every tool the host serves to
agents (those `yak` lists for MCP), each by name and title. Their schemas stay
out of the request until `tool_load` names one (@yaks/session). So a session has
no need of `yak` in a shell: it calls `land`, `admin_logs` or `edit_list` as it
calls `graph_query`, and reads rows where the command line prints text. A tool
that takes a `cwd` is given the session's directory when the model names none.

`code_mode` (@yaks/code-mode) is sent whole beside them. It runs a JavaScript or
TypeScript function body with the same tools at `tools.yaks.<name>(args)`, for
what a shell would pipe, loop and sleep over: filter or join answers, call
several tools at once, or wait until a query says something. Each call a script
makes is attributed to the session, and `results.read(id)` reads an answer kept
earlier. Without a script and with `search`, it lists the matching tools and
their types. The script runs in a `deno` child that is denied every permission,
so files and commands stay with `read` and `shell`.

### Asynchronous tool calls

Native tool calls run as independent `session_tool` effects, not under the
transcript's lease. The completed model response writes each `call` with a
`tool_async` mark, and a request answers it with a Pending derived from that
mark (@yaks/session's `PENDING`). The Pending is a model-facing result, not
`result{call}`: only the ordinary tools runner's final result completes
execution. Calls overlap and a person can steer while they run. A final result,
an input, or the Pending entry of a call that outlasted its patience
(`patience`, default @yaks/session's `PATIENCE`) wakes `session_run`; there is
no model polling loop, and a call that answers sooner starts no turn of its own.
If nothing independent remains, the model ends its current response and the
graph asks it again when a result arrives.

The transcript stays running while tool finals are outstanding, even after
assistant prose. Stop prevents unstarted calls; already admitted tool effects
finish recording their outcomes, in a session that stopped or failed as in any
other. A result that reaches a failed session asks the model again; a stopped
one stays stopped. Outstanding calls prevent machine release. Execution claims
and restart inspection are still owned by `@yaks/tools`; recovery never blindly
repeats an uncertain side effect.

Tool effects share the configured effects-pool concurrency bound (64 by
default). Input is admitted immediately, but provider work can be delayed when
all effect slots are occupied; a tool that waits on work queued in the same
saturated pool is not guaranteed immediate progress. This is not unbounded
background concurrency or a reserved steering lane.

Submitted progress is never replaced by final text. Model replies are projected
immediately after their frozen `ask.through` boundary, before updates which
arrived during that request. Thus full-context replay extends the submitted
prefix instead of inserting a final result into its middle. OpenAI receives two
`function_call_output` items with the same call ID (progress, then final). Other
provider routes conservatively receive the final as a labeled user notification
after the first tool output. This preserves both outcomes without assuming every
Responses-compatible endpoint accepts duplicate tool outputs. Prefix stability
preserves cache eligibility, not a guarantee of a cache hit.

A call that outlasts its patience leaves the model to go on, and its final
result arrives later:

```ts
import { agent } from '@yaks/harness'
import type { Model, Request } from '@yaks/model'
import { PENDING } from '@yaks/session'
import { equal, until } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let requests: Request[] = []
let model: Model = (request) => {
  requests.push(request)
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: requests.length == 1
      ? [{ kind: 'call', id: 'c1', name: 'build', args: '{}' }]
      : [{ kind: 'assistant', text: 'ok' }],
  })
}
let built = Promise.withResolvers<string>()
let build = {
  name: 'build',
  description: 'Build the site.',
  parameters: { type: 'object' },
  run: () => built.promise,
}
let { g, fx, vocab, me, close } = memory()
let a = agent({
  h: { g, fx, vocab, me },
  model,
  tools: [build],
  patience: 0,
  release: close,
})
try {
  let s = await a.start('build the site')
  await until(() => requests.length == 2)
  let pending = requests[1].items.find((item) => item.kind == 'result')!
  equal(pending.kind == 'result' && pending.output.endsWith(PENDING), true)
  equal((await a.transcript(s)).some((e) => e.result), false)
  built.resolve('site built')
  await until(() => requests.length == 3)
  await a.idle(s)
  let result = (await a.transcript(s)).find((e) => e.result)!
  equal((result.content as { body: string }).body, 'site built')
} finally {
  built.resolve('site built')
  await a.close()
}
```

### Pending results

Synthetic tool progress acknowledges the provider protocol and owes one model
turn so the model can keep working while the call runs. Once that progress is
consumed, the transcript waits without repeating the turn. Actual input and
final results also owe model requests immediately, including while another tool
is still running. Submitted progress stays in the transcript and provider
continuation prefix unchanged.

### Large tool results

The harness supplies `result_query` for jq inspection and `graph_value_read` and
`graph_value_search` from `@yaks/blob`, including with custom tool sets. Tool
results over 16,384 UTF-8 bytes are replaced in model requests by a summary with
an id, size, shape and preview. Plain text, such as a command's output, is cut
past 12,000 bytes to its start, its end and the lines between that report a
failure, under a line naming its id. A graph tool answers Markdown and keeps its
rows beside it: a long one is cut the same way, and `result_query` reads the
rows (`.result[0].doc.body`). A tool marked `whole` (`skill_read`, the value
readers) is never cut. The full result remains in the transcript and blob-backed
storage. This applies equally to shell output, graph tools and third-party MCP
tools. Programs and connector clients receive complete answers. User messages
and instruction snapshots are unchanged. Set `outputLimit` on `agent()` or
`local()` to change the threshold. `result_query` and the two value readers also
take the id of the call that made a result (the one over it in the transcript),
found in the caller's own transcript and those it was forked from, and read a
result line by its own id, the way a session reads again a result it dropped
(@yaks/session `drop`); `expand` reads back what one of its summaries stands in
for (@yaks/session `summarize`).

Read accepts `entity`, `component`, `property`, `start`, `count`, and optional
`revision`. Search accepts the same address with a literal `query` and bounded
`limit`. These tools inspect any authorized text property, including `doc.body`,
not only tool results. They don't open files or grant access through a raw hash.
See [`@yaks/blob`](../blob/README.md#bounded-text-inspection-for-tools) for
range units and [`@yaks/context`](../context/README.md#large-tool-results) for
policy limits.

### Machine tools

./machine.ts declares the machine tools once: `shell`, `wait`, `stop`, `read`
and `write`, over a [Machine](../machine/README.md#terms) the host lends
(`@yaks/machine`, runtime neutral). The
[process provider](../process/README.md#workspace-execution) lends
directory-separated sandboxes or explicitly attached local machines; the
yaks.app Worker lends its sandbox container.

`shell` runs `bash -c`, starting each command in the session's home command
directory. To work in a subdirectory within a command, use `cd sub && …` in its
`command`; the next shell call starts in the home command directory again. If
the command outlives the call's timeout, it keeps running and the answer names
its process id; `wait` looks for its exit and answers recent output, and `stop`
sends SIGTERM and then SIGKILL if necessary. On a local machine, a command runs
with the host environment, including `PATH` and `HOME`, and is a process entity
written before the program starts; `wait` and `stop` read its persisted exit, so
they also work for processes that `watch()` adopted after a restart. A command
still running when its session is over is stopped. `read` and `write` take a
path from the session's directory unless it is rooted.

`machineTools` takes any machine. This one is a stand-in that keeps its files in
memory and has each command already ended:

```ts
import { machineTools } from '@yaks/harness/machine'
import type { Machine } from '@yaks/machine'
import { equal } from '@yaks/testing'

let files = new Map<string, string>()
let ran: (string | undefined)[] = []
let machine: Machine = {
  start: async (command, cwd) => {
    ran.push(command, cwd)
    return 'p1'
  },
  look: async () => ({ exit: { code: 0 } }),
  tail: async () => ['hello'],
  kill: async () => {},
  read: async (path) => files.get(path)!,
  write: async (path, body) => {
    files.set(path, body)
  },
  stat: async () => [],
}
let tools = machineTools(machine, { cwd: () => '/workspace' })
let run = async (name: string, args: Record<string, unknown>) =>
  await tools.find((t) => t.name == name)!.run(args)
await run('write', { path: 'note.txt', content: 'hi' })
equal([...files.keys()], ['/workspace/note.txt'])
equal(await run('read', { path: 'note.txt' }), 'hi')
equal((await run('shell', { command: 'echo hello' })).includes('hello'), true)
equal(ran, ['echo hello', '/workspace'])
```

### File import, attachment and viewing

The default tools include:

- `artifact_import({path})`: exports a file (up to 20 MiB) from the calling
  session's machine into artifact storage. Relative paths use its command
  directory; the provider supplies binary bytes within its export root. Later
  changes to the source file do not change the stored snapshot. Importing does
  not attach the file or expose its contents to the model.
- `artifact_attach({artifact})`: attaches an existing artifact to the current
  tool-call entry for the user. Images can use the configured terminal renderer;
  other formats retain a reference label. This does not enable model vision.
- `image_view({artifact})`: explicitly supplies a registered PNG, JPEG, or WebP
  to the model following the inspection result. This requires a vision-capable
  provider/model. There is no automatic retry with the image removed.

The tools use the same artifact backend as generated images. Image bytes are
verified against the registered hash and size. The graph stores the reference,
audience, and inspected revision, not base64. The OpenAI adapter adds an
`input_image` user message after the tool results. Only the outgoing provider
request contains a data URL. The original tool call/result pair remains intact.

A replay, including inherited fork history, includes explicitly viewed images
again; continuation requests include only inspection results in their new
window. User-only attachments never become model image inputs. Changing an
artifact reference after inspection fails the revision check instead of sending
new bytes under the previously approved revision. A request carries at most 20
MiB of inspected images, newest first; an older one that no longer fits is named
in words, and viewing it again shows it. These tools currently inspect
signatures rather than fully decoding images; animated GIF, SVG, remote URL
import, and video are unsupported. Unknown imported files receive
`application/octet-stream`.

The model imports a PNG from the session's machine, views it, and attaches it
for the user. The machine here is a stand-in that holds one file:

```ts
import { artifactTools, local } from '@yaks/harness/local'
import type { Model, Request } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMC' +
      'AO+aG7cAAAAASUVORK5CYII=',
  ),
  (c) => c.charCodeAt(0),
)
let requests: Request[] = []
let call = (name: string, args: Record<string, string>) => ({
  kind: 'call' as const,
  id: name,
  name,
  args: JSON.stringify(args),
})
let model: Model = (request) => {
  requests.push(request)
  let imported = JSON.stringify(request.items).match(
    /artifact\\":\\"([0-9a-f]+)/,
  )?.[1]
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: requests.length == 1
      ? [call('artifact_import', { path: 'dot.png' })]
      : requests.length == 2
      ? [call('image_view', { artifact: imported! })]
      : requests.length == 3
      ? [call('artifact_attach', { artifact: imported! })]
      : [{ kind: 'assistant', text: 'a dot' }],
  })
}
model.reads = { 'image/png': 1024 }
let h = memory()
let machines = {
  files: async function* (_session: string, paths: string[]) {
    yield { path: paths[0], bytes: png }
  },
}
let tools = artifactTools(h.g, { machines, artifacts: h.artifacts })
let a = await local({ h, model, tools })
try {
  let s = await a.start('look at dot.png')
  await a.idle(s)
  let seen = requests[2].items.find((item) => item.kind == 'image')!
  equal(seen.kind == 'image' && seen.bytes, png)
  let attached = (await a.transcript(s)).flatMap((e) =>
    e.attachment ? [(e.attachment as { audience: string }).audience] : []
  )
  equal(attached, ['model', 'user'])
} finally {
  await a.close()
}
```

### Generated images

`@yaks/openai`'s `openai` provider offers image generation on every Responses
request, for any model name and a custom endpoint too; its `codex` subscription
provider offers none. The server decides support; there is no model allowlist or
startup capability probe.

Set `HARNESS_IMAGES=0`, or give the `@yaks/openai` plugin `images: false`, to
disable it. `HARNESS_IMAGES=1` asks for the default. The plugin option takes
precedence over the environment.

An unsupported tool can cause the entire request to be rejected. The adapter
preserves the provider error instead of silently retrying without the tool.
Current provider errors do not reliably distinguish unsupported image tools from
other invalid requests, so there is no negative capability cache or speculative
fallback. Disable images explicitly if your endpoint rejects them.

Generated media are `@yaks/blob` artifacts: each is an entity named by its
bytes' SHA-256, and the bytes are kept in the graph's byte store
(`h.artifacts`), shared with the graph's `/blob` route. By default this is the
`images` directory beside the database (`~/.yak/images`), or memory for an
in-memory graph. The `@yaks/blob` plugin's `store` option chooses another
backend for both. Keep a file store with database backups.

OpenRouter audio and image models use the same store. Set their model entity's
`modalities` to the outputs they produce; the local provider passes that to
OpenRouter and registers the returned artifact in the graph.

The `images` option also configures the tool and the largest image kept:

```json
{
  "use": "@yaks/openai",
  "with": {
    "images": { "tool": { "output_format": "png" }, "maxBytes": 33554432 }
  }
}
```

Images are persisted before their graph references, with content-derived
artifact IDs and attachment entries associated with the original ask and
session. The transcript shows an artifact label rather than base64. Generated
images are replayed as textual artifact references unless explicitly inspected
with `image_view`. See
[inline generated images](#inline-generated-images-experimental) and
[`image_view`](#file-import-attachment-and-viewing). Generated media are never
deleted automatically; a file an MCP tool returned is, where
[@yaks/tools](../tools/README.md) is given `expire`. There is no image-editing
tool.

Here a stand-in answers in place of the Responses API, with one generated image.
The request offers both hosted tools, and the image is kept as an artifact and
attached to the transcript:

```ts
import { artifactStore } from '@yaks/blob/identify'
import { local } from '@yaks/harness/local'
import { memory } from '@yaks/harness/testing'
import { responses } from '@yaks/openai'
import { equal } from '@yaks/testing'

let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let offered: string[] = []
let frames = [{
  type: 'response.output_item.done',
  item: {
    type: 'image_generation_call',
    id: 'ig_1',
    status: 'completed',
    result: png,
  },
}, {
  type: 'response.completed',
  response: { id: 'r1', status: 'completed', model: 'gpt-4.1' },
}]
let h = memory()
let model = responses({
  credential: () => ({ token: 'example', base: 'https://api.openai.com/v1' }),
  web: true,
  images: { store: artifactStore(h.artifacts) },
  fetch: async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [] })
    let sent = JSON.parse(String(init?.body))
    offered = sent.tools.map((t: { type: string }) => t.type)
      .filter((type: string) => type != 'function')
    let data = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')
    return new Response(data, {
      headers: { 'content-type': 'text/event-stream' },
    })
  },
})
let a = await local({ h, model, name: 'gpt-4.1', tools: [] })
try {
  let s = await a.start('draw a garden')
  await a.idle(s)
  equal(offered.sort(), ['image_generation', 'web_search'])
  equal((await a.transcript(s)).filter((e) => e.attachment).length, 1)
  equal((await a.h.g.read('.artifact&*')).length, 1)
} finally {
  await a.close()
}
```

Against the real API, with `OPENAI_API_KEY` configured:

```sh
yak session new --model gpt-4.1 'Generate an image of a small garden'
```

This is a paid provider operation. Enabling images generates none: the model
decides whether to invoke the tool.

### Web search

`@yaks/openai` offers OpenAI's hosted web search by default, so a supported
model can search, open pages and find text within them. Disable it with
`HARNESS_WEB=0` or the plugin option `web: false`, which takes precedence. Final
response citations appear as source links. This is provider-hosted browsing, not
a filesystem or network fetch function; provider compatibility errors remain
visible.

## Instructions and personas

`instructions` is what every system prompt carries, `instruct` appends more to
one transcript, and each input reaches the model under its
[sender and time](#sender-and-time-of-an-input):

```ts
import { agent } from '@yaks/harness'
import type { Model, Request } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let last: Request | undefined
let model: Model = (request) => {
  last = request
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'ok' }],
  })
}
let { g, fx, vocab, me, close } = memory()
let a = agent({
  h: { g, fx, vocab, me },
  model,
  instructions: 'Be brief.',
  release: close,
})
try {
  let s = await a.start('hello')
  await a.idle(s)
  equal(last!.instructions?.includes('Be brief.'), true)
  let input = last!.items.find((item) => item.kind == 'user')!
  equal(
    input.kind == 'user' &&
      /^From an unknown sender:\n\[Sent .*\]\nhello$/.test(input.text),
    true,
  )
  await a.instruct(s, 'Answer in French.')
  await a.idle(s)
  equal(JSON.stringify(last!.items).includes('Answer in French.'), true)
} finally {
  await a.close()
}
```

A persona that contains a registered tool offers it:

```ts
import { link } from '@yaks/edge'
import { offeredTo } from '@yaks/harness/worn'
import { equal } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { memory } from '@yaks/harness/testing'

let h = memory()
let persona = crypto.randomUUID(), session = crypto.randomUUID()
await h.g.apply([
  { entity: { eid: persona }, persona: {}, doc: { title: 'Librarian' } },
  {
    entity: { eid: toolEid('search') },
    tool: { name: 'search', description: 'Search the graph.' },
  },
  link(persona, 'contains', toolEid('search')),
  { entity: { eid: session }, session: { persona } },
])
equal(await offeredTo(h.g, session), ['search'])
await h.close()
```

### Skills

A native session receives skill titles and descriptions before each model ask,
only when its exact tool offer includes `skill_read`. A session working in a
repository is offered that repository's skills; one with none is offered every
skill its store keeps. The checkout its home names says which repository that
is, whatever project its task is filed under; without a checkout, its work or
persona says. `@yaks/harness/skills` reads only the graph, so every host takes
the same `skillItems` and `skillRead`; `skillTools` adapts the loader for a tool
list. The single read-only loader accepts `{skill: '<title>'}` and returns the
exact instructions plus the supporting-file base path through the attributed
graph runner. It does not execute scripts or start a fork from metadata.

```ts
import { skillItems } from '@yaks/harness/skills'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let h = memory()
let session = crypto.randomUUID()
await h.g.apply([
  { entity: { eid: session }, session: {} },
  {
    entity: { eid: crypto.randomUUID() },
    skill: {},
    doc: { title: 'checking', body: 'Check observable behavior' },
    content: { body: 'Run it and read the result.' },
  },
])
let offered = (name: string) => skillItems(h.g, { session, tools: [{ name }] })
equal(JSON.stringify(await offered('skill_read')).includes('checking'), true)
equal(await offered('shell'), [])
await h.close()
```

Catalogue and instructions come from graph skills through @yaks/persona. Reading
skills never provisions a machine or scans a checkout. Graph edits appear on the
next request; repository files are synchronized separately by
[@yaks/persona](../persona/README.md#repository-skills)'s skill mirror
(`{skills: true}`). Supporting-file paths are repository-relative. User-only
skills are not model-discovered or loaded.

Explicit tool registries and transcript allowlists remain exact: they do not
gain a loader implicitly. Source-bound images remain beside their transcript
entries; dynamic catalogue items are separate and count toward compaction
budgets.

### Instruction files and prompt history

`prompt{scope,source,revision}` on an entry explicitly marks its `content.body`
as instructions for model requests. Ordinary file reads and tool results never
gain instruction status. `agent.instruct(session, text, source)` appends local
instructions; it is an explicit wake-producing operation, not a passive notice.
OpenAI receives ordered developer messages, including instructions added during
the conversation.

Root sessions record the persona they wear through `@yaks/persona`, along with
any prompt snapshots their caller supplies: the instruction files of the machine
their home names. The persona's text and the topic's tree are never among those
snapshots, since every ask is told both afresh (`wear`, below), and a file that
is exactly the worn persona's projection is left out with them (@yaks/persona
`unsaid`). A session another plugin writes as data, wearing a persona and
holding no instructions (browse's chat on a persona writes
`session{operator, persona}`, `native{}` and its first entry; on a topic,
`session{operator, persona, topic}`), opens with nothing admitted, on no machine
unless its home names a workspace, whose instruction files the runner then
admits before its first turn (./effects.ts). Starting one does not read the CLI
host's instruction files. Reading a machine file through a tool does not make it
instructions: the caller must explicitly admit it through the prompt channel.
Existing `opts.instructions` and `sending.instructions` remain the base
instruction channel; delegated `instructions` append local guidance rather than
replacing that base.

A host whose transcripts run for weeks lends `wear` instead of opening them with
a snapshot, as `local()` does (./local.ts `here`) and the yaks.app Operator
does: every ask's system prompt is the persona the transcript wears
(`session.persona`, or that of the session that started it, so a child wears its
parent's), said by @yaks/persona `voice`, and then whatever `opts.instructions`
adds. One that is the common persona of the session's project or checkout is
said with each common persona above it, as @yaks/persona `wearing` resolves it.
`wear.topic` says the tree of the topic the transcript is opened on
(`session.topic`, @yaks/topic `compile`) after the persona; `local()` sets it,
and the Operator compiles its own. `wear.tools` offers each ask exactly the
tools that persona contains (./worn.ts `offeredTo`); `local()` sets it, and the
Operator is lent its tools by its Worker. A transcript that wears nothing keeps
the instructions its first line chose (a builder's contract). All of it is read
again for an ask once the prefix the transcript's last ask cached has expired at
the provider, so an edit to the persona, or to the base it is worn on
(`persona.base`), reaches the transcript on its first turn after a pause, never
rewriting a prefix still in the cache (@yaks/session `cachedInstructions`).
`opts.opens` is what every system prompt the agent composes opens with, ahead of
the persona; `local()` opens each with the kinds index of its vocabulary
(@yaks/vocab `kindsIndex`), as an MCP connection's instructions carry it.
Instructions a transcript inherited are sent as they were.
`sending.instructions` records the text each ask was sent. `wear.bases` is where
those bases are kept when this graph does not keep them; the yaks.app Operator
wears each space's persona on the platform's, which the directory keeps.

Fresh children copy shared prompt snapshots from their parent, and are told the
persona and topic of the session that started them. Forks copy no files: their
exact inherited prefix is followed by a local fork-execution note, optional
child guidance, and the assignment. Fresh children intentionally inherit the
parent's file snapshots even when assigned a different home; loading instruction
files from the new directory requires an explicit action. A renamed/deleted
source doesn't alter history. There are no UI controls for choosing instruction
files or prompt supersession. Prompt entries have a query-matched transcript
renderer that shows one clipped line with sequence, scope, and source name.
Instruction text remains stored and is sent to the provider unchanged; compact
display does not remove it from context. Fork notes are guidance, not a
prohibition on useful delegation. Provider cache hits are not guaranteed.

The CLI and terminal frontend do not add a built-in agent description or style
instruction. Callers can supply explicit `instructions` and recorded prompt
snapshots through `@yaks/context`. Existing sessions retain their recorded
request history; no filesystem reload rewrites it.

### Prompt history limits

`prompt.revision` is the file content SHA-256, not an identity for a full model
request. Ordered snapshots, the fork boundary and recorded base instructions
preserve instruction history. There is no aggregate request-prefix identity,
cache-retention registry, automatic prompt refresh or supersession. Provider
cached-token counts do not guarantee that a particular prefix remains cached.

### Sender and time of an input

The runner sends each timed input as `From <sender>:`, then
`[Sent <UTC time>; previous reply ended <UTC time>]`, then its unchanged prose,
one to a line, so a session knows who it is talking to. The sender comes from
the input's `created{by, via}`: the session it came through when that is another
session (`S-12 wearing <persona title> (N-8)`), else its writer, by title and id
(`Ada (U-1)`). A transcript's own inputs come through itself, so they are named
by their writer. A writer the graph does not hold is `actor <eid>`, and an input
with no writer is from `an unknown sender`. An input given before the reply to
the one ahead of it says `before the message ahead of it was answered`. The
second time is the completion of the model reply to an earlier input, not its
streaming start: a sent time before that end means the person may not have read
the reply yet. The runner follows `output.source` → `ask.through`, so an input
sent during a reply has the same comparison whether its entry precedes or
follows the streamed output entry. Each input carries its own comparison,
including in a fork or a bounded/anchored request.

Times come from the input's `created.at` and the completed ask's `updated.at`;
no clock is guessed for imported history. The first input says `none` for its
previous reply, a reply without a known completion says `unknown`, and an input
without a sent time keeps its original prose. Passive notices are not stamped as
a person's messages. Stored content and UI transcript text stay unchanged.

### Running sessions in a `yak` host

A host that lists `@yaks/harness` takes its tools from `@yaks/harness/tools`
(`runs(host)`) and handles the `session_run` effect with
`@yaks/harness/effects`. Here the host is one over a graph in memory
(`memoryHost()` from `@yaks/harness/testing`), and a stand-in answers in place
of the provider's API:

```ts
import { identityEid } from '@yaks/graph'
import { seed } from '@yaks/harness'
import { HARNESS } from '@yaks/session/default'
import { effects } from '@yaks/harness/effects'
import { memoryHost } from '@yaks/harness/testing'
import { runs } from '@yaks/session/tools'
import { equal } from '@yaks/testing'

let host = memoryHost({ named: ['@yaks/openai'] })
let frames = [{
  type: 'response.output_item.done',
  item: {
    type: 'message',
    content: [{ type: 'output_text', text: 'pong' }],
  },
}, {
  type: 'response.completed',
  response: { id: 'r1', status: 'completed', model: 'example' },
}]
let api: typeof fetch = async (url) => {
  if (String(url).endsWith('/models')) {
    return Response.json({ data: [{ id: 'example' }] })
  }
  if (String(url).endsWith('.md')) return new Response('', { status: 404 })
  return new Response(
    frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
host.fx.handle(effects(host, {
  env: (name) => name == 'OPENAI_API_KEY' ? 'example-key' : undefined,
  http: { fetch: api },
}))
await host.graph.apply([
  ...seed({ provider: 'openai', model: 'example' }),
  {
    entity: { eid: HARNESS },
    using: {
      provider: identityEid('provider', ['openai']),
      model: identityEid('model', ['example']),
    },
  },
], { trusted: true })

let tools = runs(host)
let call = (args: Record<string, unknown>) => ({
  entity: { eid: crypto.randomUUID() },
  call: { args },
})
let work = host.fx.work(host.graph, host.stopping)
try {
  // `session new` writes the input and waits for the reply the effect writes.
  let [reply] = await tools.session_new!(
    call({ prompt: 'reply with the word pong' }),
    host.graph,
  )
  equal(reply.content, { body: 'pong' })
  equal((await host.graph.read('.session')).length, 1)
} finally {
  await host.close()
  await work
}
```

## Child sessions

The default tool table includes `fork`, `spawn`, `wait`, and `stop`:

- `fork({prompt, instructions?, model?, effort?})` continues the caller's
  transcript prefix **before the current tool turn**, then adds the prompt.
  Unanswered calls are not inherited. It returns a concurrent child session id.
  A fork is offered `spawn` for fresh children. While the prompt cache it
  inherited is warm its requests still declare `fork`, and a line at the end of
  the conversation says it is not the fork's to call; a call to it is refused
  (@yaks/session, "Tools").
- `spawn({prompt, instructions?, model?, effort?})` returns a fresh child
  session id. It inherits the serving configuration, not the transcript. `model`
  accepts a model name or an existing model entity id; the inherited provider
  stays while it serves that model, and otherwise the provider that serves it
  answers: where several do, the one on a subscription (`Model.subscription`).
  Where that settles on none, the call is refused and no child is made. A name
  no model has yet becomes a model the inherited provider serves under that
  name.
- `spawn({task, instructions?, model?, effort?})` instead accepts a task eid or
  `T-<number>`. The child's first input records its title and body when
  submitted; its claim commits with the child, so the task is wip as soon as it
  is created. Choose exactly one of `prompt` and `task`. Independent subtasks
  can run in parallel; tree ordering is through `requires`/`contains`, not
  priority.
- `wait({children: [id, ...], timeout?: milliseconds})` waits on direct children
  and returns their statuses and output. The default timeout is 60 seconds;
  timing out leaves the children running.
- `wait({tasks: [id, ...], timeout?: milliseconds})` returns each task's
  `{task, status, done}`. Shared @yaks/task `done()` requires a settled task
  (completed or cancelled) with no unfinished tasks directly referenced by
  `requires` or `contains` edges. Timeout returns the current state without
  cancelling work.
- `wait({process, timeout?})` still waits on a shell process. The tool table
  exposes one merged `wait`: choose exactly one of process, children, or tasks.
- `stop({session})` stops a session, by its `S-` number or eid, or every session
  at work on a task, by the task's id, and every child under it: the step in
  flight is withdrawn and no other starts until new input arrives. A command it
  left running is a process of its own, stopped with `stop({process})`. The
  receipt of a child its parent stopped starts no turn.

A host that sets `forkLatest: true` in `sessionTools` offers
`fork({title?, ask?})`. It inherits the prefix through the request that called
the tool and starts with a single harness instruction. yaks.app's Operator uses
this form when delegating the work the person just asked for.

A child carries `spawned{parent, call}`; a fork additionally has `fork{from}`.
`a.children(session)` reads that structure. When a child settles, the run that
ended it writes a completion receipt into the parent: a result if the
originating call is still open, otherwise an input carrying the parent's
`using`, which asks for another parent turn. Failed/stopped children also report
their terminal outcome. A stopped parent is not revived. When its claimed task
is done, a child with no active work delivers `task T-<number> <status>` plus
its final message, with the idempotent receipt id
`delivery:<child>:task:<task>:<status>`. A child settling before the task is
done still reports its outcome, using a receipt id derived from its final entry.
`resume()` reconciles missed receipts without repeating ones already received.
Fork/spawn calls themselves are idempotent by call id.

`taskEntry` starts a child on a new task, and `children` reads the tree:

```ts
import { agent } from '@yaks/harness'
import type { Model } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'ok' }],
  })
let { g, fx, vocab, me, close } = memory()
let reported: unknown[] = []
let a = agent({
  h: { g, fx, vocab, me, report: (error) => void reported.push(error) },
  model,
  release: close,
})
try {
  let parent = await a.start('plan the release')
  await a.idle(parent)
  let { task, child } = await a.taskEntry(parent, 'Write the changelog')
  await a.idle(child)
  await a.idle(parent)
  equal((await a.children(parent)).map((b) => b.entity.eid), [child])
  let [row] = await g.get([task], ['doc', 'claim'])
  equal((row.doc as { title: string }).title, 'Write the changelog')
  // The child never finished its task: see Unfinished claims, below.
  equal([row.claim, reported.length], [undefined, 1])
} finally {
  await a.close()
}
```

The model starts children itself with `spawn` and `fork`. Each child's report
comes back into the parent's transcript:

```ts
import { agent } from '@yaks/harness'
import { memory } from '@yaks/harness/testing'
import type { Model } from '@yaks/model'
import { sessionTools } from '@yaks/session'
import { equal, until } from '@yaks/testing'

let call = (name: string, args: Record<string, string>) => ({
  kind: 'call' as const,
  id: name,
  name,
  args: JSON.stringify(args),
})
let say = (text: string) => ({ kind: 'assistant' as const, text })
let model: Model = (request) => {
  let asked = request.items.findLast((item) => item.kind == 'user')
  let said = asked?.kind == 'user' ? asked.text : ''
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: said.endsWith('count the files')
      ? [say('three files')]
      : said.endsWith('check the changelog')
      ? [say('changelog is current')]
      : request.items.some((item) => item.kind == 'call')
      ? [say('noted')]
      : [
        call('spawn', { prompt: 'count the files' }),
        call('fork', { prompt: 'check the changelog' }),
      ],
  })
}
let { g, fx, vocab, me, close } = memory()
let a = agent({
  h: { g, fx, vocab, me },
  model,
  tools: sessionTools(g),
  release: close,
})
try {
  let parent = await a.start('survey the repository')
  let heard = async () => {
    let said = JSON.stringify(await a.transcript(parent))
    return said.includes('three files') &&
      said.includes('changelog is current')
  }
  await until(heard)
  await a.idle(parent)
  equal((await a.children(parent)).length, 2)
} finally {
  await a.close()
}
```

`local({maxChildren: 32, maxSessions: 64})` sets the defaults explicitly. Child
submissions return an ID and a persisted `dispatch.state=queued` record;
`session.status=queued` distinguishes waiting children from active or settled
ones. At most `maxChildren` children are `active` at once across all parents (32
by default); the bound is kept in the graph, so it holds across every process
running the graph's effects. FIFO submission order is durable; a nested wait
queues again for a place before returning. Root sessions do not consume child
places; `maxSessions` remains a limit checked when starting a root session. A
waiting delegated parent gives up its place (`dispatch.state:
waiting`), so
capacity one supports nested delegation. Child preparation records its machine
home; provisioning waits for its first machine call. Preparation failures and
queued cancellation terminate with a completion message. A worker coming up
sweeps up what a restart left owed; spawn replay preserves ID and fork boundary.
`await a.close()` stops admission, lets the step in flight finish, leaves the
pool and closes the harness database; it does not empty the persisted queue or
complete assigned tasks. Independent supervised processes are untouched. A
transcript is run under a lease named for it, renewed while it runs: one process
runs it at a time. A holder known to be over (its pid gone, or its `exit`
written, as a backend Worker ended where it stood writes its own) is passed at
once; one nobody can tell is over holds it up until the take runs out (`hold`).
The lease is not a security boundary against arbitrary graph writes. Provider
limits still constrain model throughput.

The local harness loads [automatic context management](../session/README.md). A
cold request leaves out tool responses and child reports the session has already
answered, and a long settled turn can prepare a checkpoint in the background.
The default table includes `drop`, `summarize`, and `expand`.

`tools` replaces the default table when supplied. `sessionTools(graph, limits)`
from `@yaks/session` is the standalone delegation table (its scheduling queries
use the registered `session.status` derived property).

### Unfinished claims

When a native session settles with an open claim, the harness asks it to finish,
hand off the work, or record what it is waiting for. A hand-off is the session
releasing its own claim (`claim: null`) after it says what is left on the task;
nothing is reported for it. If the session still holds the claim and does no
more work after a reminder, the harness keeps the latest reply on the task,
releases the claim, and reports the fallback to the tracker. Any call earns each
of a claim's first five reminders; every later one takes ten calls since the
last, so long work keeps its claim however often it pauses.

The reply given before a reminder stays the session's report: once the task is
closed, a reply of `(listening)` alone leaves it so, and any other reply
replaces it.

Blocked or snoozed work needs no reminder or tracker report. The harness
releases that claim unless the session is still due to resume, for example when
a wake is aimed at it. Dependencies, pending child or tool results, answered
comment sessions, and work owned by Heal are left to those paths.

### Tasks closed over unlanded work

When a session marks its assigned task done, the harness looks at the session's
own checkout ([`unlanded.ts`](./unlanded.ts)). If it holds uncommitted changes
or commits that are not on main, the task opens again, still claimed, and the
session is told once to land or discard them. If it closes the task again with
work still there, the task is left open and unclaimed with a comment naming the
checkout, and the tracker is told. A session another one started may have been
asked not to land: it is told once too, and closing the task again leaves the
work to its caller. A run that changed nothing has a clean checkout, so its task
stays done. A checkout shared with another session, and a task made from a
caller's own words, are not looked at.

## Session workspaces

A session carries `home{workspace, cwd}`, a default target for file-and-command
tools, not the session's location or permissions. `machine{address}` records an
actual computer; directories and sandboxes are separate workspace records.

A graph-only opening needs no workspace and does not borrow the server's current
directory or filesystem. The local `yak session new` command defaults to the
checkout where it was started, retaining a nested command directory separately
from the checkout root. With no workspace selected, the first file or command
call records an intention through the configured default sandbox binding; no
adapter means a refusal. `--workspace <workspace-id>` names a file-and-command
target; `--cwd` selects its command directory. `--work <task-or-project>` admits
that work's common graph persona and files the session under its project;
`--persona` chooses a persona explicitly. The session records the persona it
wears as `session.persona`: the one chosen, else its work's, else the one its
checkout carries, else the persona of the session that started it (a Claude Code
subagent's run of `yak session new` wears its parent's). One wearing none
records that session's actor as `session.actor`, so what it writes names an
actor (@yaks/session `actorOf`). A missing instruction projection without graph
context refuses opening. See [Session workspaces](#session-workspaces).

The local `yak session new` command selects the checkout containing its launch
directory by default. Its `workspace.root` is the checkout root and `home.cwd`
is the launch directory. An explicit `--workspace` wins over that default.
Remote graph-only openings do not select the server directory.

A selected workspace admits its instruction files at opening. With no checkout
or explicit workspace selected, the first file or command call of a session
holding a task gets a worktree of its own, cut as a spawned run's is from the
checkout @yaks/spawn's config names (`cwd`, under `worktrees`); a session
started on a comment works in one. Any other session's first such call requests
a sandbox intention using the host's configured default adapter. Provisioning is
the sandbox effect's work, not a local directory provider. Missing configuration
refuses rather than borrowing the host's disk. A pending sandbox has no files to
admit.

A child of a session working in a Git checkout works in a checkout of its own,
unless given `workspace` or a separate `sandbox: {provider?, from?, image?}`
request. One holding a task is cut as above; a fork or prompt child is cut from
its parent's last commit, so uncommitted files stay with the parent. Each is
told the path of its checkout. Where the parent works outside Git, the child
shares its workspace. User-created tasks delegated to a child request a separate
sandbox by default, which starts from the host's configured origin as it stands
then, on the branch `session-<id>`. An explicit `workspace` selects existing
files; `from` is provenance for initial sandbox creation, not a backup of later
edits.

Changing `home.workspace` neither moves files nor stops commands. Each process
keeps its original launch workspace for recovery. Stopping a session or
finishing a task does not dispose its workspace. Sandbox disposal is explicit.

See [workspace tools](../machine/README.md#workspace-tools-and-session-defaults)
and [sandbox lifecycle](../sandbox/README.md).

A file tool reads from the session's home unless a call names another workspace.
`attachedWorkspace` from `@yaks/harness/testing` lends one directory:

```ts
import { memory as files } from '@yaks/file/memory'
import { agent } from '@yaks/harness'
import { harnessTools } from '@yaks/harness/local'
import type { Model } from '@yaks/model'
import { equal } from '@yaks/testing'
import { attachedWorkspace, memory } from '@yaks/harness/testing'

let asked = 0
let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: asked++ == 0
      ? [{ kind: 'call', id: 'c1', name: 'read', args: '{"path":"notes.md"}' }]
      : [{ kind: 'assistant', text: 'read' }],
  })
let root = files({ 'notes.md': 'water the plants' })
let h = memory()
let { g, fx, vocab, me, close } = h
let { workspace, workspaces } = await attachedWorkspace(h, root)
let home = { workspace, cwd: root }
let a = agent({
  h: { g, fx, vocab, me },
  model,
  tools: harnessTools(g, { workspaces }),
  opening: () => Promise.resolve({ home }),
  release: close,
})
try {
  let s = await a.start('read the notes')
  await a.idle(s)
  let [session] = await g.get([s], ['home'])
  equal(session.home, home)
  let result = (await a.transcript(s)).find((e) => e.result)!
  equal((result.content as { body: string }).body, 'water the plants')
} finally {
  await a.close()
}
```

## Models and providers

The harness names no provider. A provider is a plugin that exports `./provider`
(@yaks/model `ProviderFacet`): `@yaks/openai`, `@yaks/openrouter`,
`@yaks/anthropic` and `@yaks/claude` each do, and a session may ask exactly the
ones its config lists (./providers.ts). Listed, `@yaks/claude` serves
`--provider claude --model haiku|sonnet|opus`: a signed-in `claude -p` supplies
one model turn while this harness alone executes tools and records
calls/results. See `packages/claude/README.md` for the CLI/graph boundary. A
[native session](#terms) is run here; an outside CLI session is
[@yaks/spawn](../spawn/README.md)'s. A fixer request the runner takes is marked
`native{}` before its first turn. Unless that fixer is
[exposed](#exposed-sessions), the host cuts it a worktree from the configured
spawn `cwd` under `worktrees`, attaches it through its workspace binding, and
admits its instruction files and repository persona. A fixer already running as
an outside CLI keeps that runner when heal's config changes.

### Tiers and the default model

A request that names no model can name a
[tier](../model/README.md#routing-a-default): `small`, `mid`, `strong` or
`frontier`.

A native session can request a tier with `--tier small|mid|strong|frontier`. Use
`--kind design` for design, planning, strategy, UI, or prose for a person.
Design defaults to frontier, and code defaults to strong. With neither a tier
nor a kind, the request uses the project's configuration or the
`using{grade, work}` on `package{name: "@yaks/harness"}`.

A native session written straight to the graph, as a workflow step writes one,
is routed the same way: where the `using` on its entry names no provider, model
or tier (`using{effort: "low"}`, or an empty `using{}`), the runner asks what
the project in the session's `filed{project}` configures, else the harness's
default, and the ask records what was chosen and why.

A project's routes are weighed by their plans' usage readings. Where none has a
reading and none is pinned, the harness's default answers, and `using.why` says
so: "the project routes astra, but no plan there has a usage reading, so the
harness default answers".

The runner picks a model in that tier from the Claude and Codex subscriptions
using their recent plan readings. Automatic requests require verified room under
weekly pace. Claude also requires verified disabled overage. Codex uses its
included allowance before drawing on credits; the router checks each active
window reported by Codex and stops at the limit. The request records its tier
and each ask records the selected model and account. If no subscription
qualifies, a turn the runner takes waits, unasked, and looks again each minute
until one does, the most urgent first
([the queue](../session/README.md#the-queue-for-capacity)); a turn taken outside
the runner reports `subscription_capacity`. Design uses Claude, with Opus
available when the Fable allowance is spent and the account still qualifies.

An explicit `--model` can be paired with `--provider`. A model named alone is
asked wherever it is served. Graph profiles that configure a named model or
`routes` offerings can still use those settings, and those sessions retain their
configured failover. Grok Build and Google Antigravity can be configured as
named providers on a local effects host. See
[@yaks/model-cli](../model-cli/README.md).

A session whose model is chosen by tier is never summarized by the runner: what
leaves its context is what it marks with its own `drop` and `summarize`, and its
meter says so near its model's long-context line. The `agent()` option
`compact: false` does the same for every session.

`yak model pin <model>` pins the default to one of the models it routes,
whatever the plans read, and `yak model pin --clear` resumes routing; alone,
`yak model pin` says what the default is now and which models it routes
(`model_pin` through MCP). A pin is the mark `routes{pinned}` on that model's
`routes` edge, which the router reads with the rest, and a pinned session's
first input says so (`using.why`: "<model> is pinned"). Only a routed model can
be pinned. Offerings that weigh alike keep the order of their edges (`edge.ord`,
then the earliest routed). A pin moves everything that asks the default,
@yaks/heal's fixers among them. A session that names its model, or has already
started, keeps its own.

```ts
import { link } from '@yaks/edge'
import { identityEid } from '@yaks/graph'
import { seed } from '@yaks/harness'
import { defaultUsing, HARNESS, pin } from '@yaks/session/default'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let h = memory()
let provider = identityEid('provider', ['claude'])
let model = identityEid('model', ['opus'])
let offering = link(provider, 'serves', model).entity.eid
await h.g.apply([
  ...seed({ provider: 'claude', model: 'opus' }),
  link(HARNESS, 'routes', offering),
], { trusted: true })
await pin(h.g, 'opus')
equal(await defaultUsing(h.g), { provider, model, why: 'opus is pinned' })
await h.close()
```

### Scheduled subscription routing

A scheduled workflow asks for a tier on its native input with
`using{grade, work, effort}`. The harness chooses the newest model in that tier
from the subscription with the most room under its weekly pace. `provider{work}`
limits which plans take each kind of work. Frontier design uses Fable and can
use strong Claude when its Fable cap is exhausted.

The harness checks every ask against recent readings for the selected account
and does not route work to spent windows. A turn with no eligible subscription
waits for one before model submission, as the same step, so a helper or lander
started while every plan is spent starts once one has room; outside the runner
it ends with `refusal{code: "subscription_capacity"}`. A provider quota refusal
ends the turn. These turns use neither the interactive default nor a separate
compaction model.

A session started on a person's comment (@yaks/session
[A comment starts a session](../session/README.md#a-comment-starts-a-session))
asks what the task's project says its work runs on (`usingFor`): the offering
the project routes, else the `using{provider, model}` on the project, and the
default where the project says neither. A project whose `using` names the
`claude` provider has such a session answered by the signed-in `claude -p`
(@yaks/claude), on its owner's subscription.

### Provider sign-in

Each provider signs in its own way (OpenAI: the secret `OPENAI_API_KEY` in the
vault, else that environment variable, else the OpenAI connection), over the
sign-ins this machine lends it. `yak auth` belongs to
[@yaks/connections](../connections). It lists integrations; pass a name or title
to sign in. It prints an authorization link and reads the complete return URL
with terminal echo disabled. The return URL is never a command argument or
transcript entry. `yak model list --provider <name>` lists the names a
configured provider offers, the default model's provider when none is named.

### Anthropic

`anthropic` is Claude through the Messages API
([@yaks/anthropic](../anthropic)), on a key the person pastes with
`yak auth anthropic`; the key is a connection like OpenRouter's, in the vault.
Name a model as data, provider and model entities with a `serves` edge as below
(`claude-sonnet-5-6`, `claude-opus-5-6`), or
`spawn({prompt, model: 'claude-opus-5-6'})` from a session already on Anthropic.
Without a connection a request is refused with "Anthropic is not connected".

### OpenRouter

OpenAI remains the default. OpenRouter is a separate provider, selected through
ordinary graph model configuration, with its own credentials. Add configuration
(the `$` names create entities in this write):

```json
[
  { "entity": { "eid": "$router" }, "provider": { "name": "openrouter" } },
  { "entity": { "eid": "$model" }, "model": { "name": "claude-sonnet-4" } },
  {
    "entity": { "eid": "$offer" },
    "edge": { "from": "$router", "to": "$model" },
    "serves": { "name": "anthropic/claude-sonnet-4" }
  }
]
```

A provider and a model are each their name: the ids are derived from it, so
writing this twice writes it once. The `serves` edge is the provider's offering
of the model, and its `name` is what OpenRouter calls the model — what every
request it serves asks for.

Choose a model identifier available to your OpenRouter account. Then press
**Esc, A**, select **OpenRouter**, open the authorization URL, and paste the
full return URL into the private authorization input. No callback listener runs:
a browser connection-error page is expected; copy its address bar. The API key
is kept as a connection the provider owns ([@yaks/connections](../connections)):
its secret is in the vault, never in the graph, transcript, or draft. This is a
separate account from MCP servers and OpenAI; existing credentials are never
borrowed. No model request is sent merely by configuring or authorizing the
provider.

To select that model for a session, append an entry containing `using` with the
returned provider/model EIDs. This selects the next request intentionally:

```json
{
  "entity": { "eid": "$message" },
  "entry": { "session": "<session UUID>" },
  "using": { "provider": "<provider UUID>", "model": "<model UUID>" },
  "content": { "body": "Continue using the selected OpenRouter model." }
}
```

An existing model entity ID (EID) can also be passed to `fork` or `spawn`. The
parent's provider stays while it serves that model; otherwise the one provider
this harness can reach that serves it answers, and a model two reachable
providers serve needs the provider named in `using`. The command
`yak session new 'message' --provider openrouter --model vendor/model` creates a
new session under that provider; authorize beforehand in the TUI or with
`yak auth openrouter`. Embedding applications can use
`local({provider: 'openrouter', name: 'vendor/model'})`; configuration is
recorded in the graph. Tests can inject `providers: {openrouter: fakeModel}`.

OpenRouter Responses is stateless: full applicable context is sent on every
request, including forks. Provider/model switches don't reuse another model's
stored response ID for continuation. Native OpenAI image generation and web
search are omitted; regular function tools and explicit image inputs remain
model-dependent.

The model selector below lists configured models; it does not fetch the
OpenRouter catalog or expose OpenRouter provider-routing options. The graph's
`provider` and `model` entities are the configuration source. Credential files
are private plaintext, not encrypted.

### Streaming

Responses stream by default. Set `HARNESS_STREAM=0` or pass `streaming: false`
to disable streaming. See [STREAMING.md](STREAMING.md) for lifecycle and
limitations.

### Model metadata discovery and transient failures

A native turn does not refresh the model catalog merely because its model has no
price. OpenAI's catalog has no pricing, so that condition would otherwise list
`/models` before every request. Unconfirmed models may need discovery; the
runner shares that in-flight request across resumed sessions and retains
metadata (including an empty result) for five minutes. Providers with a
per-model metadata API can use that instead of a full catalog listing.

The OpenAI listing retries transient HTTP errors and dropped connections at the
provider fetch boundary, honoring `Retry-After` before another attempt. If
metadata discovery still fails transiently, the ask continues without that
optional enrichment and discovery cools down for at least a minute. The harness
reports the exhausted failure through its reporter with phase `model-metadata`
(the native host wires this to the tracker). Successful recovery within the
provider's retry budget is not a terminal session failure.

### Provider HTTP connections

The native host lends its HTTP providers a shared connection pool. A transport
failure, before the response's headers or in its body, retires that pool, so the
next send gets a fresh connection. Requests already streaming from the retired
pool can finish; the pool closes when their bodies finish or are cancelled. The
pool sends each request once: whether one is sent again is declared by the
provider's operation ([@yaks/outside](../outside/README.md)). This is transport
resilience, not a remedy for an overloaded event loop.

<a id="sessions-outside-words-start"></a>

## Exposed sessions

Anyone can write the words a fixer starts from (a tracker bug's title, stack and
breadcrumbs) and the letters a project's
[helper](../session/README.md#an-operators-helper) takes. Such a session is
**exposed** ([`isolated.ts`](./isolated.ts) `exposed`): it carries `fixer{bug}`
or `helping{project}`, or descends from one through `spawned{parent}`. Each of
its steps, background calls and results is answered with its own registry, in
place of the host's tools, persona tool lists and MCP servers:

- the machine tools over a sandbox of its own, holding a committed snapshot of
  the configured source, without network, with no host home or keys;
- `submit_patch`, which hands the sandbox's changes to a **lander**: a native
  session of the host's own (`lands{from}`), wearing the same persona and taking
  the task's claim, whose first input is the patch, to be read as untrusted
  code, applied, landed and seen live
  ([a fixer's patch](#a-fixers-patch-lands-without-a-model) can land without a
  model). A fixer’s lander uses the small tier. A fixer handoff identifies the
  task and tracker bug by id; it does not copy old task titles or fixer inputs.
  A session holding no task (a helper) names the one its work is for, such as
  the task a letter it took filed, and with a task named it may hand over no
  patch, leaving the lander only what needs yak.sh, such as an answer to send.
  The lander's first input names the tools it is offered (`sending.tools`),
  whatever its persona's own list holds: the isolation's `landing`, by default a
  checkout's machine tools, the graph and task tools, `land`, `admin_support`,
  `mail_reply` and the bug tools;
- the host tools the isolation names, by default reads (`graph_show`,
  `graph_query`, `graph_schema`, `search`, `bug_show`) and `session_handup`. An
  `isolation.mailTools` entry names a mailbox (`to`), a verified sender
  (`from`), and the additional `tools` offered to the helper assigned that mail.
  Each tool checks which records the assignment authorizes it to use.

A sandbox lasts one run (each input carrying `using`, as heal's and a helper's
do). The harness saves the workspace diff in the graph after write and command
tools return. A diff over 1 MiB is not saved, and a save that fails never costs
a command its answer: the answer comes with a note saying why the changes were
not saved, naming the largest changed files. A save ended from outside, as by a
memory killer, is run again, up to three times in all. A later run starts from a
fresh snapshot and can submit the saved patch if the checkout is empty.
Submission queues the handoff for the current claim holder when another session
holds the task, or for a session started for the task and still at work when
nobody holds it. When the fixer holds it, the new lander takes the claim in the
same write as the handoff. Landers record their reason when rejecting a patch
and release the claim if they are done working on the task. A handover ends the
fixer's turn (`ends_turn`, [@yaks/session](../session/README.md)) unless it
still holds another task; new input, such as heal's next report, wakes it. A
lander that settles holding no open task and owing no call is ended at once, so
notes on tasks it was told of do not wake it; what is said to it by name reopens
it. A lander whose transcript fails, its first turn refused for budget included,
hands up the task it holds to the operator of the project its persona is homed
in, with its last words, once
(`T-5: lander failed; the task has no owner. Its last words: …`): the work a
helper or a fixer handed it never waits on nobody. Its hand-ups are hand-ups as
a helper's are (@yaks/session's routing).

### A fixer's patch lands without a model

With `isolation.check` set, a patch for a tracker bug starts no model turn.
`submit_patch` writes the exact diff on a `patch` row with the explanation its
bug's resolution needs (`patch_fix`), and the `patch_land` effect
([`patch_land.ts`](./patch_land.ts)) does the rest through the lander session,
which holds the task's claim:

1. Apply the diff to the lander's checkout of main, merging it three ways where
   main has moved. One that conflicts stops here.
2. Run `check`, given the changed paths, in a fresh sandbox holding that commit
   and what applying left staged. The diff's code never runs on the host before
   it lands.
3. Commit, `land` with a required push, and queue a `restart`, which replaces
   only the units whose code changed. Where main changed the same files
   meanwhile, `land` rebases and asks for the tests again: they run in a sandbox
   and it lands, up to three times.
4. Wait until the fix is live: for a yaks.app bug, `admin_deploys` says the
   served version carries the commit; for a yak.sh bug, `restarted` says a whole
   restart begun after the landing has finished.
5. Answer each support thread waiting on the task (`waitingThreads` in
   @yaks/mail/work) with the fixer's `reply`, naming the commit and completing
   the thread. Threads are read at this step, so a letter that arrived after the
   patch was handed over counts; one with no `reply` for it stops here.
6. Resolve the bug with the fixer's explanation, and end the lander.

The first step that stops is recorded as `patch_stopped{step, said}` and starts
the lander's model on the small tier with the patch and the reason. A fix not
seen live within 45 minutes stops too, its bug still open.

Two endings without a fix start no model either:

- `missing` names the evidence a bug's cause still needs. The fixer's summary
  becomes a comment on the task, the task is `blocked{on}` that evidence, and
  the claim is released. Changes handed over with it, such as code that records
  the evidence, land as above through step 3, and the bug stays open.
- `fixed` names a commit on main that already fixed the bug. It is written as a
  `patch` with no diff (`patch_fix{fixed}`), and once that commit is checked to
  be on main, steps 4 to 6 follow a restart.

A fixer whose work needs more than landing says so in `left`. The patch is still
landed and seen live without a model, and then the lander's model starts, told
only what is left and the commit (`patch_stopped{step: left}`). It resolves the
bug. Every lander's model is also told how to try a yaks.app change live from
its shell, with `app_preview` and `sandbox shell` run as `yak` commands on the
checks test account (`TRYING` in [`patch.ts`](./patch.ts)).

A model handed a patch gets the diff in its message to read, and the path of a
temporary file on the host holding exactly that diff to `git apply`, so it never
copies the diff out by hand.

The sandbox is disposed when the transcript ends or hands off its patch. Its
instructions are the runner's with a note on where it works. An exposed fixer
gets no host checkout. The plugin's `isolation` option says what the sandbox is:

```json
{
  "use": "@yaks/harness",
  "with": {
    "isolation": {
      "dir": "/home/me/.yak/isolated",
      "limits": { "cpuQuota": 200, "memoryMax": 4294967296, "tasksMax": 512 },
      "binds": [
        "/home/linuxbrew",
        "/home/me/.cache/deno",
        "/home/me/.cache/yak/sqlite"
      ],
      "env": {
        "PATH": "/usr/bin:/bin:/home/linuxbrew/.linuxbrew/bin",
        "DENO_DIR": "/home/me/.cache/deno",
        "YAK_SQLITE_BUILDS": "/home/me/.cache/yak/sqlite"
      },
      "source": "/home/me/code/app",
      "setup": {
        "install": "deno task deps:install --cached-only --quiet",
        "warm": "deno task deps:install --quiet"
      },
      "check": "./bin/test-patch",
      "tools": ["graph_show", "graph_query", "search", "session_handup"]
    }
  }
}
```

`dir`, `limits`, `binds` and `env` are the bubblewrap provider's
([@yaks/sandbox](../sandbox/README.md#bubblewrap-sandboxes)); `binds` are
read-only. A sandbox is ready in a few seconds and holds little more than the
checked-out source ([`isolated.ts`](./isolated.ts) `snapshot`). Its layers are
made on the host under `dir`'s `.layers`, and every sandbox shares them
read-only:

- the commit's objects, fetched at depth one, once for each commit; the
  workspace is a repository of that commit borrowing them;
- what `setup` made of the commit, run with `env` once for each set of manifests
  (`deno.json`, `package.json`, `deno.lock`), each `node_modules` it made bound
  at its place in the workspace. On the host's disk an install hardlinks its
  cache.

`check` is the command that tests a fixer's patch, run in the checkout with the
changed paths as arguments; without it a lander's model lands every patch. This
repository's `bin/test-patch` checks the types of the changed modules and runs
the test files changed or beside them. `YAK_SQLITE_BUILDS` names the host's
pinned SQLite builds, which a sandbox without network cannot fetch.

`setup` takes a shell command or an object with `install` and `warm` commands.
If `install` fails, the host runs `warm` against the same committed manifests
and cache, then retries `install`. `warm` is the same install allowed to
download: one that resolves differently, such as with `--node-modules-dir=none`,
can succeed and still leave out package metadata the offline `install` asks for.
This repository's `deps:install` task uses `deno install --frozen=false` so
these explicit installs can update the snapshot's private lockfile. Run
`deno task test:sandbox-install` to check the committed lockfile and the install
in a fresh worktree.

When `setup` still fails, the failure is reported and the sandbox is made
without its layer: commands and files work, and the session is told once what is
missing. The next sandbox tries `setup` again.

The commit is the host's own code, and nothing a sandbox writes reaches the
host. As each sandbox is made, the host removes a commit's layers an hour after
their last use when no unreleased sandbox needs them, and any layer no sandbox
was made from for a day. Without `dir`, `limits` and `source`, an exposed
session has the named host tools alone. A sandbox that cannot be built is
reported, and exposed sessions keep those tools; no other session is affected.

`isolate` ([`isolated.ts`](./isolated.ts)) is what gives a session its registry.
Here a helper is left with the reads among the host's tools, and with a sandbox
provider it has the machine tools and `submit_patch` too:

```ts
import type { SandboxProvider } from '@yaks/sandbox'
import type { Runner } from '@yaks/session'
import { equal } from '@yaks/testing'
import { exposed, isolate } from '@yaks/harness/isolated'
import { memory } from '@yaks/harness/testing'

let h = memory()
let project = crypto.randomUUID()
let helper = crypto.randomUUID(), mine = crypto.randomUUID()
await h.g.apply([
  { entity: { eid: project }, project: {} },
  { entity: { eid: helper }, session: {}, helping: { project } },
  { entity: { eid: mine }, session: {} },
], { trusted: true })
equal([await exposed(h.g, helper), await exposed(h.g, mine)], [true, false])

let tool = (name: string) => ({
  name,
  description: name,
  parameters: { type: 'object' },
  run: () => name,
})
let runner: Runner = {
  holder: h.me,
  model: () => Promise.reject(new Error('not asked here')),
  tools: ['shell', 'graph_apply', 'graph_query'].map(tool),
  named: () => ['mail_send', 'session_handup'].map(tool),
}
let names = async (sandbox?: SandboxProvider) =>
  (await isolate(h.g, { sandbox })(helper, runner)).tools.map((t) => t.name)
equal(await names(), ['graph_query', 'session_handup'])
// The provider is reached only when a tool runs.
equal(await names({} as SandboxProvider), [
  'shell',
  'wait',
  'stop',
  'read',
  'write',
  'submit_patch',
  'graph_query',
  'session_handup',
])
await h.close()
```

## Graph storage

- **Persistent state.** A transcript is `entry` entities, what it ran is
  `process` entities, the work is `task` entities — @yaks/session, @yaks/process
  and @yaks/task, over the storage the config names. Storage initialization and
  migrations use SQL; normal agent operations use the graph API. Session state
  is persisted; running sessions can be queried with `.session.status=running`.
- **Two statuses are computed, never stored.** `@yaks/harness/vocab` registers
  the computed session status through `@yaks/session/vocab`. A task's status is
  the one @yaks/task declares, with `wip` added by @yaks/session:
  completed/cancelled win, then a claim means wip, otherwise open. `blocked`
  stays a component of its own, never a status. Queries filter in the database,
  and the sidebar reads that same status.
- **Work need not be filed.** `doc` + bare `task{}` is a task without project
  metadata; optional `filed{project, priority, domain, assignee}` adds project
  and assignment metadata. `a.tasks()` reads a page of open/wip work, newest
  first, without requiring filing or a project. The session sidebar does not
  query that graph-wide list.
- **Tools use the session's graph.** `harnessTools()` combines machine,
  delegation, artifact, text-inspection, and generic graph tools (`graph_apply`,
  `graph_query`, `graph_show`, `graph_schema`). Their JSON Schemas are sent to
  the model as declared.
- **Restart recovery.** @yaks/session's service releases execution leases whose
  holders are absent from the graph; a worker joining the effects pool sweeps up
  the runs a restart left owed, and `resume()` delivers what ended children left
  undelivered and answers the transcripts still live.

## Terminal app

Settled children are hidden by default regardless of their assigned tasks. The
sidebar shows the selected session and its direct children; `b` opens a paged
session browser. **Ctrl+S** toggles **Show settled**; NORMAL mode also provides
`s`. Root sessions on the visible page, the selected child, and its visible
ancestors stay reachable. Explicit archival remains separate. This filter
changes display/navigation only; completion messages and child transcripts
remain available. Failed and stopped children remain visible.

`yak session tui` runs the app in a terminal. This draws the same `App`
([`app.ts`](./app.ts)) on the fake terminal of `@yaks/harness/testing`, types a
message and reads the reply off the screen:

```ts
import { local } from '@yaks/harness/local'
import type { Model } from '@yaks/model'
import { until } from '@yaks/testing'
import { createElement } from 'react'
import { App, changes } from '@yaks/harness/tui'
import { memory, mount } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'pong' }],
  })
let a = await local({ h: memory(), model, tools: [] })
let subscribe = changes(a)
let ui = await mount(
  () => createElement(App, { agent: a, subscribe }),
  120,
  40,
)
try {
  await ui.send('ping\r')
  await until(() => ui.text().includes('pong'))
} finally {
  ui.free()
  await a.close()
}
```

### Keyboard modes

**Ctrl+U cuts the entire draft in INSERT or VISUAL mode:** it saves the exact
source (including newlines) in the frontend's private `visual.yank`, requests an
OSC52 clipboard write, then clears the draft and resets its cursor. It does not
send a message. Empty drafts leave the clipboard alone. If the clipboard writer
throws, the draft is retained. If no writer is available, the draft is cut to
the local clipboard copy only. The status line reports the outcome; terminal
clipboard permissions can prevent OSC52 delivery, which cannot be acknowledged.
The local clipboard copy remains recoverable until replaced or its saved
recovery copy is removed. `Alt+p` inserts it into the draft. The standalone
textarea's Ctrl+U editing behavior is unchanged.

The composer starts in **INSERT** mode. Escape enters **NORMAL**, and `i`
returns to editing without changing the draft or cursor. NORMAL commands never
submit or type into the composer. `?` opens help; `?` or Escape dismisses it.
There is no permanent shortcut panel.

| NORMAL key                   | Action                                                  |
| ---------------------------- | ------------------------------------------------------- |
| `j` / `k`                    | Move transcript cursor down / up                        |
| `h` / `l`                    | Move transcript cursor left / right                     |
| `gg` / `G`                   | Transcript start / end; `G` resumes bottom-follow       |
| Tab                          | Switch transcript / sidebar focus                       |
| `Ctrl+w h` / `Ctrl+w l`      | Focus transcript / sidebar                              |
| `j` / `k` with sidebar focus | Select visible rows                                     |
| `n` / `p`                    | Next / previous root                                    |
| `b` / `>` / `<`              | Browse sessions / next page / previous page             |
| `o`                          | New session                                             |
| `t`                          | Toggle message / task composer                          |
| `a` / `z` / `s`              | Archive selected session / show archived / show settled |
| `v`                          | VISUAL selection of rendered transcript text            |
| Ctrl+U / Ctrl+D              | Move selection half a page up / down                    |
| Ctrl+B / Ctrl+F              | Move transcript selection a page up / down              |
| `i`                          | Return to INSERT                                        |

In VISUAL, `hjkl` extend selection, `y` copies and returns to NORMAL, and Escape
cancels to NORMAL. Tab cycles selectable surfaces. In INSERT, Alt+v starts draft
selection. Draft selection uses source text; transcript selection uses rendered
text and can span retained entries. Enter opens the selected entry's source.
This is not a full Vim editor. Normal `gg` is a two-key sequence, canceled by
any intervening command or leaving the mode, with no timing requirement.
Bracketed paste in NORMAL is ignored rather than interpreted as commands.

Existing modified navigation shortcuts remain available for compatibility.
Ctrl+C always quits; Ctrl+End follows the transcript end. Plain `?`, `hjkl`, and
`y` still type normally in INSERT. Mode/focus/help state belongs to the
frontend's private graph, while the TUI key-routing and text-surface APIs are
graph-independent.

### Task mode

In INSERT mode, Tab toggles the visible composer mode between **message** (the
default) and **task**, without changing the draft. Task mode requires a selected
session; Enter calls `a.taskEntry(session, text)` to create a `doc` and a bare
`task{}` (no filing metadata), contain it under the session's claimed tasks, and
spawn a child that claims it. With no claimed tasks, containment is under the
session itself. The first line (up to 120 characters) is the title; the entire
text is the body. The queued execution request, task, edges, child and claim are
one atomic write through `taskEntry(graph, session, text, limits?)` from
`@yaks/session`. A rejected submission creates nothing and appears by the
composer. The parent stays selected and available for messages; the child and
its completion arrives in the parent transcript without a keypress.

Typing only touches the editor. Post-commit graph effects refresh the content,
including model replies arriving while stdin is idle; there is no polling loop
for transcript refresh. The sidebar is `Opts.panels` in `app.ts`: each
contribution in `panels.ts` is `{title, read, Render}`, with `read` returning
bundles from graph-backed interfaces.

Task-mode submission writes a passive `notice` entry into the parent transcript
in the same batch as the task and child. It records the original request and
user-created origin. A notice neither wakes the parent nor changes its derived
status; the next model request includes it. Completion still wakes the parent,
with the original context, factual child/task status, and child result. Receipt
identity remains durable and idempotent across resume/reconciliation. Ordinary
model delegation keeps its existing receipt behavior.

Task completion receipts use `completed.by`, the author of the completion. Graph
tools sign writes with their calling session; `@yaks/kernel` fills a missing
`by` from that actor on the first completion mark. A named completion author is
preserved, including when recording a completion after the fact. If the
receiving parent authored the completion, its previously delivered child result
is not echoed back or used to wake it again. New child responses still arrive.
Child, other session, and anonymous/external completions retain their normal
receipts. The author survives restart; marks without `by` are treated as
external. Removing and recreating a completion mark records the new author;
editing an existing mark preserves its original author.

### Session tree

The selected session is shown with its assignment title and compact ID. `b`
opens a 20-row browser; `>` and `<` move between pages. `Ctrl+j/k` traverse
visible sidebar rows, including New session and the browser controls. `Ctrl+h/l`
focus the transcript/sidebar. Panels expose selectable contributions alongside
their renderers, so navigation follows the same panel order as rendering.
`Ctrl+N/P` (also Alt+Down/Up) switch roots on the visible page, skipping
descendants. The selected row has a subtle background; tree connectors show
relationships without selection or expansion arrows. `Ctrl+S` reveals settled
children.

Ctrl+h and Ctrl+j require extended keyboard reporting to distinguish them from
Backspace and Enter. Legacy Backspace/Enter continue editing/submitting; they
are never reinterpreted as navigation. Ctrl+k is reserved for navigation in the
harness (the standalone textarea retains its kill-to-end binding). Plain hjkl
still types; VISUAL mode retains priority.

Context usage is last at the bottom; the session browser receives remaining
height and scrolls.

`Alt+a` archives/unarchives only the selected session, never its root. `Alt+z`
shows archived roots so they can be selected and restored. Archiving writes a
persistent `archived` component: it neither stops execution nor removes history.
Archiving a session hides its subtree; descendants receive no additional archive
marks. Selection and visibility preferences live only in the frontend graph. The
tree supports both keyboard navigation and mouse row selection.

Session titles are read from original local input, excluding inherited fork
history and instruction/notice entries. This adds transcript reads when graph
data is refreshed, rather than on each keystroke. The asynchronous frontend data
adapter and its performance limits are documented in
[Frontend implementation](FRONTEND.md).

Mouse clicks select session rows, **New session**, and browser controls.
Clicking a row focuses the sidebar without changing the current mode or
submitting the draft. In INSERT mode, typing continues in the composer. The
whole painted row, including its trailing background, is clickable. Mouse
reporting must reach the application through the terminal/multiplexer.

### Sidebar status indicators

Session and task indicators use query-matched `@yaks/render` registrations, in
the theme's tones: `●` positive = completed task / settled session; `●` active =
active work; `◐` active = task still claimed by a settled worker; `○` info =
open; `●` negative = failed session / unfinished task whose worker failed.
Stopped sessions and cancelled tasks use a muted open circle. A stopped or
unknown/missing task worker uses a muted half-circle rather than claiming the
work is active or complete. Completed tasks outrank their worker's state. The
task panel joins already-read session state only for rendering; nothing is
persisted twice. Completed tasks still follow the existing open-task filtering.

### Transcript cursor and source detail

In NORMAL, `hjkl` moves a block cursor over the rendered transcript. The entry
containing the cursor retains a subtle background. `v` extends an in-place text
selection, `y` copies it, and Escape cancels it; Markdown stays rendered
throughout. `i` returns to the composer and hides the transcript
cursor/highlight. Use `Ctrl+w h` / `Ctrl+w l` to focus transcript/sidebar; Tab
remains an alias. Sidebar `j/k` still selects its rows. Half/full-page and
`gg/G` navigation remain.

Enter explicitly opens the current entry's source, including compact prompts and
clipped tool output, in a bounded detail panel. `j/k` scroll the chunk, `[` /
`]` fetch adjacent chunks, and Escape returns to the transcript. Source reads
are authorized through the session's fork ancestry and revision-checked, with at
most 4,096 Unicode code points per read. This does not restore transcript
search. A source change while paging requires closing and reopening the detail.

Rendered copies omit box/table borders and generated padding and join ordinary
soft wraps. They are bounded to retained measured entries and 65,536 UTF-16
units; a larger or evicted range reports an error instead of silently copying
less. Viewport reflow retains the entry identity and clamps row/column, rather
than promising stable character identity through arbitrary live Markdown
changes. The composer keeps its existing explicit source-text selection
behavior.

Transcript selection is controlled by the frontend graph. The generic TUI
`VirtualList` accepts `selected` and `onSelect`; navigation reveals the selected
item without measuring the full history. Key routing and help share a binding
registry in `keyboard.ts`. Ctrl+U cuts the draft in INSERT/VISUAL, but moves
half a page in NORMAL. Tab remains a compatibility focus shortcut.

Transcript positions are retained per session, including detached item anchors,
while asynchronous session reads are pending. **Ctrl+End** jumps to the
transcript end and resumes following; plain End still moves the input cursor.
Sidebar panels share the available height instead of letting a large session
tree hide Context usage. Wheel over a panel to scroll its contents; tree
keyboard selection is automatically revealed. Long tree labels are clipped to
one row.

### Transcript previews

Shell calls show the command from their arguments. Tool results remain literal
and dim, with previews limited to five displayed rows (and 2,000 source code
points). Truncated previews are labeled; stored text and provider context are
unchanged. Explicit source selection and graph-value inspection still use the
full text. User input is rendered as normal-brightness Markdown inside its
dim-bordered box.

### Transcript loading

The UI loads a 64-entry window around the bottom or saved entry position, then
loads overlapping ranges on navigation. Context usage reads only the newest
reported usage fields. Full model history is unchanged. See
[WINDOWS.md](WINDOWS.md) for the subscription design, benchmark, and entry-size
limits.

### Choosing a model

Press **Esc, m** to open the model selector. It lists every offering in the
graph — each `serves` edge, shown as model and provider. Use **j/k** or arrows
and **Enter**, or click a row. **Esc** cancels without changing the draft. The
choice records both the model and the provider that serves it.

A session another harness ran until now (a Claude Code, Codex, Grok or
Antigravity transcript read into the graph) is taken over in place: the choice
line also carries a note telling the model where the conversation ran, that the
tool calls in it were that harness's, and which files it worked on
(@yaks/session `handoffOf`), and the next message asks the chosen model with the
whole conversation. From a shell,
`yak session send S-<n> '<text>' --provider <p>
--model <m>` does the same, even
while that harness's process is still open: a send naming a model this graph
asks is never a knock.

With **New session** selected, the choice applies when that draft is submitted;
it does not change the harness default or another session. For an existing
session, the choice appends a passive `notice` + `using` configuration entry. It
does not send an invented chat message or start a model request. The
`Model (next)` label shows the choice for future requests; any request already
running keeps its original model. Historical request configuration remains
unchanged. Forks inherit the effective configuration.

The selector reads the configured catalog when opened; it does not fetch a
provider's model catalog or prices. Authorize the provider with **A** first.
Selection itself neither performs authentication nor contacts the model; an
unauthorized request reports the provider error rather than falling back to a
different provider. This is a local selection UI, not automatic model routing.

### Runtime inspection

In NORMAL mode, press `r` to open a runtime panel for the selected session and
its direct children. `j`/`k` select a row; `r` or Escape closes it. The panel
shows queued, generating, waiting-for-tool, interrupted, and terminal states.
Durations are time since the displayed request or last activity, not provider
billing time. Only the visible panel updates its clock (once a second); clock
updates do not query the backend unless a domain change is pending. Domain
notifications are coalesced to at most one read per second while visible.

- `x` requests cancellation of the selected model request, or cancels a queued
  session before execution. Cancellation uses `AbortSignal`; a custom model must
  honor it. It does not terminate independent processes or cancel tasks.
- `c` submits an explicit continuation instruction to an idle or interrupted
  session. It does not resend an interrupted HTTP request. Running and stopped
  sessions are not resumed through this action.

The read API is `agent.runtime(session)`; actions use
`agent.control(session, 'interrupt' | 'cancel-queued' | 'resume')`. The worker
frontend exposes the same operations. Queued cancellation uses a graph
precondition, so a stale panel cannot cancel work that has already started.
Provider cancellation has no remote completion acknowledgment: the panel reports
that cancellation was requested, not that the server stopped billing or that an
external operation was undone. Process termination remains the separate,
explicit process tool; this panel intentionally does not offer a kill-all
action.

```ts
import { agent } from '@yaks/harness'
import type { Model } from '@yaks/model'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'ok' }],
  })
let { g, fx, vocab, me, close } = memory()
let a = agent({ h: { g, fx, vocab, me }, model, release: close })
try {
  let s = await a.start('hello')
  await a.idle(s)
  equal((await a.runtime(s)).map((b) => b.entity.eid), [s])
  equal(
    await a.control(s, 'interrupt'),
    'No cancellable model request is running.',
  )
} finally {
  await a.close()
}
```

### Draft recovery

Draft text, cursor, and message/task mode are restored per session, including
unsent new-session text. Recovery stays on the frontend machine, not the backend
or model. `Ctrl+U` cuts to the clipboard and saved local copy; `Alt+p` restores
that copy. Failed or interrupted submissions restore editable text rather than
automatically resending it.

Local unencrypted recovery files use private permissions under `~/.yak/drafts`.
Removed local draft components and cleared profiles keep their previous bytes in
that profile's private `.trash` directory, without automatic expiry.
`draftVault(directory).trash()` lists snapshots and `restore(id)` restores
missing fields without overwriting newer draft edits. Reopen the frontend to
load restored values. Acknowledged submissions already live in their session;
active drafts and recovery copies never pass through the backend worker. Set
`HARNESS_FRONTEND` for a stable named profile and `HARNESS_DRAFT_DIR` to
relocate storage. See [frontend state](FRONTEND.md#local-draft-recovery) for
isolation, retention, and crash-recovery limits.

`HARNESS_DRAFT_DIR` relocates the draft files. Process state belongs to the host
that runs the processes: `TASKS_HOME` moves the process supervisor's files
unless `PROCESS_DIR` is set.

### Inline generated images (experimental)

Set `HARNESS_GRAPHICS=kitty` to display fully visible PNG attachments using the
Kitty graphics protocol. This is separate from image-generation enablement. The
default remains a text artifact label. Both inline and worker modes resolve
registered artifact entities through the configured external image store;
neither accepts arbitrary file paths. Reads check the artifact's size and
SHA-256 hash. Back up the image directory with the graph database.

Attachments reserve eight terminal rows. Their bytes load only when the complete
rectangle is on screen; partially visible attachments show a label. PNG files
above 4 MiB, other image formats, unavailable files, and load failures also
retain the label. Scrolling, resizing, and session changes remove old
placements. VISUAL mode continues to select the artifact's textual label, not
image pixels.

In tmux, enable `allow-passthrough`; the harness wraps graphics commands when
`TMUX` is set. SSH requires no server-side display. This renderer does not
negotiate terminal support: only enable it on terminals supporting Kitty
graphics.

The worker's image read uses a bounded `Uint8Array` postMessage result; it is
structured-cloned, not transferred. This copies up to 4 MiB per cache miss. No
base64 enters the replicated graph or transcript. The renderer keeps eight
images and does not re-upload bytes on each keystroke. Partial clipping,
JPEG/WebP display, progress/error indicators, and terminal capability discovery
are not implemented.

### Worker runtime

The TUI runs the backend in a Web Worker and communicates using `postMessage` by
default. See [the worker runtime](WORKER.md) for ownership, measurements,
shutdown behavior, and unresolved subscription/backpressure issues.

## Remote MCP tools

Optional MCP server configuration is shared by sessions and connects through
`@yaks/mcp-client`. No servers are enabled implicitly.

MCP server definitions live in the harness graph, shared by all sessions. Add a
server with `graph_apply` (or ask an agent to add it):

```json
[
  {
    "entity": { "eid": "$server" },
    "mcp_server": { "name": "yaks.app", "url": "https://yaks.app/mcp" }
  }
]
```

```ts
import { local } from '@yaks/harness/local'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/harness/testing'

let a = await local({ h: memory(), tools: [] })
try {
  let server = crypto.randomUUID()
  await a.h.g.apply([{
    entity: { eid: server },
    mcp_server: { name: 'docs', url: 'https://example.test/mcp' },
  }])
  equal((await a.authorizeMCP('list')).servers, [`docs [${server}]`])
} finally {
  await a.close()
}
```

Press **Esc**, **A** to authorize the server, or run `yak auth <server>` on the
command line. Server entities persist across restarts; configuration changes
take effect on the next model request, without restarting. The panel identifies
each server by display name and EID and reports invalid definitions. Query
`.mcp_server` to list them. Set `mcp_server.enabled` to `false` to disable a
server, patch its URL or options to edit it, or remove its `mcp_server`
component to remove it. The `$server` alias in the write above asks the graph to
generate a UUID; use the returned EID for later edits. The server name supplies
a readable tool namespace: `yaks.app` exposes `app_list` as
`yaks_app__app_list`. Renaming changes future exposed names, not the server
entity or its OAuth credentials. Distinct configuration revisions have derived
UUID tool entities, so changing an endpoint cannot retarget already-issued calls
even when their exposed names are identical. Names that normalize to the same
namespace are rejected. Remote names are passed unchanged to `tools/call`; names
that cannot fit the provider's 64-character alphanumeric/underscore/hyphen
format are reported rather than hashed.

Optional fields are `allow` (a JSON-encoded array of exact remote tool names),
and `redirect_url`, `client_id`, `client_metadata_url`, `scope` for OAuth
settings. Omitting `allow` exposes all discovered tools; `"[]"` exposes none.
The graph's current vocabulary stores this list as JSON text. Token values,
callback codes, and verifiers never belong in these fields. A sign-in is a
connection the server entity owns; changing the endpoint signs in anew, and
renaming a server does not invalidate its sign-in.

A server is signed in to only through its connection (below), independent of
model-provider credentials. No other agent's configuration is discovered
automatically.

Disabled/removed/reconfigured servers disappear from subsequent model requests.
Handlers already offered to a request keep their original connection so their
results can still be delivered. Retired connections close when the harness
drains and shuts down; repeated edits can therefore retain transports until
shutdown. Invalid or unavailable optional servers do not block other servers or
ordinary chat; open the authorization panel to inspect their errors. Treat
descriptions/results as data, not instruction files.

The backend worker owns these connections; sessions share configuration, not new
connection definitions. Discovery occurs at execution boundaries, never while
typing. List-change notifications affect later tool snapshots, not requests
already dispatched. Remote tools use deterministic namespaced names;
descriptions and metadata identify their source. The existing session executor
writes normal call/result entries—there is no second MCP executor.

Text and structured output use ordinary transcript storage and large-output
references. Image/audio/embedded binary resource blocks are stored through
external blob storage and attached as artifact references; they are not
automatically sent back as model vision inputs. Binary blocks are limited to 20
MiB each. Transport failures and `isError` tool replies are expected tool
errors, not silent success. The client never automatically retries a remote
mutation. Re-sign in and restart after an authentication/connection failure.

This integration is tools-only Streamable HTTP. It does not implement stdio or
resources/prompts selection. Browser OAuth and reconnect after sign-in are
described below; failed tool mutations are not automatically retried.

In-flight tool handlers are retained locally when a later discovery snapshot
changes; a server withdrawing a tool does not silently substitute a different
handler for an already-issued call. This is not durable remote capability
versioning: after restart, removed tools cannot be reconstructed from their old
schema alone. The server remains responsible for validating current invocation
arguments and permissions. The retained handler map is process-lifetime state.

### Sign in to an MCP server

Add an `mcp_server` entity as above, then press **Esc**, **A** in the TUI or run
`yak auth` to list it and sign in on the command line. In the TUI, choose a
server with j/k and Enter. On the command line, pass its listed title or graph
alias to `yak auth`. Open the displayed authorization link in your browser.
After approval, copy the complete return URL from the address bar and paste it
into the authorization panel or command prompt. The return URL is masked and
never sent to the model or a transcript. A refused paste can be retried while
the attempt is open. Esc cancels in the TUI; Ctrl+C cancels the command prompt.

The default callback is `http://localhost:8765/oauth/callback`. No listener is
started, so a browser connection error at that address is expected; copy the
address bar anyway. If a server requires pre-registration, add the `client_id`
and `redirect_url` fields to its `mcp_server` component, with `scope` or
`client_metadata_url` when required. The callback must match the registered
redirect. Browser and provider policies can restrict this copy-address-bar
workflow.

A sign-in is a connection ([@yaks/connections](../connections)) the server
entity owns, through an integration discovered from the server
(`@yaks/mcp-client/oauth`) that also keeps the client registered there. The
graph holds the connection's handle, and the vault beside the database
(`~/.yak/secrets`, private files) holds the tokens. Pending logins do not
survive restart. Successful OAuth connects the shared server and makes its tools
available on the next model request. Unauthorized optional servers are omitted
until signed in; other discovery failures remain errors. Tokens refresh through
the connection, not a model tool.

A program embedding the harness can call `authorizeMCP` on the agent `local()`
returns, passing an action — `'list'`, `'begin'`, `'complete'` or `'cancel'` —
and optionally a server name and a return URL. These calls are controls for the
embedding program, not agent instructions. Never paste a return URL into the
ordinary conversation input.

## Plugin facets

A `yak` config lists `@yaks/harness` as one plugin among the packages it runs
over, and `@yaks/cli`'s `compose` takes four facets from it: `/vocab`, whose
`docs` are the harness's own vocabulary (`home` and its tools), `/tools`, the
functions behind them, `/effects`, the runner lent this machine, and `/routes`,
where it answers another host's model steps. Every other component a harness
graph holds is declared by its own package's plugin. The terminal app's worker
composes the graph its command's config names, for the graph role, and lends it
the runner itself. Importing the facets does not run a session, open a database,
or start a server.

`@yaks/harness/cli` adds the one `yak` command that is not a tool call,
`yak session tui`:

```ts
import { commands } from '@yaks/harness/cli'
import { docs } from '@yaks/harness/vocab'
import { equal } from '@yaks/testing'

let declared = docs.flatMap((doc) => Object.keys(doc.$defs ?? {}))
equal(['home', 'model_pin'].every((name) => declared.includes(name)), true)
equal(commands.map((c) => `${c.noun} ${c.verb}`), ['session tui'])
```

@yaks/session's `session_new` is offered through MCP and the command line,
beside its `session_send`
([Sending a session words](../session/README.md#sending-a-session-words)). Pass
`wait: false` to either tool to return the session immediately; the runner
continues independently. For example, `session_new` with
`{ "prompt": "Reply with ok", "wait": false }` returns the new session id.
`model_list` is offered on a command line only (`surfaces`), because it reads
that machine's model credentials; `model_pin` is offered on both.
@yaks/session's `session_list` lists sessions
([Following a session](../session/README.md#following-a-session)). Both word
orders (`session list`, `list session`) derive from the same noun and verb,
without alias declarations. See
[the command-line entry point and the export shape](../cli/README.md).
`session_requests` compares two consecutive model requests of a session, to find
what cost it its prompt cache: `yak session requests S-123 --at 158`. It is
offered on a command line only. `session_home` changes a session's default
workspace ([Session workspaces](#session-workspaces)), and `model_bakeoff`
reports the trial of small models on low-risk coding tasks: per model, the tasks
it ran, how many landed, and their tokens and dollars.

### Answering another host's model steps

A machine can serve its providers to another host
([@yaks/model](../model/README.md#a-provider-served-by-a-machine)). Where the
config names providers to `serve`, a process serving `web` takes
`@yaks/harness/routes` and answers `POST /model/step` from them, streaming each
reply as it arrives:

```json
{ "use": "@yaks/harness", "with": { "serve": ["claude", "openai"] } }
```

`serve` lists providers by `provider.name`, each one a provider plugin the same
config names. Without it there is no route, so listing the harness lends no
subscription, and a model only an unlisted provider serves is refused
(`provider`). The providers load at the first step. A provider whose plan has no
room left answers no step (`limit`), as a step this machine takes itself is
refused: past a plan's limit, a request spends paid credits. The route does not
say who may ask: the machine opens the path to the other host as it opens any
other, for example in [@yaks/tunnel](../tunnel/README.md)'s `routes`.

`POST /model/account` says which account a step is to be asked on. It takes
`{using, continuing}`, where `using` names a tier or a model, and answers with
the account this machine's own steps would be given: the one furthest under its
weekly pace, the operator's own taken last. Where none has room it answers
`spent` with the reason, and the other host waits. `using{realtime}`, for work a
person waits on, is held only to the plan's limit. A step then sends the
account's directory as `account` and is signed with that account or refused. A
tier reaches only the subscriptions `serve` names, so list `codex` as well as
`openai` for it to reach the Codex plan. A machine that opens `/model/step`
opens this path beside it.

The other host sends a step with
[@yaks/model/step](../model/README.md#a-provider-served-by-a-machine)'s
`forwarding`:

```ts
import { link } from '@yaks/edge'
import { identityEid } from '@yaks/graph'
import { routes } from '@yaks/harness/routes'
import type { Model } from '@yaks/model'
import { forwarding } from '@yaks/model/step'
import { equal } from '@yaks/testing'
import { memoryHost } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: 'r1',
    model: request.model,
    items: [{ kind: 'assistant', text: `echo as ${request.model}` }],
  })
let host = memoryHost()
let provider = identityEid('provider', ['echo'])
let small = identityEid('model', ['small'])
await host.graph.apply([
  { entity: { eid: provider }, provider: { name: 'echo' } },
  { entity: { eid: small }, model: { name: 'small' } },
  { ...link(provider, 'serves', small), serves: { name: 'echo-1' } },
], { trusted: true })
let [step] = routes(host, {
  serve: ['echo'],
  providers: { echo: model },
  env: () => undefined,
})
let through = forwarding({
  fetch: async (url, init) => await step.handle(new Request(url, init)),
})
let reply = await through({ model: 'small', items: [], tools: [] })
equal(reply.items, [{ kind: 'assistant', text: 'echo as echo-1' }])
await host.close()
```

### Answering another host's whole turns

A machine can also carry on a conversation another host holds, with an agent of
its own. Where the config names who answers (`operator`), the same facet answers
`POST /operator/turn` (@yaks/model/step `TURN`): a step whose items are what was
said in the conversation, ending with its newest words (`turnWords`), answered
with the reply of a native session here, on the step's wire.

```json
{
  "use": "@yaks/harness",
  "with": {
    "operator": {
      "persona": "N-15",
      "project": "P-1",
      "provider": "claude",
      "model": "claude-opus-5-6"
    }
  }
}
```

Each conversation there is one session here, its eid derived from the
conversation's (`Request.conversation`), started on its first turn wearing
`persona`, filed in `project` and asking `provider` (with `model` where that
provider is not the default's), and beginning with what was said before: the
step's earlier words and replies, as the session's own inputs and outputs. Later
steps say them again, and the session reads only their newest words, which are
its next input, named by the step's id, so a step asked again waits for the same
reply, written as whoever the request is from (through a tunnel, the persona its
config names). The runner answers it as it answers every native session, signed
in with an account this machine offers its runs. A turn that meets a spent
allowance fails as `limit`, and any other failure as `provider`, so the other
host can answer it another way. yaks.app asks this for its admin's own Operator
conversation (@yaks/model/machine `machineTurns`), and the machine opens the
path to it as `callers.operator.routes`.

The other host asks for a turn with `forwarding` on the `TURN` path. The
`operator` here is given as options, and `who` stands in for the tunnel that
says whom a request is from:

```ts
import { link } from '@yaks/edge'
import { identityEid } from '@yaks/graph'
import { hosted, local } from '@yaks/harness/local'
import { HARNESS } from '@yaks/session/default'
import { routes } from '@yaks/harness/routes'
import type { Model } from '@yaks/model'
import { forwarding, TURN } from '@yaks/model/step'
import { equal } from '@yaks/testing'
import { memoryHost } from '@yaks/harness/testing'

let model: Model = (request) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: request.model,
    items: [{ kind: 'assistant', text: 'Two tasks are open.' }],
  })
let host = memoryHost()
let provider = identityEid('provider', ['openai'])
let small = identityEid('model', ['small'])
let by = crypto.randomUUID(), persona = crypto.randomUUID()
let project = crypto.randomUUID()
await host.graph.apply([
  { entity: { eid: provider }, provider: { name: 'openai' } },
  { entity: { eid: small }, model: { name: 'small' } },
  { ...link(provider, 'serves', small), serves: { name: 'small' } },
  // What the runner asks where a transcript names no model of its own.
  { entity: { eid: HARNESS }, using: { provider, model: small } },
  { entity: { eid: by }, person: {} },
  { entity: { eid: project }, project: {}, doc: { title: 'Garden' } },
  {
    entity: { eid: persona },
    persona: { home: project },
    doc: { title: 'Gardener' },
  },
], { trusted: true })
let a = await local({
  h: hosted(host, host.close),
  providers: { openai: model },
  tools: [],
})
let operator = { persona, project, provider: 'openai', model: 'small' }
let [turn] = routes(
  { ...host, who: () => Promise.resolve({ by }) },
  { operator },
)
let through = forwarding(
  { fetch: async (url, init) => await turn.handle(new Request(url, init)) },
  { path: TURN },
)
try {
  let reply = await through({
    model: 'any',
    conversation: 'phone',
    call: 'ask-1',
    items: [{ kind: 'user', text: 'What is open?' }],
    tools: [],
  })
  equal(reply.items, [{ kind: 'assistant', text: 'Two tasks are open.' }])
} finally {
  await a.close()
}
```

To use one native Operator session for the machine owner's chat and phone, set
`operator` to `{ "session": "S-…" }`. Start that session with its workspace and
persona before pointing the route at it. The route accepts the owner's tunnel
conversations, adds each new request to that transcript once, and returns the
reply to those words even if other input or knocks arrive. The session's
selected offering and native account and provider failover apply to every turn.

`publicContact{session, phone, email, emailAliases, voicemail, description, model}`
gives the named operator an inbox for a public SMS line and email address.
`session` is its eid, `phone` is in E.164 form, and `model{provider, name}` is a
model from one of the host's configured providers. Mail must list the primary
address and any `emailAliases` in `publicAddresses`. The operator hears which
message arrived. A separate model step has the message, the operator's name, and
the approved `description`, with no tools or web. It sends one reply back from
the address or number the sender contacted, signed with the session's title.
Mail to an optional `voicemail` address leaves a notice linking to the
transcript.

## Defect diagnostics

Unexpected failures at the executable boundary (including global errors and
unhandled rejections), runner steps, effects and frontend
projections/submissions reach the host's reporter. The tracker keeps their
stack, recursive cause chain, timestamp, process ID, phase and session when
known. Exhausted provider transport failures and provider stalls reach the
reporter even when their messages contain network or timeout wording; internal
retry attempts do not create reports. Reports include process CPU user/system
milliseconds and CPU percentage over the stated sample interval. These are
process-wide counters, not a main-thread profile or a socket queue measurement.
Expected tool refusals use `refusal{code}`. A transcript's
`exception{type, value}` keeps what happened in the conversation and does not
create another defect report.

With no reporter, a record is written to stderr as one JSON line. A failed
delivery includes the original failure without recursively reporting itself.
Deliveries drain for at most 250ms at executable shutdown.

Global handlers observe rather than suppress fatal runtime defaults, restoring
the terminal on the fatal path. Embedded users of `local()` get runner
diagnostics; the global hooks belong only to the executable lifetime. Known
API-key values, Bearer credentials and recognizable OpenAI keys are redacted;
arbitrary secrets embedded in third-party exception messages cannot be
exhaustively identified. No environment dumps or transcript snapshots are
captured. Treat logs as private. This cannot capture SIGKILL, power loss, or
errors before the executable loads, and OOM may prevent capture. Existing
model/tool exception entries remain governed by session execution; the reporter
does not reinterpret ordinary tool results.

## Migration announcements

The harness checks the SQLite migration control table before installing its
application schema. A pending/failed announcement refuses startup. While
running, it polls that table once per second. A new announcement or completed
generation stops new execution, drains active work, and closes the database;
subsequent commands report that a restart is required. It does not automatically
restart the worker. `migrationPollMs` configures the interval in `local()` and
`remote()` options; `local()` polls on its `clock` option (an @yaks/fp `Clock`,
the runtime's by default).

The harness observes `h.migrations` when storage offers a migration monitor.
Migration tooling uses `migrations(driver)` on a dedicated adapter connection.
The migrator must allow at least the longest participating polling interval. See
[@yaks/sqlite migration announcements](../sqlite/README.md#preannounced-migrations)
for failure recovery and timing limitations. In particular, the grace period is
not a guarantee that all active callbacks finished.

This protects only **explicitly announced migrations**: schema installation when
a graph is composed is not announced. Stop other connections before opening the
graph with a different harness version. A completed migration is not a version
check for an older program that opens the file later.

## Benchmarks

The `harness-steps` benchmark measures native step CPU time with an instantly
answered scripted model over an isolated graph. It compares that work with the
committed `steps.baseline.json` reference and the slack its noise measured. Live
dispatch wall time also includes other sessions' event-loop work and storage
waits, even after subtracting time waiting for a CPU. It cannot be compared with
this isolated CPU reference, so live timings do not file bugs. Deterministic
read-cost tests in `@yaks/session` check that long transcripts do not amplify a
step's reads.

```sh
deno task bench harness-steps
deno task bench:check harness-steps
```

```sh
deno run -A packages/harness/perf.ts
```

This reports warmed median/p95 fresh-entry apply time and the subsequent
`react()` step's model-dispatch overhead with a fixed 1,000-entry SQLite
transcript. It uses a fake model and measures no network time.

## Compatibility

`@yaks/harness` and `@yaks/harness/vocab` load in a browser (`runs` in
package.json). `local()` and the terminal app require Deno, with filesystem,
environment and subprocess permissions.

## Limits

- The harness runs no server of its own: `@yaks/harness/routes` adds routes to
  the server its host runs.
- It runs no sync service ([@yaks/sync](../sync/README.md)).
- It keeps no log of pending effects of its own: `resume()` restarts work from
  the sessions, and runs are
  [@yaks/effects](../effects/README.md#the-pool-optional)'.
- The terminal renderer and its widgets are [@yaks/tui](../tui/README.md)'s.
