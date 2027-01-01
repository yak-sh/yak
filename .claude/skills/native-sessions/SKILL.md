---
name: native-sessions
description: >
  Use for native/graph-native/harness sessions, yak session new/send,
  provider-backed machines, S-id discovery, watching and waiting. These run
  @yaks/harness, as session_spawn's runs do. codex:codex-rescue runs an
  outside agent.
  Delegation briefs are agent-briefs.
---

# Native sessions

A native session is a transcript in the graph, run by our own agent loop
(@yaks/session `running`, lent its models and tools by @yaks/harness). A space's
Operator on yaks.app runs on the same loop. `yak session new` writes the
session and its first input, then only waits; the runner works the transcript
wherever the effects role is served
(packages/harness/runs.ts and effects.ts). Every model turn and tool call lands
as an entry, so the graph is the record of everything it did, and killing the
CLI that started it stops nothing.

Commands and files target workspaces, not a session's location. A session's
`home{workspace, cwd}` is a convenience default, not permissions. A workspace
records a directory on a real computer or sandbox; `machine{address}` records
only the real computer. A local root `yak session new` started inside a Git
checkout defaults to that checkout's local workspace: `workspace.root` is the
checkout root and `home.cwd` is the directory where the command was started,
including a subdirectory (packages/harness/workspace.ts `homeAt`). An explicit
`--workspace` overrides this default. This selection belongs to the local CLI;
a remote graph-only opening never borrows the server's current directory.

Outside a checkout, or for a graph-only opening with no selected workspace,
the first file or command call records a sandbox intention through the host's
explicitly configured adapter. Missing configuration refuses with a request to
select a workspace or provider; it never invents a process directory.

Its persona comes from graph context: `--work <task-or-project>` admits the
work's common persona and records its project; `--persona <id-or-name>` selects
an explicit persona. In browse, the chat on a persona's page starts one wearing
it on the harness's default model, and the runner admits the persona before its
first turn (packages/harness/effects.ts). A checkout can supply its projected instructions too.
Before each ask, an exact tool offer containing `skill_read` receives graph
skill titles and descriptions, scoped to the session's project repository when
known. `skill_read` loads the selected graph instructions. Neither discovery
nor loading scans files or provisions a machine. The persona skill mirror
synchronizes repository skill files separately (`{skills: true}`).

Ordinary file reads are not automatically model instructions; recorded prompt
snapshots keep their original content. A selected workspace admits its
ancestor AGENTS.md files at session opening (packages/harness/instructions.ts),
through Machine commands and reads. Missing instruction projections need graph
context from `--work` or `--persona`, rather than a silent empty persona.

Think of it as a colleague working in the next room whose every word is
written on the wall. You don't sit with it: you read the wall, slip it a note,
and wait for the work, not for the room to go quiet. And nobody stands at its
door to answer questions, so what it needs to decide on its own has to be in
the brief. `agent-briefs` is the larger pattern this one lives in: what any
brief carries, and how a report is read when it comes back.

## What it isn't

Where an agent runs is separate from how it was started. `yak session new`,
`session_spawn` on a task, heal's fixers, helpers and landers all run here.
Two things still run a model outside it:

- **`session_spawn` naming an outside agent's CLI** as its provider
  (`claude-code`, `codex-cli`, `grok`): that CLI's own agent loop, its output
  imported as a transcript (M-36709). Only when asked for by name.
- **The Codex plugin in Claude Code**: the `codex:codex-rescue` agent type,
  `/codex:rescue`, `codex:setup` and the plugin's other skills. They drive the
  Codex CLI from your conversation, outside the harness.

A native session, harness session or graph-native session is `yak session new`.

## Starting one

The MCP door is `session_new` with `prompt`, `work`, optional model selection
and `wait: false`. It returns the session immediately. `session_send` with
`session`, `text` and `wait: false` adds another input without waiting. A graph
opening names `workspace` explicitly when it needs one; only the local CLI
selects a checkout from its current directory.

The task is the spec (`agent-briefs`). Write the brief to a file in your
scratchpad, outside code you expect the session to commit. Pass it with
`--prompt @<scratchpad>/brief.md`; `@path` reads any argument's value from a file,
and `-` from stdin (packages/cli/args.ts `inflate`). Run the command in the
background because it returns only when the session settles:

```sh
yak session new --work T-<n> --prompt @<scratchpad>/brief.md \
  --tier strong --effort high
```

Starting the local command from a checkout selects that checkout. Code work
can instead name an existing workspace or use an explicitly configured sandbox
adapter. A sandbox's `from` is initial provenance, not a backup of later edits.
See packages/machine/README.md for execution and packages/sandbox/README.md for
provisioning. A missing or pending placement is not the graph host's disk.

```sh
yak session new --prompt @<scratchpad>/brief.md --workspace <workspace-id> --cwd <directory-in-that-filesystem> --tier strong --effort high
```

`--workspace` names a workspace record, not a path. An explicit workspace admits
its ancestor instruction files through its own commands and reads. Graph-only model openings require no workspace. When no checkout or explicit
workspace was selected, the first file or command call requires a configured
default sandbox adapter and records its pending intention.

