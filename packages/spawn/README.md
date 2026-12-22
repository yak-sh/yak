# @yaks/spawn

`@yaks/spawn` starts an agent on a task. Where the agent runs is separate from
how it was started: every spawn runs in the native harness (@yaks/harness), with
its pruning, session context and graph transcript, on whichever Claude or Codex
subscription has room. Only a spawn that names an outside agent's command line
runs that CLI as a detached process, its JSON-lines output imported into an
`@yaks/session` transcript.

```sh
deno add jsr:@yaks/spawn
```

The package defines no process or transcript components. Sessions and entries
come from `@yaks/session`; `process` and `exit` come from `@yaks/process`;
`provider`, `model`, and `using` come from `@yaks/model`. Its vocabulary
document declares the `session spawn`, `session wait`, and `session peek` tools.

## Starting an agent

The task body is the agent's spec. Create it, optionally edit it, and spawn:

```sh
yak task new "Fix the parser" --body @brief.md
yak task update T-123 --body @revised-brief.md
yak session spawn T-123 --tier strong --effort high
```

Without a provider or model override, spawn picks the newest model of the tier
on a verified Claude or Codex subscription: the one furthest under its weekly
pace; only realtime work (`using{realtime}`) starts on one over pace, and
`force` (`yak session spawn T-… --force`) marks a spawn realtime, for a person
waiting on it. Nothing automatic starts over pace: heal's fixers, landers,
helpers and wakes wait for an account under it. Pace decides where work starts:
a request already running may tip a few points over pace on its account to
finish, and its meter line tells it so, never on the operator's account (the one
a person's live session runs on). A fork or a resume of a session is new work,
routed by pace like a new start. The session is native (`native{}`): the harness
reaches Claude's subscription through `claude -p` per step (@yaks/claude) and
Codex's through the ChatGPT backend signed in with the account's `auth.json`
(@yaks/openai, provider `codex`). A provider is how a model is reached, one row
among many. Naming `claude`, `codex` or any provider the harness serves runs
natively on it. Naming an outside agent's command line runs that CLI in place of
the harness: a process provider that names the CLI it speaks
(`provider{transport: process, api}`), such as `claude-code`, `codex-cli`,
`grok`, `gemini` or `antigravity`
(`yak session spawn T-1 --provider codex-cli`).

A native run claims the task, so the harness cuts it its own worktree (@yaks/cli
`resolveHome`) and opens it wearing the persona of the task's project. It is no
harness child of whoever started it: when its turn ends, the session runner
publishes its report as a comment on the task and a knock to its starter
(@yaks/session `finished`), as a CLI run's exit does, so a Claude Code locus
that started it hears it through `yak session listen` like any other run. Use
`--work design` for design, planning, strategy, UI, and prose. It selects
Claude, with Opus available when Fable's weekly cap is full. A request with a
named provider or model remains an explicit selection. Spawn takes the claim
atomically and includes the task body in the request. With `worktrees`
configured, each run has its own branch off main, in a checkout made from a
spare cut ahead of time (@yaks/git/host `keepSpare`), so a run starts about a
second after it is asked rather than after a whole checkout and install; each
launch cuts the next spare. Its final report becomes a comment on the task and a
knock to the spawning session (or, once that is over, the nearest session up its
line that can hear), delivered whole through the session bus that
`yak session listen` reads: one knock for the run's work on the task. A
provider's subagents run in its process and stop when it ends. A claude run
waits on its background agents after its last turn, with no time limit, so they
finish and report; a run stopped or crashed still takes them down, so the report
names each subagent whose transcript never settled, whatever the run's last
words said. Dirty or unlanded work is kept; landed checkouts and their branches
are removed after the run ends. A run directory whose Git metadata was lost
moves to private filesystem trash, keeping its original path and bytes
recoverable. Bare run directories move to trash when replaced or ended.

Write a session and its first input in one transaction. A **bundle** is one
entity's components as a JSON object, and a **batch** is a list of bundles
applied in one transaction.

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

The effect pool starts runs one at a time, by the priority of the task each
session claims (`filed.priority`, lower first), then in request order; a start
with no prioritized task goes after. The head start holds its place while it
checks machine room (@yaks/machine/room, `Opts.admit`) and while its process
launches. The check includes the memory limits and pressure of the application's
systemd slice and its parents. A start reserves memory while its process grows.
If another start needs more room, it waits 15 seconds before checking again, and
a start whose task is more urgent goes before it. `session_list` shows the room
reading for the queued sessions on its page.

