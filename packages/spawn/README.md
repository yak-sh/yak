# @yaks/spawn

`@yaks/spawn` starts an agent on a task. It runs an agent CLI as a detached
child process and reads its JSON-lines stdout back into the graph as a session
transcript. `session_spawn` runs the agent in the native harness
([@yaks/harness](../harness/README.md)) instead, unless the provider named is an
outside agent's command line.

```sh
deno add jsr:@yaks/spawn
```

The package declares tools and effects and no components. Sessions and entries
come from [@yaks/session](../session/README.md#sessions-and-transcripts),
`process` and `exit` from
[@yaks/process](../process/README.md#stored-components), and `provider`, `model`
and `using` from
[@yaks/model](../model/README.md#providers-and-models-in-a-graph).

## Terms

A [bundle](../graph/README.md#data-model), a
[session and its entries](../session/README.md#sessions-and-transcripts), a
[claim](../session/README.md#claims), a
[provider and a model](../model/README.md#providers-and-models-in-a-graph), a
[tool call](../tools/README.md#calls-and-answers), an
[effect](../effects/README.md#declare-an-effect-and-handle-it) and a
[host](../process/README.md#launching-and-adopting-processes) are defined by
their packages. This one adds:

- A **request** is an input entry carrying `using{provider, model, effort}`.
  Writing one asks for a run.
- A **run** is the work that answers a request: the agent working until it ends.
- A **native run** is a run in the native harness. Its session carries
  `native{}`.
- A **CLI run** is a run of an agent's command line as a child process. Its
  provider has `provider{transport: "process"}`; the CLI it speaks is
  `provider.api`, else `provider.name`. `session_spawn` starts a CLI run for a
  provider that names `api`.
- An **adapter** is one CLI's command line and the @yaks/session reader that
  says what each line of its output means.
- An **account** is
  [a directory a CLI keeps one sign-in in](../session/README.md#transcripts-from-outside),
  an `account{home, provider}` row.

## A complete example

`session_spawn` writes a session, its request, and the task's claim. Effects
start the run once that write commits; this example registers none, so no agent
starts.

```ts
import { graph, identityEid, mint } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model'
import { nameKeywords } from '@yaks/names'
import { personaDoc } from '@yaks/persona'
import { processDoc, processes } from '@yaks/process'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { entryStatus, sessionDoc, sessions } from '@yaks/session'
import { over } from '@yaks/session/over'
import { runs as sessionRuns } from '@yaks/session/tools'
import { runs } from '@yaks/spawn/tools'
import { spawnDoc } from '@yaks/spawn/vocab'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { line } from '@yaks/query'
import { answerOf, runner, toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  personaDoc,
  processDoc,
  provenanceDoc,
  fileDoc,
  machineDoc,
  spawnDoc,
], [kernelKeywords, nameKeywords, edgeKeywords])
let g = graph({
  storage: ram(vocab, { number: true }),
  vocab,
  plugins: [ids(vocab), sessions(), processes()],
})

// A task, and a provider with one `strong` model.
let task = mint()
let provider = identityEid('provider', ['example'])
let model = identityEid('model', ['example-1'])
await g.apply([
  { entity: { eid: task }, task: {}, doc: { title: 'Fix the parser' } },
  { entity: { eid: provider }, provider: { name: 'example' } },
  { entity: { eid: model }, model: { name: 'example-1', grade: 'strong' } },
  { ...link(provider, 'serves', model), serves: { name: 'example-1' } },
])

let tools = runner(g, {
  tools: [
    ...loadTools(spawnDoc, runs()),
    ...loadTools(sessionDoc, sessionRuns({ vocab })),
  ],
})
await tools.ensure()
let call = async (name: string, args: Record<string, unknown>) => {
  let id = mint()
  let rows = await tools.call({
    entity: { eid: id },
    call: { to: toolEid(name), args },
  })
  return String((answerOf(rows, id)[0].content as { body: string }).body)
}

equal(await call('session_spawn', { task, provider }), 'S-1 spawned')

let [claimed] = await g.get([task])
let session = String((claimed.claim as { session: string }).session)
let [row] = await g.get([session])
equal(row.native, {})
let [request] = await g.read(line`.entry.session=${session} .using *`)
equal(request.using, { provider, model })

let peek = await call('session_peek', { session })
equal(peek.split('\n')[0], 'S-1 — pending')
equal(
  await call('session_stop', { session }),
  'S-1 asked to stop, with every helper under it',
)
equal(
  await call('session_wait', { session }),
  'S-1 — stopped\nStopped by the person watching.',
)
;[row] = await g.get([session])
equal(await over(g, row, await entryStatus(g, session)), true)
```

## Starting an agent

The task body is the agent's spec. Create it, optionally edit it, and spawn:

```sh
yak task new "Fix the parser" --body @brief.md
yak task update T-123 --body @revised-brief.md
yak session spawn T-123 --tier strong --effort high
```

One call does both. Given a title instead of a task, `session_spawn` files the
task (`title`, `body`, `project`, citing `from`) in the write that starts its
run, and answers with both ids (`S-41 spawned on T-124`). A start refused
because no subscription serves the requested tier and work files nothing:

```sh
yak session spawn --title "Fix the parser" --body @brief.md --project "Task Graph" --tier small
```

A native start with no room on its subscription, whether the router picks one or
the call names a provider or model, is recorded and reports its place in the
same capacity queue as existing sessions. One that named its provider or model
waits for that (`using{only}`). An outside agent's command line, and a start
forced with `--force`, are refused instead. Work starts automatically by
priority when there is room. Asking again for the same task returns the existing
place; stopping the session or cancelling the task removes it.

`session_spawn` puts the task body into the request, so a provider with no graph
tools has it too. With it come the words the task cites, the tasks it requires
and what those came to, and its newest comments (@yaks/session `opening`), then
the memories named in `from`, which the request cites. Nothing else describes
the work: say it on the task, where the next run reads it too. An `instruction`
from a caller that learned the tool earlier is added to the task's body.

Given a `chat`, the run is a helper of that session (`./chat.ts`): a child of
it, queued among its helpers, whose report arrives there (`report`: `resume` or
`record`) as well as on the task. A task somebody is on refuses it. The host
lends what it settles for such a run as the plugin's `chats` option: who may
start work under a chat, which model answers, what a child starts with and which
`machine` can be reached. A host that lends nothing starts the child on the
chat's own model. yaks.app lends @yaks/operator's `helpersFor`.

On yaks.app a run needs no `chat`. The space's Operator settles its provider and
model (@yaks/operator/operator-called), and `model` may be any name it knows.
With no `provider`, the run asks the caller's own machine where a tunnel of
theirs serves them (`machine-only`), so their subscription answers and the space
pays nothing. For anyone else, name a `model` or a `provider`.

That machine's own router gives each step its account
([@yaks/harness](../harness/README.md#answering-another-hosts-model-steps)), so
`tier` and `work` mean what they do there. A run an agent starts waits in the
space's queue (`room_wait`) until an account is 10 points under its weekly pace.
One a person starts themselves goes at once, up to the plan's limit, as does one
they start from their own terminal with `--force`. The account that answered is
on each request, `using{account}`.

Only the person whose machine answers can give such a run words. Another
member's comment stays on the task, where the run may read it, and a note, a
knock, a letter or a text from anyone else is refused
(@yaks/operator/operator-listening `carrying`).

A task takes one run at a time. A spawn on a task that a run is parked on
([below](#carrying-a-session-on)), whose run a wake has asked for or started, or
whose earlier session is still at work after losing its claim, starts nothing:
that run is told to carry on, and the answer says so.

### Choosing the provider and model

- Naming `claude`, `codex` or any provider the harness serves starts a native
  run on it.
- Naming an outside agent's command line, such as `claude-code`, `codex-cli`,
  `grok`, `gemini` or `antigravity`, starts a CLI run
  (`yak session spawn T-1 --provider codex-cli`).
- With no provider and no model, spawn picks the newest model of the tier on a
  verified Claude or Codex subscription, the one furthest under its weekly pace.

A [tier](../model/README.md#routing-a-default) (`small`, `mid`, `strong`,
`frontier`) is named with `--tier` (`--grade` is another spelling). With none,
the kind of work (`--work`) says it: `design` (design, planning, strategy, UI
and prose a person reads) asks `frontier`, and `code`, the default, asks
`strong`. `design` selects Claude, with Opus available when Fable's weekly cap
is full. `security` (audits and security fixes) asks `strong`, and only a model
whose row names it (`model{work}`), since many models refuse such work.

The run gets the newest model of that grade its provider serves, the one whose
`serves` edge is newest (@yaks/model/route `newest`), so a new model takes its
grade by its row. A provider that grades none of its models runs its own
`using{model}`. `--model` names one model and overrides the tier.

[Pace](../model/README.md#routing-a-default) decides where a run starts. Work
nobody waits on starts on an account 10 points or more under pace. Realtime work
(`using{realtime}`) starts over pace too, and `--force` marks a spawn realtime:
from a person, or from the operator's live session for the person it talks with.
A session already running, or given more words while its prompt cache is warm,
goes on up to 20 points over pace, told so on its meter line; 5 on the
operator's account, the one a person's live session runs on. A fork, or a resume
once the cache is cold, is routed by pace like a new start.

### Accounts

A second account for a CLI is one more `account` row with its own `home`
(`~/.claude`, `~/.claude-teams-bob`). A request names one in `using{account}`
(`yak session spawn T-1 --provider claude --account .claude-teams-bob`). One
that names none is given an offered account (`account{offered}`) for its CLI.

The picker (@yaks/session/accounts) combines weekly pace, five-hour usage, and
the number of running or queued sessions assigned to each account
(`rate_limit{account, window, used, resets}`, @yaks/model `freest`). A fresh or
unread window counts as unused. It skips spent accounts and reports when none
has room, and the launcher checks the selected account again before starting. An
account a person's live session runs on is left to them while another account
has room. Native runs take their accounts from the same picker.

The choice is recorded on the request, so every later run of the session carries
on its thread in the same account while it has room. A session resumed once that
account's plan is spent goes on in another with room, its thread moved there
(@yaks/session `moveThread`). A run its plan's limit ends moves the same way,
and a request telling it to carry on starts its next run there, in the same
checkout.

A CLI run is started with its account's variable (`CLAUDE_CONFIG_DIR`,
`CODEX_HOME`, `GROK_HOME`), and without it for the CLI's default directory. A
Claude account whose row names a long-lived token (`account{token}`, a
connection in the host's vault) signs in with it as `CLAUDE_CODE_OAUTH_TOKEN`;
without one the run uses the login the directory keeps. A token the server
inherited never reaches a run. A provider that offers no account runs on the
server's own environment, except Claude and Grok, which start nothing without an
offered account.

A request naming a withdrawn account (`account{offered: false}`) is given
another, its thread moved there, so withdrawing an account reserves it for a
person. An account with `account{expires}` is given to no run from then on.

### The checkout and the report

A spawn claims the task in the same write. With `worktrees` configured, each CLI
run has its own branch off main, in a checkout made from a spare cut ahead of
time (@yaks/git/host `keepSpare`); each launch cuts the next spare. A native run
also gets a worktree of its own, and wears the persona of the task's project
([@yaks/persona](../persona/README.md#rendering-a-persona)).

When a run ends, its report becomes a comment on the task and a knock to the
session that spawned it, or, once that is over, the nearest session up its line
that can hear. It arrives whole through the session bus that
`yak session listen` reads. A native run is no harness child of its starter: the
session runner publishes its report the same way (@yaks/session `finished`).

A CLI's subagents run inside its process and stop when it ends. A Claude run
waits on its background agents after its last turn, with no time limit. A run
stopped or crashed still takes them down, so the report names each subagent
whose transcript never settled.

A checkout with uncommitted or unlanded work is kept. A landed checkout and its
branch are removed after the run ends. A run directory whose Git metadata was
lost, or a bare run's directory, moves to private filesystem trash.

### Queued starts

A request is one batch of bundles: a session and its first input.

```jsonc
[
  { "entity": { "eid": "$session" }, "session": {} },
  {
    "entity": { "eid": "$entry" },
    "entry": { "session": "$session" },
    "content": { "body": "fix T-1" },
    "using": { "provider": "Y-2", "model": "O-7", "effort": "high" }
  }
]
```

The effect pool starts CLI runs one at a time, in the order all work waiting for
capacity goes ([@yaks/session](../session/README.md#the-queue-for-capacity)):
bugs a person met, work a person is waiting on, then by the priority of the task
each session is on, the newest first among equals. A start holds its place while
it checks machine room (@yaks/machine/room, `Opts.admit`) and while its process
launches. The check includes the memory limits and pressure of the application's
systemd slice and its parents. A start with no room waits 15 seconds (`WAIT`)
before checking again, and a more urgent start goes before it.

### Work started by itself

While an account is about to lose plan use (its week is well under pace, or it
holds a reset, with little more time left than spending the unused points takes:
from about three days before for a whole week, a day before for a little;
@yaks/model/route `burning`), the duty at `@yaks/spawn/service` starts queued
work on it. The queue is a board, `READY` (`@yaks/spawn/fill`): its query and
order choose the tasks, and its project is who the runs are started as. Without
that board nothing starts by itself.

A pass, every 30 seconds, starts at most one run, through `session_spawn` and
only where the router would choose that account. It passes over a task that
waits on open work, came from a letter or already had a run. An account takes no
more once enough sessions (at most 20) work on it to spend its five-hour room in
the time left, or while its five hours are nearly used; starts go on once those
reset. When fewer than ten tasks are ready, one planning run for each such
account files more steps from the goals that lag.

## CLI runs

The `@yaks/spawn/effects` handlers run after the request commits. They read the
CLI the provider speaks, select its adapter, validate the requested effort
against the model, and start the command: the adapter's own program, or the one
the row names in `provider.command`. The selected model is recorded on the
request before launch and passed to the CLI, including on resumed runs.

This example starts a CLI run and carries it on. `launch` is where a run touches
the machine; this one starts no process, and writes what the CLI would print.

```ts
import { graph, identityEid } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { accountEid, modelDoc } from '@yaks/model'
import { personaDoc } from '@yaks/persona'
import { type launch, processDoc, processes } from '@yaks/process'
import { ram } from '@yaks/ram'
import { entryStatus, sessionDoc, sessions } from '@yaks/session'
import { start } from '@yaks/spawn'
import { spawnDoc } from '@yaks/spawn/vocab'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  personaDoc,
  processDoc,
  fileDoc,
  machineDoc,
  spawnDoc,
], [edgeKeywords])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [sessions(), processes()],
})

let claude = identityEid('provider', ['claude'])
let provider = identityEid('provider', ['claude-code'])
let model = identityEid('model', ['opus'])
await g.apply([
  {
    entity: { eid: provider },
    provider: { name: 'claude-code', transport: 'process', api: 'claude' },
  },
  { entity: { eid: model }, model: { name: 'opus' } },
  { ...link(provider, 'serves', model), serves: { name: 'opus' } },
  // Claude runs sign in with an offered account.
  {
    entity: { eid: accountEid('/srv/.claude') },
    account: { home: '/srv/.claude', provider: claude, offered: true },
  },
])

let ask = (eid: string, body: string) => ({
  entity: { eid },
  entry: { session: 'S1' },
  content: { body },
  using: { provider, model },
})

let commands: string[][] = []
let playing: typeof launch = async (store, spec, o = {}) => {
  let eid = String(o.eid)
  commands.push([spec.command, ...spec.args ?? []])
  let lines = [
    { type: 'system', subtype: 'init', session_id: 'thread-1' },
    {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'done' }] },
    },
  ]
  await Deno.writeTextFile(
    `${o.dir}/${eid}.out`,
    lines.map((line) => JSON.stringify(line) + '\n').join(''),
    { append: true },
  )
  await store.apply([{
    entity: { eid },
    process: { pid: 1, command: spec.command },
    exit: { code: 0 },
  }])
  return { eid, pid: 1, done: Promise.resolve(0), elapsed: () => 0 }
}

let dir = await Deno.makeTempDir()
let run = async () => {
  let readers: Promise<unknown>[] = []
  await start(g, 'S1', {
    cwd: dir,
    dir,
    poll: 5,
    launch: playing,
    detach: (work) => readers.push(work), // the log's reader
  })
  await Promise.all(readers)
}

await g.apply([{ entity: { eid: 'S1' }, session: {} }, ask('E1', 'Fix it.')])
await run()
equal(commands[0].slice(0, 2), ['claude', '-p'])
equal(await entryStatus(g, 'S1'), 'stopped')
let said = await g.read('.entry.session=S1 .output *')
equal((said[0].content as { body: string }).body, 'done')

// A request written after a run ended carries on the CLI's thread.
await g.apply([ask('E2', 'Add a test.')])
await run()
equal(commands[1].slice(2, 4), ['--resume', 'thread-1'])

await Deno.remove(dir, { recursive: true })
```

<a id="what-an-adapter-is"></a>

### Adapters

An adapter's `argv` builds the command line from what the run was asked for (a
`Job`). Providers and the models they serve are graph rows, so adding a model
needs no package release.

```ts
import { adapters } from '@yaks/spawn'
import { equal } from '@yaks/testing'

let argv = adapters.claude.argv({
  session: 'b0b1',
  instruction: 'Fix the parser.',
  model: 'opus',
  effort: 'high',
})
equal(argv.slice(0, 4), ['claude', '-p', '--session-id', 'b0b1'])
equal(argv.slice(-2), ['--', 'Fix the parser.'])
```

- Grok (`grok -p --output-format streaming-messages-json`) prints Claude Code's
  stream-json format, read by @yaks/session `grokStream`, and signs in with its
  own account (`GROK_HOME`).
- Gemini CLI (`gemini --output-format stream-json`) and Antigravity CLI
  (`agy --print --output-format stream-json`) sign in with a Google account each
  keeps cached in `~/.gemini`, or a Gemini API key. Neither has a flag for
  instructions of its own, so the persona heads the prompt.
- The importer joins a reply printed in fragments into one entry (@yaks/session
  `Said.part`).

Each adapter names the instruction file its CLI reads at the root of its
checkout (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`). Before launching, `start`
reads that file and asks `@yaks/persona`'s
[`owed`](../persona/README.md#what-an-agent-is-owed) what the run is still owed
of the persona its repository carries. What the file does not already say goes
to the CLI through its own flag (Claude's `--append-system-prompt`, Codex's
`developer_instructions`, Grok's `--rules`), and is snapshotted into the
transcript as a `prompt` entry (@yaks/context). Codex is also told to read
`AGENTS.md` whole, since by default it reads only the first 32 KiB.

<a id="how-the-child-process-is-started"></a>

### The child process and restarts

The process is stored on the session entity. It runs through @yaks/process in a
detached systemd user scope, so it can outlive the host that started it.

The host that stays up holds the `@yaks/spawn/service`
[duty](../effects/README.md#duties-and-leases) under the `@yaks/spawn` lease,
and follows the logs of active runs, so no two hosts import the same log. A
one-shot command adopts no run. A start effect ends once the child process is
recorded, and leaves the run with no watcher for the duty to take up, so the
effect can run in a [worker](../host/README.md#workers), whose writes are
refused after its run. Failures while following a log go to the `report`
callback.

A run's `process{watcher}` is the process that reads it. The duty looks every
half second for runs just handed to it, and every 30 seconds for the rest
(`takeUp()`): it reads a run whose watcher is over or has stopped working,
starts again a start whose watcher ended before launching, and reads to its end
a run that is over but whose transcript never ended. A session whose CLI never
began a thread starts its next run as a first run, given everything it was told.

## Logs and transcript storage

<a id="the-log-file-and-the-transcript"></a>

A CLI run's stdout is stored in the process directory as `<session-eid>.out`,
and @yaks/session's importer reads it into the transcript: each recognized line
becomes entries with `lines{file, start}` (@yaks/file), tool calls and their
results included. The file's `transcript.consumed` is the durable read position,
and `transcript.before` how many of those lines were in logs since cleaned away,
so monitoring resumes after a restart where it stopped. A pass that fails is
reported, and the next takes the log up where the transcript stands.
Unrecognized and invalid JSON lines stay in the file and are not entries.

After process exit and the final import, the follower appends its own `stop`
entry as a final import receipt, even if the CLI already printed a stop. A
nonzero exit is recorded with it, its text naming the cause (the exit code or
signal, a reboot, a wrapper that died first) and the last line on stderr. A run
nobody asked to stop that ends other than cleanly is reported to the tracker. A
run whose CLI could not reach its API (`server_error`: a 5xx, or no DNS yet at
boot) gets one retry. When the machine restarts under a run
(`exit{reason: 'reboot'}`), the receipt carries `interrupted{code: 'restart'}`
and the same write queues its continuation.

A CLI's tool calls arrive held by the session (`execution{state, by}`): they
already ran in the agent process, and the host's tool runner leaves them alone.

The plan limits a run's stream reports are kept as readings of the provider row
that ran.

<a id="carrying-on"></a>

## Carrying a session on

A request written after a run ended starts the next run on the CLI's own thread
(`claude --resume`, `codex exec resume`, named by the `session.id` the CLI
gave), given everything said to the session since its last run. A request
written while a run is going starts the next run when that one ends.

A run that ends cleanly while its task waits on a dependency is **parked**: it
keeps its claim, its checkout and its log, and the dependency finishing asks for
its next run through @yaks/session's `session_wake`. A dependency that finished
while it ran is told as it ends. A run parked on a dependency assigned to a
person (a sign-in, a decision) knocks its starter at once, naming what is asked.
Every other run's files are taken back when it ends.

## Stopping a run

`session_stop` takes a session or a task and stops it with every helper under
it, through @yaks/session's `stopOn`
([Stopping a session](../session/README.md#stopping-a-session)). A CLI run's
session entity gets `stop`: its process group receives SIGTERM, then SIGKILL
after the configured grace period. A native run gets a `stop` entry in its
transcript. A `stop` on an entry only ends the transcript.

<a id="the-stand-in"></a>

## The stand-in provider

`standin.ts` is a program that takes Claude's command line, prints a recorded
stream and exits as the recording ended. A provider row makes it a provider:

```jsonc
{
  "provider": {
    "name": "standin",
    "transport": "process",
    "api": "claude",
    "command": "/srv/repo/packages/spawn/standin.ts",
    "recorded": true
  }
}
```

The model a run asks for names the recording, so the row serves one model per
ending:

| model     | the run                                       | exit |
| --------- | --------------------------------------------- | ---- |
| `clean`   | answers and ends                              | 0    |
| `limit`   | is refused by its plan's limit (`rate_limit`) | 1    |
| `refusal` | is refused by the API for another reason      | 1    |
| `crash`   | is killed mid-turn, saying why on stderr      | 137  |

```sh
yak session spawn T-123 --provider standin --model limit --wait
```

A run of it takes every step a live run does (the launch, the log, the reader,
the ending) and spends nothing. `recorded` marks the row as playing recordings:
its ending is written on the session as any run's is, no failure is reported to
the tracker, and the plan readings in its stream are not kept.

## The session tools

```sh
yak session spawn T-37667 --provider claude --model opus --effort high --wait
yak session spawn T-37667 --provider claude --persona N-15
yak session stop S-4211
yak session wait S-4211 --timeout 45m
yak session peek S-4211 -n 20
```

The MCP names are `session_spawn` and `session_stop`, shown in
[a complete example](#a-complete-example) with @yaks/session's `session_wait`
and `session_peek`
([Following a session](../session/README.md#following-a-session)).

- `session_spawn` picks the provider, model and account, and starts the run
  through `assign` (@yaks/session), which writes it itself, because the
  post-commit effect must start the run before `--wait` can watch it.

## Configuration

```jsonc
{
  "plugins": [
    "@yaks/session",
    "@yaks/process",
    "@yaks/model",
    {
      "use": "@yaks/spawn",
      "with": {
        "cwd": "/srv/repo",
        "worktrees": "/srv/runs",
        "poll": 250,
        "mcp": { "tasks": "http://localhost:5173/mcp" },
        "without": { "claude": ["claude.ai Google Drive", "railway"] }
      }
    }
  ]
}
```

`cwd` is the source checkout. With `worktrees` set, each CLI run gets
`/srv/runs/<session-eid>` on branch `session-<session-eid>`, cut from the source
repository's local `main`. Uncommitted source changes stay in the source
checkout. Effects also accept the process-file `dir`, the polling interval
`poll` and the kill `grace`. Tools accept `poll` and a default `timeout` such as
`45m`, for a spawn asked to wait.

`mcp` names the MCP servers each CLI run is connected to, by name to URL. The
launch configures each one through the CLI's own flags (Claude's `--mcp-config`,
Codex's `-c mcp_servers={…}`), replacing a server of that name in the person's
own config, and with an `x-via` header naming the run's session. The server
resolves that header (@yaks/session `authenticate`), so what the agent writes is
stamped `by` its actor and `via` its session from its first call. Grok, Gemini
CLI and Antigravity CLI have no flag for a run's servers: each connects the ones
its own configuration names, and refuses a run asked to connect a remote server
or go without one.

`starts: false` says the host starts no runs itself. Its effects and service
then do nothing, and each session waits for the machine it was asked of to take
it with `session_take`.

`without` names the MCP servers of a CLI's own configuration its runs go
without, by the provider's name and then the names that CLI lists them under
(`claude mcp list`, `codex mcp list`), since each server's tools cost every run
context. Claude is given the names as `deniedMcpServers` in `--settings`. Codex
is given each as `enabled = false` in the same `-c mcp_servers={…}` table, which
must name a server its config has. The person's own configuration is untouched.

A long command's output is cut before a run's model reads it, since it is sent
again with every later request. Claude Code (`bashOutputMaxChars`) saves output
past 12,000 characters to a file and shows a preview with its path; Codex
(`tool_output_token_limit`) cuts it to about as much.

Adapters are functions and cannot be written in JSON. A server with its own
provider passes them from a module (`ts ignore`: `mine` is yours to write):

```ts ignore
import { adapters } from '@yaks/spawn'
import { spawning } from '@yaks/spawn/effects'
import { adopting } from '@yaks/spawn/service'

export const effects = spawning({ adapters: { ...adapters, mine } })
export const service = adopting({ adapters: { ...adapters, mine } })
```

## Asked by another host

`@yaks/spawn/routes` answers `POST /session/spawn` on a host that serves `web`.
It files another host's brief (`{brief, title?, model?}`) as a task (`task_new`)
and starts an agent on it (`session_spawn`), both called as whoever the host
says is asking, and answers `{task, session, names, machine, model?}`. The
provider is the config's `provider`, by name (default `claude`). A request the
host names nobody for is refused.

```ts
import { graph, identityEid, mint } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model'
import { nameKeywords } from '@yaks/names'
import { personaDoc } from '@yaks/persona'
import { processDoc, processes } from '@yaks/process'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions } from '@yaks/session'
import { PATH, routes } from '@yaks/spawn/routes'
import { runs } from '@yaks/spawn/tools'
import { spawnDoc } from '@yaks/spawn/vocab'
import { taskDoc } from '@yaks/task'
import { runs as taskRuns } from '@yaks/task/tools'
import { equal } from '@yaks/testing'
import { runner } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  personaDoc,
  processDoc,
  provenanceDoc,
  fileDoc,
  machineDoc,
  spawnDoc,
], [kernelKeywords, nameKeywords, edgeKeywords])
let g = graph({
  storage: ram(vocab, { number: true }),
  vocab,
  plugins: [ids(vocab), sessions(), processes()],
})
let person = mint()
let provider = identityEid('provider', ['example'])
let model = identityEid('model', ['example-1'])
await g.apply([
  { entity: { eid: person }, doc: { title: 'Ada' } },
  { entity: { eid: provider }, provider: { name: 'example' } },
  {
    entity: { eid: model },
    model: { name: 'example-1', label: 'Example 1', grade: 'strong' },
  },
  { ...link(provider, 'serves', model), serves: { name: 'example-1' } },
], { trusted: true })

let tools = runner(g, {
  tools: [...loadTools(taskDoc, taskRuns()), ...loadTools(spawnDoc, runs())],
})
let served = routes(
  { graph: g, who: () => ({ by: person }), runner: tools, machine: 'mbp' },
  { provider },
)
let answer = await served.find((r) => r.path == PATH)!.handle(
  new Request(`http://localhost${PATH}`, {
    method: 'POST',
    body: JSON.stringify({ brief: 'Fix the parser.' }),
  }),
)
let spawned = await answer.json()
equal(answer.status, 200)
equal(spawned.names, { task: 'T-1', session: 'S-1' })
equal([spawned.machine, spawned.model], ['mbp', 'Example 1'])
```

`POST /session/send` with `{session, text, key}` says something to a run the
caller asked for. It calls `session_send` as the caller, once for each `key`, so
a host that tries again repeats nothing, and answers `{session}`.

`POST /session/stop` with `{session}` stops a run the caller asked for: one
whose session was started through the same session the request comes through
(`spawned.parent`). It calls `session_stop` as the caller and answers
`{session}`; any other session is missing (404).

The routes say nothing of who may ask; a machine opens them the way it opens any
path, such as through @yaks/tunnel:

```jsonc
{
  "use": "@yaks/tunnel",
  "with": {
    "callers": {
      "operator": {
        "routes": [
          "/mcp",
          "/session/spawn",
          "/session/send",
          "/session/stop"
        ],
        "persona": "N-32"
      }
    }
  }
}
```

Through a tunnel the caller is the persona its config names, through the session
standing for the caller's conversation (@yaks/tunnel/routes), so the run's
report knocks that session and the tunnel tells the conversation.

## A developer's own machine

A space on yaks.app runs sessions on a developer's own
[machine](../machine/README.md), with their own CLI and its own sign-in
(`yak start`, [@yaks/cli](../cli/README.md)). The space keeps the machine
(`machine{}` with its name as `doc{title}`) and a provider for each CLI it lends
(`provider{name: "claude on mbp", transport: "process", api: "claude",
machine}`).
A session is asked of one as of any provider; a request that names no model
leaves it to the CLI's own default.

The tools are called as the machine's owner:

- `machine_register {machine, clis}` registers the machine and its providers.
  The machine's eid is derived from its owner and its name, so a caller names
  only machines of their own.
- `machine_remove {machine}` removes the registration and its CLI providers,
  keeping past session transcripts.
- `session_take {machine}` answers the oldest session asked of the machine that
  has not run, or whose run ended and was asked to carry on, as a JSON code
  block (session, CLI, instruction, and model, effort and thread where set), and
  marks it taken (`process{command}`).
- `session_log {machine, session, lines, from, pid, exit}` reads the CLI's
  output lines into the transcript. With `exit`, it ends the run: the exit, an
  ending entry, and the report on the task.

`register()`, `take()` and `log()` in `@yaks/spawn/machines` are what the tools
call. The module reads no disk and starts no process, so a Worker imports it.

```ts
import { graph, identityEid, mint } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions } from '@yaks/session'
import { lent, log, machineOf, register, take } from '@yaks/spawn/machines'
import { spawnDoc } from '@yaks/spawn/vocab'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { line } from '@yaks/query'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  processDoc,
  fileDoc,
  machineDoc,
  spawnDoc,
], [edgeKeywords])
let g = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })

let person = mint(), task = mint(), session = mint()
let owner = { by: person }
await g.apply([
  { entity: { eid: person }, doc: { title: 'Ada' } },
  { entity: { eid: task }, task: {}, doc: { title: 'Fix the parser' } },
], { trusted: true })
await g.apply(register(person, 'mbp', ['claude']), { trusted: true })

// The rows `session_spawn` writes for a session on the machine's provider.
await g.apply([
  { entity: { eid: session }, session: {} },
  {
    entity: { eid: mint() },
    entry: { session },
    content: { body: 'Fix the parser.' },
    using: { provider: identityEid('provider', [lent('claude', 'mbp')]) },
  },
  { entity: { eid: task }, claim: { session } },
], { trusted: true })

let machine = machineOf(person, 'mbp')
let job = await take(g, machine, owner)
equal([job?.cli, job?.instruction], ['claude', 'Fix the parser.'])
equal(await take(g, machine, owner), undefined) // taken once

// What the CLI printed, and its exit code.
await log(g, machine, session, {
  lines: [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 'thread-1' }),
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Fixed the parser.' }] },
    }),
  ],
  exit: 0,
}, owner)

let [report] = await g.read(line`.comment.target=${task} *`)
let { body } = report.doc as { body: string }
equal(body.includes('Fixed the parser.'), true)
let [after] = await g.get([task])
equal(after.claim, undefined)
```

The **runner** (`@yaks/spawn/runner`) is the loop on the developer's machine. It
dials out to the space to take sessions and hand them back. `run()` takes the
space's tools, the child process and the checkout as functions; `launching` and
`checkouts` are the defaults that touch the machine. Each session runs in a
worktree of its own, cut from the checkout the runner was given, with the
space's MCP server attached. The server's token goes in the run's environment
(`Job.keys`), never on the command line. `runOne()` runs one session:

```ts
import { runOne } from '@yaks/spawn/runner'
import { equal } from '@yaks/testing'

let told: Record<string, unknown>[] = []
let ran: string[] = []
await runOne({
  machine: 'mbp',
  call: (tool, args) => {
    told.push({ tool, ...args })
    return Promise.resolve('')
  },
  checkout: (session) => Promise.resolve(`/srv/runs/${session}`),
  launch: (argv, { cwd }) => {
    ran = [argv[0], cwd]
    return Promise.resolve({
      pid: 42,
      lines: (async function* () {
        yield '{"type":"system","subtype":"init","session_id":"thread-1"}'
      })(),
      done: Promise.resolve(0),
    })
  },
}, { session: 'S1', name: 'S-1', cli: 'claude', instruction: 'Fix it.' })

equal(ran, ['claude', '/srv/runs/S1'])
equal(told.map((t) => [t.tool, t.pid, t.exit]), [
  ['session_log', 42, undefined],
  ['session_log', undefined, 0],
])
```

## Exports

| entry point            | what it exports                                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/spawn`          | the `claude`, `codex`, `grok`, `gemini` and `antigravity` adapters, the `adapters` table, their types, and `asked()`, `accountFor()`, `start()`, `follow()`, `resume()`, `takeUp()`, `down()` |
| `@yaks/spawn/vocab`    | `spawnDoc`, `docs`, `description`                                                                                                                                                             |
| `@yaks/spawn/effects`  | `effects`, `spawning()`                                                                                                                                                                       |
| `@yaks/spawn/service`  | `service`, `adopting()`: the duty that follows runs after a restart                                                                                                                           |
| `@yaks/spawn/tools`    | `runs()`                                                                                                                                                                                      |
| `@yaks/spawn/routes`   | `routes()`, `PATH` (`/session/spawn`), `SEND` (`/session/send`), `STOP` (`/session/stop`)                                                                                                     |
| `@yaks/spawn/remote`   | `spawnThere(fetch, asked)`, `tellThere(fetch, told, name?)`, `stopThere(fetch, session, name?)`: the asking end of those routes, and `Asked`, `Spawned`, `Telling`, `Stopping`                |
| `@yaks/spawn/machines` | the tools a developer's machine calls, and `register()`, `take()`, `log()`                                                                                                                    |
| `@yaks/spawn/runner`   | `run()`, `runOne()`, `launching`, `checkouts`                                                                                                                                                 |

## Limits

- The launcher requires Linux, `setsid` and a systemd user manager. The runner
  on a developer's machine needs neither.
- The package does not reap child processes.
- A provider reached over HTTP has no adapter: its sessions are run by the
  in-process [@yaks/session](../session/README.md#running-a-transcript) daemon.
- A Codex run cannot be `bare` (offered no tools).
