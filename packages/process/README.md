# @yaks/process

`@yaks/process` starts, adopts, monitors, stops, and supervises operating-system
processes while recording their state in a graph.

```sh
deno add jsr:@yaks/process
```

## Terms

A [bundle](../graph/README.md#data-model) is one entity's components as a JSON
object, and a batch is a list of bundles committed in one transaction. The
[host](../host/README.md#terms) is the process that opened the graph.

- A **service** is a program that should be running, as data: an entity wearing
  `service`.
- A **run** is one attempt at a process this package launched: its eid, pid and
  `done`, which settles with the exit code (`Run`).
- A **pass** is one round of `supervise`: it compares the services with the
  processes and starts or stops what differs.
- A **hold** is something that keeps a process open while it winds down, with
  what it does when interrupted.

## Stored components

<a id="the-components"></a>

This package defines:

| Component                                  | Meaning                        |
| ------------------------------------------ | ------------------------------ |
| `service{command, cwd, restart, attempts}` | a program that should run      |
| `stack{kind, name}`                        | a child stack a service runs   |
| `process{pid, command, cwd}`               | a tracked running process      |
| `runtime{name, version, os}`               | what a process of ours runs on |
| `exit{code, oom, reason}`                  | the observed end of a process  |

A process that opens a graph writes its own row when it starts (`started()`),
with `runtime` beside `process`: `deno`, its version, and the operating system
and its release (`linux 6.8.0-45-generic`).

An adopted process may contain only `pid`; `command` and `cwd` are recorded for
processes launched by this package. A missing `exit` means the process is still
considered active. On a supervised entity, starting the next attempt removes the
previous `exit` in the same transaction. An unsupervised process retains its
`exit`; launching it again creates a new entity.

`service.restart` accepts `never`, `on-failure`, or `always`, and defaults to
`never`. To stop a service, add the `stop` marker from `@yaks/session` to the
same entity.

The graph stores process state, never output. What a process prints stays in its
stdout and stderr files: `await tail(eid, n)` reads their last lines, and
`await clean(eid)` moves a finished run's files into private `.trash/` beside
them once its reader is done with them, and `sweep(age, opts, store)` cleans
files with a launch marker and a complete exit code older than `age`
milliseconds. With a store, it preserves sessions, services and processes whose
exit is not recorded. Machines pass their store and share one sweep per
process-file directory at most once an hour, with no overlapping sweeps. A
service's output files are its log, appended to across attempts. Supervisor
files are stored under `opts.dir`, then `$PROCESS_DIR`, then
`$TASKS_HOME/processes`, then `~/.tasks/processes`. For tests, set `TASKS_HOME`
instead of changing `HOME` so Deno can reuse its module cache. This changes
supervisor file locations, not the child environment.

On Linux, if the wrapper cannot write the exit record beside the logs, it writes
the provider's exit code and the failed write's reason to the systemd user
manager's runtime filesystem. A replacement watcher can recover that record. The
watcher retries a graph write that runs out of disk space.

## Launching and adopting processes

<a id="the-process-you-are-in"></a>
<a id="four-entry-points-one-loop"></a>

Given an application graph loaded with the process vocabulary (the example
starts a process under systemd, so it is not run as a test):

```ts ignore
import { adopt, launch, store, watch } from '@yaks/process'

const processes = store(graph)
const run = await launch(processes, {
  command: 'sh',
  args: ['-c', 'echo hi'],
})
const code = await run.done

// Replace 4242 with the PID of an existing process to monitor.
await adopt(processes, 4242)
await watch(processes)
```

`launch()` records the process, writes stdout and stderr to files, and returns
`{ eid, pid, done }`. `adopt()` monitors a process that this package did not
start. `watch()` resumes monitoring every stored process without an `exit`.
`vanished()` finds the rows without an `exit` whose pid is gone from this
machine and that this package did not launch: a process that ended without
writing its own ending, for whoever cleans up after it. `gone()` asks whether
one process is over: its row records an `exit`, or it is among the vanished.
`launch()` passes only the environment supplied in its specification.

Launched processes run through a short-lived launcher and a wrapper in a session
and process group of its own. The wrapper writes a pidfile and an exit-code
file, which on Linux also counts the processes the kernel's OOM killer ended in
the run's control group (`exit.oom`); the launch writes a start file. The
pidfile contains the wrapper's process-group ID and the child's PID. Monitoring
uses signals and the files because the tracked program is not a direct child;
this package does not call `waitpid` or reap children. This allows a child to
outlive the process that opened the graph and be monitored again after restart.
A run launched before the machine last started went with that restart: `watch`
follows none of its pids, which may name other processes now, and records
`exit{reason: 'reboot'}` with no code. On Linux, a transient service tracks the
wrapper's lifetime. When it exits, systemd stops every remaining process in that
service, including fixtures started with `setsid` or `nohup`, with two seconds
to drain before SIGKILL. Independently managed launches have their own services
and survive that cleanup.

Only the detaching differs by operating system:

| OS    | Detached by                                         | Needs                              |
| ----- | --------------------------------------------------- | ---------------------------------- |
| Linux | `systemd-run --user`, then `setsid`                 | util-linux, a systemd user manager |
| macOS | perl's `setsid()`; launchd stops only a job's group | `/usr/bin/perl`                    |

Any other OS is refused at launch. `opts.os` picks another OS's launcher, which
is how a Linux machine tests the macOS one.

`started()` returns the bundle that records the host's process entity, named by
the command a person ran (`yak task new Buy the cake`, which is also how it
reads wherever it is named, ./views.ts), `ended()` records its exit, and
`selfEid()` returns the stable in-memory entity ID for that host run. The host
can sign writes with this entity, so `created.by` identifies the specific
program run that wrote a row. A host's row also says which roles it serves
(`process.roles`, from @yaks/cli `compose`): `graph`, `web`, `effects`, or a
plugin's service by its name.

A Worker thread that opens a graph is a host of its own, with its own row in the
pid it runs in. The pid lives on after the thread, so its `exit` is what
`gone()` reads: a process that ends its thread where it stands names it first
with `become(eid)`, and writes that `exit` for it.

```ts
import { equal } from '@yaks/testing'
import { ended, started } from '@yaks/process'
import * as system from '@yaks/process/system'

let beginning = started()
let ending = ended(0)
equal(ending.entity, beginning.entity)
// The command is the program and its arguments; under `deno run`, the program
// is the script, so `deno run -A yak.ts task new` is `yak task new`.
let script = system.mainModule.split('/').pop()!.replace(/\.[cm]?[jt]sx?$/, '')
equal(beginning.process, {
  pid: system.pid,
  command: [script, ...system.args].join(' '),
  cwd: system.cwd(),
})
equal(beginning.runtime, {
  name: system.runtimeName,
  version: system.runtimeVersion,
  os: `${system.os} ${system.osRelease()}`,
})
equal(ending.exit, { code: 0 })

// The host records these bundles in its graph:
// await g.apply([beginning])
// on shutdown:
// await g.apply([ending])
```

## Supervision

`supervise(store, options)` returns a function that runs one pass. Call it from
the host's timer: `setInterval(supervise(store(graph)), 2000)`. A pass answers
the runs it started. This one refuses the only service, so it starts nothing:

```ts
import { graph } from '@yaks/graph'
import { modelDoc } from '@yaks/model'
import { processDoc, processes, store, supervise } from '@yaks/process'
import { ram } from '@yaks/ram'
import { sessionDoc } from '@yaks/session'
import { equal } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

// `stop` is @yaks/session's component, so its vocabulary loads too.
let vocab = loadVocab([processDoc, sessionDoc, toolsDoc, modelDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [processes()] })
await g.apply([{
  entity: { eid: 's' },
  service: { command: 'deno run -A effects.ts', restart: 'always' },
}])
let pass = supervise(store(g), {
  refuse: (command) => command.includes('effects.ts'),
})
equal(await pass(), [])
equal((await g.read('.process')).length, 0)
```

Each pass starts services without a process, restarts eligible exited services
with exponential backoff capped by the configured `ceiling`, stops entities
marked `stop`, and stops processes whose service entity was deleted. Monitoring
code writes `exit`; the supervisor does not infer an exit from missing in-memory
state. The `refuse` option prevents specified commands from being supervised and
always refuses the supervisor's own command.

`Store` is the minimal persistence interface used by launch and supervision:
`apply()` writes a batch, `get()` reads given rows, `running()` reads processes
without an exit, and `services()` reads service entities. `store(graph)`
implements it with graph reads.

## Child stacks

Where a config has `stacks`, the graph facet lends the children named `process`
([@yaks/host](../host/README.md#child-stacks)): each child is a process of this
computer, running `yak serve` on its kind's config and a Unix socket.

```json
{ "use": "@yaks/process", "with": { "idle": 300000 } }
```

The first request starts a child, and requests that arrive meanwhile wait for
it. A child that has had no request for `idle` milliseconds (five minutes by
default) is stopped, unless its own graph has something due within that time.
`birth` is how long one has to start answering (30 seconds), and `dir` is where
sockets, pidfiles and output are kept. A child admits whoever reaches its
socket, so the sockets are in a directory only this user can enter.

A child is one entity in the parent's graph, `stack{kind, name}` beside its
`service`, `process` and `wake` (@yaks/wake). While the child runs, `wake.at` is
when to see whether it is idle; once stopped, it is when the child's graph next
has something due. An answer still being given, or an open WebSocket, keeps a
child up. The `stack_look` effect answers both, so the parent needs @yaks/wake
and @yaks/effects, and some process of it working them. A wake is noticed within
@yaks/wake's `cap` (a minute by default), so a stop or a start for a wake can
come that much late. The child runs its own effects and services in its one
process. A door's `stop()` ends the child, and its next request starts it on the
config as it is then.

## Workers

Where a config has `workers`, the graph facet lends the bell named `process`
([@yaks/host](../host/README.md#workers)): each worker is a process of this
computer that opens no database. Only a host that serves `effects` lends it, so
a passing command never starts one.

The first ring starts a worker, and rings that arrive meanwhile wait for it. The
worker looks for ready runs as it starts and at each ring, taking them through
its host's door on a Unix socket. After a minute without a ring it ends, and the
next ring starts another. A `realtime` worker stays up, with a claim parked at
the door for the next run to be sent to. It speaks every word of its stack,
whichever plugins its entry names.

A worker takes a bounded number of runs at once. One that holds them all answers
a ring with that, and the host starts another process of it beside the first,
where the machine has room. One that fills up as it claims tells its host, which
looks for runs it left and rings again at once. Room is `Host.room`, which `yak`
reads as [@yaks/machine](../machine/README.md#room) does for a spawned agent. No
count is configured. A worker's first process starts on a full machine too, so
its runs never wait for the machine to be quiet. Without room none starts beside
it: the runs it left stay owed, and the store's next ring, at most a minute
later, asks again. The processes beside the first end once idle, `realtime` or
not.

A worker belongs to the host that started it and runs that host's code. A host
that stops starts no more, tells its workers to finish the runs they hold, and
keeps its door open until they are gone. Each start is an entity of its own,
`service` beside `process`.

`rung(work, options)` (`@yaks/process/rung`) is the worker's own side: when it
looks, and when it ends.

## Exports

<a id="the-store"></a>

The main module exports:

- vocabulary: `processDoc`, `SERVICE`, `PROCESS`, `EXIT`, and their TypeScript
  types;
- host identity: `selfEid()`, `become()`, `started()`, and `ended()`;
- storage: `Store`, `store()`, `RUNNING`, and `SERVICES`;
- graph integration: `processes()`;
- process operations: `dirOf()`, `paths()`, `clean()`, `launch()`, `adopt()`,
  `watch()`, `vanished()`, `gone()`, `signal()`, and `supervise()`.

Additional entry points are `@yaks/process/vocab`, `@yaks/process/graph`,
`@yaks/process/effects` and `@yaks/process/wind`. `@yaks/process/eager` answers
a request over a Unix socket as the answer is made, without waiting for the
event loop's next turn (`eagerServe`, `eagerFetch`).

## Commands

`@yaks/process/command` launches commands with independent stdin, stdout and
stderr modes, without recording anything in a graph. `command(program, options)`
offers `spawn()`, `output()` and `outputSync()`:

```ts
import { command, found } from '@yaks/process/command'
import { equal } from '@yaks/testing'

let { success, stdout } = await command('sh', {
  args: ['-c', 'echo hi'],
  stdout: 'piped',
}).output()
equal([success, new TextDecoder().decode(stdout)], [true, 'hi\n'])
// The executable a bare name runs from `PATH`.
equal(found('sh', '/nowhere:/bin'), '/bin/sh')
```

`ipc: true` adds a parent-child channel separate from those streams;
`disconnected()` from `@yaks/process/system` settles in the child when its
parent closes the channel or exits, including an exit before the child starts
listening. A child's `kill()` signals it by pid and leaves that channel open, so
a child told to drain is not also told its parent is gone. `detached: true`
gives the child its own session and process group, led by its pid. Where
util-linux's `setsid` is on `PATH`, the child starts through it: Deno would
otherwise fork to detach, copying the parent's page tables on the calling thread
(about 50 ms per GB of the parent's memory). `started` settles once the child
runs and rejects when it cannot start (a missing program), before any of its
streams is used. `unref()` lets the parent exit while the child runs, its piped
streams included; `ref()` holds the parent open again.

`pids()` lists the processes running on this computer, without their threads.

## Trash

`@yaks/process/trash` supplies the host filesystem's shared `trash(path, root?)`
and `restore(record)` operations. Each private record retains `source.json` with
its original path and time plus `data` with the original bytes. The default root
is `~/.yak/trash/files`, including files made in temporary directories.
`trashIfNotEmpty` takes the same arguments and removes an empty directory
without making a record. `restore` returns the restored path. If the original
path is occupied, it chooses a free name. yak.sh's nightly backup evicts older
records above its local trash budgets.

```ts
import { restore, trash } from '@yaks/process/trash'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir()
try {
  await Deno.writeTextFile(`${dir}/note`, 'hello')
  let record = await trash(`${dir}/note`, `${dir}/trash`)
  equal(await restore(record!), `${dir}/note`)
  equal(await Deno.readTextFile(`${dir}/note`), 'hello')
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

## Module reach

`@yaks/process/modules` says which modules a set of roots reaches:
`modules(roots, cwd)` runs `deno info` in the tree at `cwd`, under its config
and a copy of its lock, and answers the graph, literal dynamic imports included,
or undefined when deno cannot say.

## Winding down

`@yaks/process/wind` is how a process ends when it is asked to. An interrupt is
a signal (`listen()` hears SIGTERM, SIGINT and SIGHUP) or a Ctrl-C typed into a
raw terminal. Whatever keeps the process open calls
`wind.hold({ drain, force })`. The first interrupt asks every hold to drain,
with no deadline; a second forces them. `wind.done` settles with the interrupt's
code once every hold has answered. There is one `wind` per process; `winding()`
makes another for a test.

```ts
import { equal } from '@yaks/testing'
import { winding } from '@yaks/process/wind'

let wind = winding()
let said: string[] = []
wind.hold({
  drain: () => said.push('drain'),
  force: () => said.push('force'),
})
wind.interrupt(143)
equal([await wind.done, said], [143, ['drain']])
```

## Workspace execution

File-and-command execution belongs to
[@yaks/machine](../machine/README.md#durable-execution). Every managed launch
records `process.workspace` and its original `process.cwd`. Changing a session's
default workspace does not change process recovery or stop that process. Sandbox
provisioning belongs to [@yaks/sandbox](../sandbox/README.md).

## Limits

This package runs processes on the machine its host is on. Running commands in a
chosen directory or another machine is [@yaks/machine](../machine/README.md)'s.

It takes the platform from `#platform`: [@yaks/node](../node/README.md), or
[@yaks/bun](../bun/README.md) on Bun. In a Worker it loads, and refuses each
attempt to start a process.

## Linux isolation

`@yaks/process/isolate` provides `scope(unit)`, the argv prefix that runs a
command in an independent systemd user scope, and `bus(uid)`, its user-manager
environment. Receipt-based launchers use this same boundary without adopting the
local supervisor's files or graph ownership.

```ts
import { equal } from '@yaks/testing'
import { bus, scope } from '@yaks/process/isolate'

equal(bus(1000).XDG_RUNTIME_DIR, '/run/user/1000')
equal(scope('example-run').at(-1), '--unit=example-run')
```