Without model flags, the harness's default answers
(packages/session/default.ts): of the offerings its package row `routes`, the
pinned one, else the one whose plan has the most usage left (@yaks/model
`route`, over the `rate_limit` readings), else that row's `using`. The
session's first input records the choice and why as
`using{provider, model, why}`, and a session that names a model keeps it.
Work nobody waits on starts on an account 10 points or more under its weekly
pace, which leaves room for what a person asks for. `session_spawn` with
`force: true`, from a person or the operator's live session talking with one,
starts it now as realtime work, still never past a limit or into credits.
`model_pin` with a `model` pins the default to one routed model and
with `clear: true` resumes routing; a pin moves heal's fixers too.
`yak model list` is the configured
endpoint's catalogue; a one-line probe settles whether an unlisted name runs:
`yak session new "Reply with only: ok" --provider openai --model <name> --effort low`.

## Continuing a conversation on another model

`yak session send S-<n> '<text>' --provider <p> --model <m>` continues any
session's conversation on that model in place: a native one, or a Claude Code,
Codex, Grok or Antigravity transcript the graph imported, even while that
harness's process is still open. Taking over another harness's conversation
writes a note first naming what it ran on and the files it touched. A native
session whose plan runs out moves on to the next offering the default routes
by itself (packages/harness/README.md, "Tiers and the default model").

## What its brief adds

It finds its skills from their descriptions, so the brief needn't paste their
bodies or name their files. What it can't find anywhere is two things:

- **Nobody is at its prompt.** When something truly needs the owner (spending,
  an irreversible act, a preference he alone holds), it says so on the task and
  stops there rather than guessing or waiting. Everything else is its own to
  carry. A session told it may stop for the owner reaches for that door at the
  first hard thing: a failing check or a bug it found turns into "owner
  decision required", and every session waiting on it stalls. So the brief
  tells it that a bug it meets is its to fix, and that a check it was given is
  a check, not a gate the owner must waive.
- **How its children land**, when it may delegate. The harness gives it
  `spawn`, `fork` and `wait` tools (packages/harness/README.md, "Child
  sessions"). `spawn({task})` requests a separate sandbox intention.
  Prompt children and forks share the parent's workspace unless given `workspace`
  or `sandbox: {provider?, from?, image?}`. Children writing side by side usually
  want separate sandboxes (M-3715); the brief carries how their commits reach the
  graph and land. Dirty files are not initial sandbox provenance.

## While it runs

- **Its S-id.** The CLI prints only the final reply. `session_list` lists
  sessions, each with its status; once it claims the task, `graph_show` with `T-<n>` names it too. `graph_show` with `S-<n>` shows its home workspace,
  dispatch and parent. Its command directory may not be recorded until a
  provider lends the machine.
- **Watching**: `session_peek` with `S-<n>` shows its newest entries and status.
- **Saying more**: `session_send` with `wait: false` adds an input it reads on
  its next turn.
  When it's the owner's words, relay them verbatim.
- **A long session drifts.** What it reads most is its own output and its
  children's reports, and compaction keeps the newest lines verbatim, so any
  quirk in them compounds: by the end of a two-day run on T-65275 its comments
  ran words together and its children's did first. Give one session one slice
  of work. For the next slice, start a fresh session from a brief you write,
  saying what is true in your own words rather than quoting its reports,
  instead of sending more into the old one.
- **Waiting for the work, not the quiet.** `yak session new` and
  `session_wait` return when the session's own transcript settles
  (packages/session/status.ts reads its transcript, never its children's). A
  root that handed work to children and ended its turn reads `settled` while
  they work, and wakes when they report. Inside the harness, `wait` with
  `tasks` waits on the task. Elsewhere, wait on it, and on the session failing,
  as a background shell command:

  ```sh
  until yak graph query '(.entity.eid=T-<n> .task.status=done,cancelled) | (.entity.eid=S-<n> .session.status=failed,stopped) .count' | grep -q '"count":1'; do sleep 60; done
  ```

- **Stopping**: inside the harness, `stop({session})` stops a session, or every
  session at work on a task (`T-<n>`), with every helper and spawned run under
  it. Elsewhere, `session_stop` does the same. A native session reads `stopped` and admits no more model
  turns or tool calls; a step already in flight can finish recording its
  answer without reopening the transcript. No workspace is disposed when that step finishes. New input (`session_send`) resumes it.
- **Restarting**: `restart` is the agent's restart door. It waits for a new
  independent `yak-work@` worker and a new `yak-web@` web to be ready, then
  queues the old units' stops; it doesn't sit in a shell waiting for shutdown.
  A role already on this code is kept; `--replace yak-work` hands it over
  anyway. A hand `systemctl --user restart` leaves the role unserved.
  The web runs `yak serve --no-duties`, so web and session work are separate,
  and the new web shares the port with the old, so no request is refused. A
  draining worker takes no new step and lets its step in flight finish, a model
  request or a tool call that may run for minutes, and the journal says which
  runs it's waiting on (@yaks/process/wind, packages/cli/drain.ts). Its unit
  kills it after 15 minutes (`TimeoutStopSec`), and a second interrupt forces
  shutdown sooner; either may cut off a step or an external action, so it
  isn't lossless. An interrupted step is reported to the session
  (packages/session/react.ts).
- **Afterwards**, files and commands remain at their original workspace.
  Changing a session's default or stopping its transcript does not move files,
  stop processes or dispose resources. Process recovery follows
  `process.workspace`, never the caller's current default. Sandbox disposal is
  explicit; a released sandbox is not silently replaced on resume.

When this skill is wrong or missing something, fix it in the same change.
