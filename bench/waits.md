# Waiting-path inventory

A **waiting path** is an operation from a person's action to usable content or a
complete answer. The benchmark names below identify the boundary, not every
possible entity, query, account or third-party service.

| Surface / waiting path                              | Benchmark                                                                                    | Boundary                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| CLI startup/help                                    | `person-commands:cli/help`                                                                   | Spawn through complete output and exit                                    |
| CLI task list, graph show and graph query           | `person-commands:cli/*`                                                                      | Spawn through populated answer and exit over 2,000 tasks                  |
| CLI graph write                                     | `person-commands:cli/graph-apply`                                                            | Spawn through committed write and exit                                    |
| UserPromptSubmit hook                               | `person-commands`                                                                            | Actual hook response over a one-MiB transcript, including process startup |
| Box connector graph read/write                      | `person-commands`                                                                            | Actual MCP HTTP request through serialized answer / saved write           |
| Managed worker pressure                             | `worker-health:workers/cpu`                                                                  | CPU of all active worker cgroups, including threads and children          |
| Browser local-cache update and rendering input      | `web-client`, `client-frame`, `client-rules`                                                 | Cache folds, frame/part reads, rule keystrokes                            |
| Session status lookup                               | `session-status`                                                                             | Identity and query lookup beside 2,700 calls                              |
| Native session start, transcript, switch and stream | `harness-startup`, `harness-switch`, `harness-window`, `harness-streaming`, `harness-worker` | Open/resume/mount/paint, streaming writes and event-loop delay            |
| Graph storage and write throughput                  | `throughput`, `graph-activity`, `relay-admission`                                            | Seeded reads/writes/admission, SQL statements and recording overhead      |
| App and platform deployment                         | `app-deploy`, `deploy`                                                                       | Deployment timing records; platform deployment is measured where it runs  |
| Test/check commands                                 | `suite-*`                                                                                    | Command wall/control ratio, measured where commands run                   |

Chrome is removed from this box. The `pages`, `page-content` and `inbox-content`
suites and all Chrome paint measurements are removed. Page behavior runs in
process on a linkedom document in Deno; terminal paint uses @yaks/tui's `lay`.
No monitored suite starts a separate server process, so `operation-lifecycle`,
`terminal-interactions` and the tmux figures of `person-commands` are removed.
`box.ts` remains a manual investigation requiring a snapshot/config, outside the
unattended command regression monitor.

## CLI, connector, hook and terminal operation families

`operation-commands` measures separate CLI process and MCP HTTP answers for
`graph-schema`, `task-new`, `task-update`, `decision-new`, `decision-answer`,
`comment-new`, `history`, `board-check`, `project-check`, `claim`, `topic-new`,
`topic-find`, `persona-read`, `memory-save`, `memory-recall`, `archetype-check`,
`storage-check` and `effect-check`: 38 independent figures. Claim take and claim
release have separate figures. Each operation checks populated output or its
committed effect; a successful empty answer is not a stand-in for a write or a
populated list.

The other operation suites run one process each: no listener, no child process,
no request that leaves. A `connector/` figure is an MCP request answered by the
host's own HTTP handler, so it has no socket in it; a `runner/` figure is a tool
no connector offers, run by the host's tool runner, so it has no `yak` start in
it (`person-commands` and `operation-commands` time that). `handler/` and
`host/` figures call the code behind a command with its far side stood in for.
Each figure is the median CPU of a few calls after three untimed ones, and each
call's answer or saved row is checked outside the timing.

| Suite                  | Figures                                                                                                                                                                                                                                                           | What stands in                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `operation-records`    | search; design new/decide; effect retry/drop; memory source/around/target/thread/session; connection need/list; mail show/reply/send/check; persona sync and its check; visualize anatomy/activity; vector check; builder build/supply/choose; cites check/verify | Mail goes to the stash; a build is planned only  |
| `operation-sessions`   | session list/peek/wait/brief/check/spawn/stop/new/send/cache/listen; model list                                                                                                                                                                                   | A model that answers at once; a canned catalogue |
| `operation-boundaries` | code sync; admin fee; serve ready                                                                                                                                                                                                                                 | Canned `git`, `deno doc`, yaks.app               |

`hook-waits` measures the SessionStart, SubagentStart, SessionEnd and
PostToolUse HTTP handlers in process, without a listener or child process. These
figures exclude shell/curl transport and are checked against the older
installed-hook ceilings; they do not measure the same end-to-end boundary as
those baselines. Starts return held-work context, SessionEnd releases a claim, a
main-thread HTTP hook delivers and marks pending bus work, and a subagent HTTP
hook leaves that work pending. UserPromptSubmit remains measured by
`person-commands`. There is no installed Stop or PreCompact hook to time. Each
round takes eight samples of each hook (`SAMPLES` in hook-waits.ts).

```sh
deno run -A bench/run.ts accept operation-records
deno run -A bench/run.ts check hook-waits
```

These suites each have a half-hour monitor entry. The hourly shell dispatch
reads `HOURLY` from `monitor.ts`, so adding a suite there also schedules it
rather than leaving a second hard-coded list behind.

### What these figures are not

- `code sync` times the box's deciding and graph writes, never Git or
  `deno doc`.
- `land` and `restart` have no figure: their time is Git, a push and units
  starting, and against stand-ins what is left is microseconds. A real
  `yak land` over a second is reported (packages/cli/slow.ts); `yak restart`
  only queues its handover, which nothing here times.
- `cites check` and `cites verify` are of cited records; a cited file also asks
  Git.
- `admin fee` stands for the account lookup and request the admin tools share.
  The other admin tools are not timed.
- `serve ready` composes a host and answers one request with modules already
  loaded and no page: not a process or a script bundle starting.
- A model, a catalogue, mail delivery, OAuth, payment and deployment take as
  long as their service does; none is called.

[operation-inventory.ts](operation-inventory.ts) lists the declared tools and
which have a figure, without opening a graph:

```sh
deno run -A bench/operation-inventory.ts ~/.yak/yak.json
```

## Boundaries and exclusions

Terminal, CLI writes, connector writes and platform pages use isolated graphs,
accounts and processes and delete their scratch data after each collection.
Platform waits use the production kernel with local bindings: they do not claim
to measure Cloudflare routing, cold Durable Objects, external OAuth or arbitrary
app JavaScript. Provider generation, payment checkout and deployment include
external waits and have their own tests/records; a local kernel number is not
those waits.

The half-hour monitor measures each user-facing suite beside the code its
baseline was banked at ([README](README.md#the-monitor)). A check is bounded at
an hour, so a hang cannot hide later suites; a run past that cap tells nothing
and reports nothing.

External provider latency and remote Cloudflare timings remain outside these
fixture measurements. CLI results do not stand in for platform coverage.