The `@yaks/spawn/effects` handlers run after the batch commits. They read the
CLI the provider speaks (`provider.api`, else its `name`), select the matching
`claude`, `codex`, `grok`, `gemini` or `antigravity` adapter, validate the
requested effort against the model, and start the command: the adapter's own
program, or the one the row names in `provider.command`. The selected model is
recorded on the request before launch and passed explicitly to the CLI,
including on resumed runs. Claude's transcript also records the release that
answered; Codex's JSON output never says which model answered. Grok (xAI's Grok
Build, `grok -p --output-format streaming-messages-json`) prints Claude Code's
stream-json format, read by @yaks/session `grokStream` (a shell call's result as
the text the model saw), and signs in with its own account (`GROK_HOME`), a Grok
subscription (`grok login --device-auth`) or an API key. Gemini CLI
(`gemini --output-format stream-json`) and Antigravity CLI
(`agy --print --output-format stream-json`) sign in with a Google account each
keeps cached in `~/.gemini`, or a Gemini API key; neither has a flag for
instructions of its own, so the persona heads the prompt. Each prints its reply
in fragments, which the importer joins into one entry (@yaks/session
`Said.part`). Providers handled over HTTP have no command adapter and remain the
responsibility of the in-process `@yaks/session` daemon.

Work can name a **tier** (`model.grade`: `small`, `mid`, `strong`, `frontier`)
with `yak session spawn T-1 --tier frontier`. Without one, the kind of work
(`--work`) says it: `design` (design, planning, strategy, UI and prose a person
reads) asks `frontier`, and `code`, the default, asks `strong`. The run gets the
newest model of that grade its provider serves, the one whose `serves` edge is
newest (@yaks/model/route `newest`), so a new model takes its grade by its row.
A provider that grades none of its models runs its own `using{model}`. Omit the
provider and the spawn is routed across the providers that take the work
(`provider.work`; one naming none takes every kind) and serve a model of the
grade, to the account with the most room. `--model` names one model and
overrides the tier. Older callers can still pass `--grade`.

A CLI signs in with an **account**, an `account{home, provider}` row naming its
config directory (`~/.claude`, `~/.claude-teams-bob`); a second account is one
more row. A request names one in `using{account}`
(`yak session spawn T-1
--provider claude --account .claude-teams-bob`). One
that names none is given an offered account for its CLI. Omit the provider to
choose across local CLI accounts, including the box's existing Codex login. The
picker combines weekly pace, five-hour usage, and the number of running or
queued sessions assigned to each account
(`rate_limit{account, window,
used, resets}`, @yaks/model `freest`). The picker
reads both Claude windows from the cache that `claude-budget` uses and weighs
the newest readings. A fresh or unread window counts as unused. The picker skips
spent accounts and reports when none has room. The launcher checks that the
selected account still has room before starting. An account a person's live
session runs on (`session{operator}` not `ended`, whose transcript file sits in
its directory) is left to them while another account has room, over its pace or
not. The picker is @yaks/session/accounts, and native sessions take their
accounts from it too. The choice is recorded on the request, so every later run
of the session carries on its thread in the same account while it has room; a
session resumed once that account's plan is spent goes on in another with room,
its thread moved there. A run its plan's limit ends moves instead, where another
offered account has room: its thread moves to that account's transcripts
(@yaks/session `moveThread`), the request names the new account, and a request
telling it to carry on starts its next run there, on the same thread and in the
same checkout. The run is started with that account's variable
(`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`), and without it for the CLI's
default directory, which Claude Code reads its `~/.claude.json` beside. A Claude
account whose row names a long-lived token (`account{token}`, a connection in
the host's vault) signs in with it as `CLAUDE_CODE_OAUTH_TOKEN`; without one the
run uses the login the directory keeps. A token the server inherited never
reaches a run, since it would bill its own account whichever one was chosen. A
provider that offers no account runs on the server's own environment, except
Claude and Grok, which start nothing without an offered account and say so as a
spent plan does. A request naming an account since withdrawn
(`account{offered: false}`) is given another, its thread moved there. The
operator's own `~/.claude` is withdrawn so: reserving an account for a person is
that one write. An account whose plan ends, such as a subscription taken for a
trial, carries `account{expires}`: from then on no run is given it, so its
provider starts nothing more.

The process is stored on the session entity. It runs through `@yaks/process` in
a detached systemd user scope, so it can outlive the process that opened the
graph. That graph-opening process is the **host**. The host that stays up holds
the `@yaks/spawn/service` duty under the `@yaks/spawn` lease, renewed for as
long as it runs, and resumes monitoring active runs, so no two hosts import the
same logs. It also takes up a run that is over but whose transcript never ended
(its log was left unread partway), and reads it to its end. A one-shot command
adopts no run: its tails would outlive the lease it gives back when it closes.
Start effects await recording the child process; log following runs in the
background, with failures sent to the configured `report` callback, which a host
points at its tracker.

A run's `process{watcher}` is the process that took the session for it and reads
it. The duty looks again every 30 seconds (`takeUp()`): a run whose watcher is
over, or leaving (alive, but no longer working the effects, so its tails have
stopped), becomes the duty's to read; a start whose watcher ended before it
launched (a restart that lands between the take and the launch) is started
again, given what the session was told, and reported. A session whose provider
never began a thread starts its next run as a first run, given everything it was
told.

<a id="how-the-child-process-is-started"></a>

The package does not reap child processes.

## Logs and transcript storage

<a id="the-log-file-and-the-transcript"></a>

Standard output is stored in the process directory as `<session-eid>.out`, and
`@yaks/session`'s importer reads it into the transcript: each recognized line
becomes entries with `lines{file, start}` (@yaks/file), tool calls and their
results included. The file's `transcript.consumed` (@yaks/session) is the
durable read position, so monitoring resumes after a restart where it stopped. A
pass that fails (a store locked past its busy timeout) is reported, and the next
takes the log up where the transcript stands. Unrecognized and invalid JSON
lines remain in the file and are not entries.

After process exit and final log import, the follower appends its own `stop`
entry as a final import receipt, even if the provider already printed a stop. A
nonzero exit is recorded with that entry, its text naming the cause: the exit
code or the signal it names, the machine restarting under it, a wrapper killed
before it wrote a code, or one that never reported a pid, then the last line the
provider wrote on stderr. A run nobody asked to stop that ends any way but
cleanly is reported. One whose provider could not reach its API (`server_error`:
a 5xx, or no DNS yet at boot) gets one retry. When the machine restarts under a
run (`exit{reason: 'reboot'}`), the final import receipt carries
`interrupted{code: 'restart'}` and the same write queues its continuation.
Another reboot interrupts and resumes that attempt in the same way.

<a id="carrying-on"></a>

A request written after a run ended (an input carrying `using`) starts the next
run on the provider's own thread (`claude --resume`, `codex exec resume`, named
by the `session.id` the provider gave), given everything said to the session
since its last run. A request written while a run is going starts the next run
when that one ends. A run that ends cleanly while the task it holds waits on a
dependency is **parked**: it keeps its claim, its checkout and its log, and the
dependency finishing asks for its next run through `@yaks/session`'s
`session_wake`; a dependency that finished while it ran is told as it ends. A
run parked on a dependency assigned to a person (a sign-in, a decision) knocks
whoever started it at once, naming the ask, as its ending would, so the person
hears of it in the conversation instead of finding it on their board later.
`session_spawn` on a task such a run is parked on, or whose run a wake has asked
for or started (even with its claim let go since), starts nothing: that run gets
the instruction on its own provider, and the answer says so. A peek or wait at a
parked run says it is parked and on what. Every other run's files are taken back
when it ends, and its checkout once its work is landed. Writing `stop` on the
session entity requests termination: SIGTERM to the process group, then SIGKILL
after the configured grace period. A `stop` on an entry only ends the
transcript.

<a id="stopping-a-run"></a>

A provider's tool calls arrive held by the session (`execution{state, by}`):
they already ran in the agent process, and the host's tool runner leaves a call
somebody else holds alone.

<a id="what-an-adapter-is"></a>

An adapter contains a CLI's command line and the `@yaks/session` reader that
says what each output line means. Providers and the models they serve remain
graph entities, so adding a model does not require a package release. The plan
limits a run's stream reports are kept as readings of the provider row that ran,
whichever CLI it speaks, and a limit on one model as the reading of the model
the stream says answers it.

<a id="the-stand-in"></a>

## The stand-in provider

`standin.ts` is a program that takes claude's command line, prints a recorded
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
the ending) and spends nothing, so a change to how a run ends is seen live
without waiting for a plan to run out. `recorded` marks the row as playing
recordings: its ending is written on the session as any run's is, and no failure
is reported to the tracker, since the run ended as it was chosen to; and the
plan readings in its stream are kept of no plan, since a recording read none.
The package's tests ask for the same rows, over a launch that plays the program
in place, unmarked where a test checks what a claude run's ending tells.

An adapter also names the instruction file its provider reads at the root of its
checkout (`CLAUDE.md`, `AGENTS.md`). Before launching, `start` reads that file
in the run's checkout and asks `@yaks/persona`'s `owed` what the run is still
owed of the persona its repository carries. A persona the file does not already
say goes to the provider through its own flag (claude's
`--append-system-prompt`, codex's `developer_instructions`), and is snapshotted
into the transcript as a `prompt` entry (`@yaks/context`). Codex is also told to
read `AGENTS.md` whole, since by default it reads only the first 32 KiB.

## CLI and tool use

<a id="the-session-tools"></a>

```sh
yak session spawn T-37667 --provider claude --model opus --effort high --wait
yak session spawn T-37667 --provider claude --persona N-15
yak session stop S-4211
yak session wait S-4211 --timeout 45m
yak session peek S-4211 -n 20
```

The MCP names are `session_spawn`, `session_stop`, `session_wait`, and
`session_peek`. `spawn` creates the session, first entry, and claim on the task.
It calls `graph.apply()` itself because the post-commit effect must start the
process before `--wait` can monitor it. `wait` polls the graph. A requested
managed run ends after both process exit and final log import, even if its
provider already printed a `stop`; a session without a process ends when its
transcript reaches `stopped` or `failed`. It reports the brief and exit code,
and reaching its timeout leaves the run active. `stop` writes a stop entry for a
native transcript, or a stop request on a managed session entity; the process
receives SIGTERM, then SIGKILL if it stays up. `peek` renders recent entries
from the graph.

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
checkout.

`mcp` names the MCP servers each run is connected to, by name to URL. The launch
configures each one through the provider's own flags (claude's `--mcp-config`,
codex's `-c mcp_servers={…}`), replacing a server of that name in the person's
own config, and with an `x-via` header naming the run's session. The door
resolves that header (@yaks/session `authenticate`), so what the agent writes is
stamped `by` its actor and `via` its session from its first call, with nothing
asked of the agent. Grok, Gemini CLI and Antigravity CLI have no flag for a
run's servers: each connects the ones its configuration names (Claude Code's
`~/.claude.json` for grok, `~/.gemini/settings.json` for gemini,
`~/.gemini/config/mcp_config.json` for agy, where the box's `tasks` server is
`yak mcp`, told the session by `TASKS_SESSION`), and refuses a run asked to
connect a remote server or go without one.

`without` names the MCP servers of a provider's own configuration its runs go
without, by the provider's name and then the names that provider lists them
under (`claude mcp list`, `codex mcp list`). A provider's CLI connects every
server its configuration and its account name, and each one's tools cost every
run context whether it calls them or not. Claude is given the names as settings
for the run (`--settings` with `deniedMcpServers`) and never connects them, so
neither their tools nor their instructions reach the model. Codex is given each
as `enabled = false` in the same `-c mcp_servers={…}` table, which must name a
server its config has. Codex splits a `-c` key at its dots and never reads it as
TOML, so a server is always named as a key of that one inline table: a quoted
name in the key path would configure a separate server, quotes and all. The
person's own sessions and configuration are untouched.

Effects also accept process-file `dir`, polling interval `poll`, and kill
`grace`. Tools accept `poll`, a human-readable default `timeout` such as `45m`,
and the number of `lines` shown by `peek`.

Custom adapters are functions and cannot be represented in JSON configuration:

```ts ignore
import { adapters } from '@yaks/spawn'
import { spawning } from '@yaks/spawn/effects'
import { adopting } from '@yaks/spawn/service'

export const effects = spawning({ adapters: { ...adapters, mine } })
export const service = adopting({ adapters: { ...adapters, mine } })
```

## Asked by another host

`@yaks/spawn/routes` answers `POST /session/spawn` on a host that serves `web`:
another host's brief (`{brief, title?, model?}`) filed as a task (`task_new`)
and an agent started on it (`session_spawn`), both called as whoever the host
says is asking, and answered at once with `{task, session, names}`. The provider
is the config's `provider`, by name (default `claude`). A request the host names
nobody for is refused. Through a tunnel the caller is the persona its config
names, through the session standing for the caller's conversation
(@yaks/tunnel/routes), so the run's report knocks that session, about the task,
and the tunnel tells the conversation (@yaks/tunnel/effects).

`POST /session/stop` with `{session}` stops a run the caller asked for: one
whose session was started through the same session the request comes through
(`spawned.parent`, the standing session through a tunnel). It calls
`session_stop` as the caller and answers `{session}`; any other session is
missing (404).

The routes say nothing of who may ask; a machine opens them the way it opens any
path:

```jsonc
{
  "use": "@yaks/tunnel",
  "with": {
    "callers": {
      "operator": {
        "routes": ["/mcp", "/session/spawn", "/session/stop"],
        "persona": "N-32"
      }
    }
  }
}
```

## A developer's own machine

A space on yaks.app runs sessions on a developer's own machine, with their own
CLI and its own sign-in (`yak start`, @yaks/cli). The space keeps the machine
(`machine{}` with its name as `doc{title}`) and a provider for each CLI it
lends:
`provider{name: "claude on mbp", transport: "process", api: "claude",
machine}`.
A session asked of one is what `session_spawn` writes for any provider. A
request that names no model leaves it to the CLI's own default.

These tools are called as the machine's owner. The runner (`@yaks/spawn/runner`)
dials out to the space to take sessions and hand them back.

- `machine_register {machine, clis}` registers the machine and its providers.
  The machine's eid is derived from its owner and its name, so a caller names
  only machines of their own.
- `machine_remove {machine}` removes the named registration and its CLI
  providers, keeping past session transcripts.
- `session_take {machine}` answers the oldest session asked of the machine that
  has not run, or whose run ended and was asked to carry on, as a JSON code
  block, which a store keeps literal for its reader, eids and all: the session,
  the CLI, the instruction, and the model, effort and thread where set. It marks
  the session taken (`process{command}`).
- `session_log {machine, session, lines, from, pid, exit}` reads the CLI's
  output lines into the transcript as the importer reads a log (@yaks/session
  `imported`), without a file. With `exit`, it ends the run as a host that runs
  the CLI itself does: the exit, an ending entry after the request it answered,
  and the report on the task (./completion.ts).

The runner runs each session in a worktree of its own, cut from the checkout it
was given, with the space's MCP server attached. The server's token goes in the
run's environment (`Job.keys`): claude's `--mcp-config` names it as `${VAR}` in
the authorization header, and codex as `bearer_token_env_var`. `run()` takes the
space's tools, the child process and the checkout as functions; `launching` and
`checkouts` are the defaults that touch the machine. `@yaks/spawn/machines`
reads no disk and starts no process, so yaks.app imports it, and
`@yaks/spawn/tools` loads the disk only where a box reads one.

## Exports

The main module exports the built-in `claude`, `codex` and `grok` adapters, the
`adapters` table, adapter types, and the lower-level `asked()`, `accountFor()`,
`follow()`, `start()`, `resume()`, `takeUp()`, and `down()` functions.
Additional entry points are:

- `@yaks/spawn/vocab`: `spawnDoc` and `docs`;
- `@yaks/spawn/effects`: `effects`, `spawning()`, and effect configuration;
- `@yaks/spawn/service`: `service` and `adopting()`, the duty that resumes runs
  after a restart;
- `@yaks/spawn/tools`: `runs()`, duration parsing, and brief formatting;
- `@yaks/spawn/routes`: `routes()`, `PATH` (`/session/spawn`) and `STOP`
  (`/session/stop`);
- `@yaks/spawn/over`: `over()`, whether a session's run is over, read from the
  graph alone, so a Worker can import it;
- `@yaks/spawn/machines`: the tools a developer's machine calls, and
  `register()`, `take()` and `log()` behind them;
- `@yaks/spawn/runner`: `run()`, the loop on that machine, with `launching` and
  `checkouts`.

The launcher requires Linux, `setsid`, and a systemd user manager. The runner on
a developer's machine needs neither.
