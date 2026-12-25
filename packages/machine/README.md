# @yaks/machine

Computers, explicit connection transports and durable file-and-command
workspaces, separate from sandbox provisioning.

## Terms

[Entity, component, bundle, plugin](../graph/README.md#data-model) are
@yaks/graph's; a [tool and a call](../tools) are @yaks/tools', and a
[sandbox](../sandbox) is @yaks/sandbox's.

- A **machine** is an actual computer, with a stable graph identity and optional
  `machine.address` selecting a configured connector.
- A **connector** reaches an existing computer; it does not create, destroy or
  allocate one.
- A **transport** is what a connector answers: it runs one control script on the
  computer (`ComputerTransport`).
- A **workspace** is the filesystem target of file and command operations, not
  the location of an agent. Its root is a default directory, not an access
  boundary.
- A **receipt** is what a computer keeps of a command it started: its identity,
  output and exit.

## Example

A workspace on a recorded machine, reached through a configured connector.

```ts
import { graph, mint } from '@yaks/graph'
import { localConnector } from '@yaks/machine/connectors'
import { machineDoc } from '@yaks/machine/vocab'
import { workspaces } from '@yaks/machine/workspaces'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([machineDoc])
let g = graph({ storage: ram(vocab), vocab })
let [machine, workspace] = [mint(), mint()]
await g.apply([
  { entity: { eid: machine }, machine: { address: 'local://' } },
  { entity: { eid: workspace }, workspace: { machine, root: '/repo' } },
])
// This runner answers in place of bash, so the example runs no command.
let connector = localConnector(() => Promise.resolve('file /repo/README.md\n'))
let files = await workspaces(g, {
  connectors: { local: connector },
  receipts: '/receipts',
}).connect(workspace)
equal(await files.stat(['README.md']), [
  { kind: 'file', canonical: '/repo/README.md' },
])
```

## Connect a computer

The `./connectors` export supplies `localConnector`, `sshConnector`,
`pveConnector` and `computer` for explicit scheme selection. Unconfigured or
unreachable addresses fail rather than falling back to local execution.
Connection addresses contain no directory or credential. A machine keeps its
minted identity when its address changes; `computerIdentity` reads the target's
OS identity for reconciliation, without deriving graph identity from it.

```ts
import { equal } from '@yaks/testing'
import { localConnector } from '@yaks/machine/connectors'

// A configured control runner is replaceable, without changing selection.
let transport = await localConnector(() => Promise.resolve('connected'))
  .connect('local://')
equal(await transport.execute('printf connected'), 'connected')
```

SSH accepts `ssh://[user@]host[:port]`. It uses batch mode, a connection timeout
and strict host-key verification. Optional `identity` pins a key and bypasses
the agent; `knownHosts` selects an explicitly trusted known-host file. It does
not provision trust or change the remote host's SSH configuration.

PVE addresses are `pve://node/qemu/VMID`, reaching a Linux QEMU guest with its
guest agent enabled. The Proxmox host and LXC guests require SSH, not the guest
agent API. `pveRequest({endpoint, token})` makes HTTPS API calls; `token()`
resolves a vault-backed `user@realm!tokenid=secret` value per call, never from
the address. Supply a scoped token with the guest-agent execution permission.
The API executes short control scripts, observes their returned PID, and refuses
failures or truncated output. The long-running command has a separate durable
receipt inside the guest. It needs neither an API call nor a live caller for its
lifetime.

This API example needs a configured HTTPS endpoint and credential resolver:

```ts ignore
import { pveConnector, pveRequest } from '@yaks/machine/connectors'
let transport = await pveConnector({
  request: pveRequest({
    endpoint: 'https://pve.example:8006',
    token: async () => await resolveConfiguredCredential(),
  }),
}).connect('pve://node/qemu/201')
```

## Durable execution

`executionWorkspace(graph, transport, {workspace, root, receipts})`, exported at
`./execution`, binds file and command operations to a concrete target. `root`
and `receipts` are absolute target paths, and `workspace` is the graph entity
id. No implicit placement or host-relative directory is accepted.

A call-derived process entity records
`process{workspace, command, cwd, pid, request}`, `request` naming the call; its
eid is the handle returned by `start`, `receipt`, `look`, `tail` and `kill`. The
launch filesystem retains a private receipt, output and exit observation.
Recreating the connector and workspace recovers them without relaunching the
command. Concurrent starts of one call serialize at the target; conflicting
command or cwd arguments are refused. A crash in the ambiguous interval between
claim and launch leaves a receipt to inspect, not permission to run again. So
the `shell` effect is idempotent: a run a worker handover or deploy cuts short
runs again and reads the process its call started. Local @yaks/process recovery
leaves these workspace-qualified runs alone.

`read`, `write` and `stat` are one control script each and start no command.
`stat(paths)` says what each path names once its links are followed (`file`,
`directory`, `other`, `missing`, or `dangling` for a link to nothing) and its
canonical path; finding a session's instruction files is two of them. Every
workspace answers `stat`, and `shellStat(execute)` gives one to any computer
that runs bash scripts.

The target needs Linux `/proc`, bash, setsid, flock, base64 and ordinary file
utilities. On a systemd computer, launches require its user manager and enter an
independent scope through `@yaks/process/isolate`; stopping the launcher's unit
leaves the command, output and exit receipt intact. Failure to enter the scope
fails the launch rather than keeping it in the launcher's unit. The detached
supervisor has its own process group. Stop checks both its boot id and process
birth token before signalling that group, never an unrelated reused PID. Control
scripts lead a group of their own too, so a worker can stop the command that
started it without ending the script that sends the signal. If the supervisor
dies without writing an exit code, `look` records an unknown exit, not an
invented success. No connector reaps or sweeps user receipts; deletion belongs
to explicit resource disposal.

A target's optional `limits` are systemd properties each command's scope
carries, such as `['MemoryMax=6G', 'MemorySwapMax=0']`: a command that grows
past its cap is the one the kernel ends, not its neighbours. `output(id, from)`
answers the retained output bytes from byte `from` on. A receipt keeps the first
256 KiB as it arrives. Beyond that, it appends a truncation notice and keeps at
most the last 64 KiB when the output stream closes. It never rewrites bytes
already read. The receipt drains the pipe throughout, so a command may continue
and return its exit code after reaching the receipt's limit. Write large
artifacts to workspace files when you need their full contents. Output reads
return at most 512 KiB per call, and `tail` reads lines from at most the last
512 KiB. Both limits apply to older receipts too.

`follow(workspace, id, write)`, exported at `@yaks/machine`, passes each new
stretch to `write`. It drains the last chunks when the process ends before
returning its status. It looks as `settle` does, but at most a second apart.

```ts
import { equal } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { processDoc } from '@yaks/process'
import { executionWorkspace } from '@yaks/machine/execution'

let vocab = loadVocab([processDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = executionWorkspace(g, {
  execute: () => Promise.resolve(''),
}, { workspace: mint(), root: '/repo', receipts: '/receipts' })
// A receipt lookup does not execute anything on the computer.
equal(await workspace.receipt!(mint()), undefined)
```

## Room

`@yaks/machine/room` says whether a machine has room for one more run.
`room(transport)` reads memory pressure (PSI `some avg10`) from the cgroup mount
root or `/proc/pressure/memory`, CPU wait (PSI `some avg60`) from the cgroup
root or `/proc/pressure/cpu`, and available bytes from `/proc/meminfo`. Disk I/O
pressure uses the higher reading from the cgroup root and `/proc/pressure/io`.
Without `MemAvailable`, `roomOf` estimates from free memory and cache, or from
the cgroup limit and usage when meminfo reports only the total. `managedRoom()`
also reads the limits and pressure where systemd starts a managed run.
`reserving(read, need)` reports the room left after reserving memory for recent
starts. `admitter(read, need)` answers, one call at a time, whether a run may
start now. Memory, CPU and I/O pressure must be within their limits. The memory
available after recent reservations must cover `need.memory`. `here()` supplies
the admitter for the computer the process runs on.

```ts
import { admitter, fits, NEED, roomOf } from '@yaks/machine/room'
import { equal } from '@yaks/testing'

let room = roomOf(
  'some avg10=0.50 avg60=0.00 avg300=0.00 total=0\n' +
    'MemAvailable: 4194304 kB\ncpu: 5.00\n',
)
equal(room, { available: 4 * 1024 ** 3, pressure: 0.5, cpuPressure: 5 })
equal([fits(room), fits(room, NEED, 2)], [true, false])
// Each admitted run holds a reservation, so a third does not fit.
let admit = admitter(() => Promise.resolve(room))
equal([await admit(), await admit(), await admit()], [true, true, false])
```

## Exports

| Export                     | What it owns                                     |
| -------------------------- | ------------------------------------------------ |
| `@yaks/machine`            | Workspace and transport contracts, `settle`      |
| `@yaks/machine/connectors` | Explicit local and SSH computer connections      |
| `@yaks/machine/execution`  | Durable command receipts and file operations     |
| `@yaks/machine/targets`    | Workspace target resolution and session defaults |
| `@yaks/machine/recorded`   | Graph receipts for a backend's own process ids   |
| `@yaks/machine/effects`    | File-and-command calls run as effects            |
| `@yaks/machine/workspaces` | Recorded placement to configured connection      |
| `@yaks/machine/tools`      | File-and-command tools over workspaces           |
| `@yaks/machine/graph`      | Workspace placement and home validation          |
| `@yaks/machine/room`       | A machine's free memory and pressure, admission  |
| `@yaks/machine/vocab`      | Computer and workspace vocabulary                |

## Workspace records

A workspace is recorded as `workspace{machine, root, sandbox}`. `machine` names
the actual computer; `root` is its default absolute directory, not an access
boundary. Optional `sandbox` names an enclosing [sandbox](../sandbox). A sandbox
entity itself wears `workspace{machine, root}` without a self reference. Missing
placement means unknown, never the graph server's disk. Resource placement stays
fixed so old calls remain recoverable after a session changes its default
target.

Session defaults use `home{workspace, cwd}`; a process can retain its original
`process.workspace`, and a Git repository can name its filesystem context with
`repository.workspace`. Sandbox provisioning belongs to
[@yaks/sandbox](../sandbox/README.md). A computer is recorded as
`machine{address}`; a directory is a workspace, not a computer. Session defaults
and resource disposal are independent: changing `home.workspace` does not move
files, stop commands or dispose a sandbox.

## Backends with their own process ids

`recordedWorkspace(graph, workspace, backend)`, exported at
`@yaks/machine/recorded`, gives a backend that names its own processes a graph
entity for each command and its exit, keeping the backend's id as
`process.handle`.

```ts
import { graph, mint } from '@yaks/graph'
import { recordedWorkspace } from '@yaks/machine/recorded'
import { machineDoc } from '@yaks/machine/vocab'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([processDoc, machineDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = mint()
await g.apply([{ entity: { eid: workspace }, workspace: { root: '/repo' } }])
let recorded = recordedWorkspace(g, workspace, {
  start: () => Promise.resolve('remote-1'),
  look: () => Promise.resolve({ exit: { code: 0 } }),
  tail: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  read: () => Promise.resolve(''),
  stat: () => Promise.resolve([]),
  write: () => Promise.resolve(),
})

let id = await recorded.start('make', '/repo')
let [row] = await g.get([id])
equal([row.process?.command, row.process?.handle], ['make', 'remote-1'])
equal((await recorded.look(id))?.exit, { code: 0 })
```

Its `recording(id)` says what graph work a call or process is waiting for. A
`shell` or `wait` that gives up during that work says the graph stopped
answering, and names the work, rather than blaming the machine.

Time the calling thread was itself held, as by a synchronous write on a stalled
disk, does not count against either one: an answer that arrived meanwhile is
read before the call gives up.

## Workspace tools and session defaults

`@yaks/machine/tools` supplies `workspaceTools(graph, workspaces)`: `shell`,
`read` and `write` accept an explicit `workspace` and absolute `cwd`, or use
`home{workspace, cwd}`. An explicit workspace uses its own root unless the call
also supplies cwd. Relative file paths use that directory; absolute paths remain
absolute. A default is not a permission boundary.

```ts
import { graph, mint } from '@yaks/graph'
import { workspaceEffects } from '@yaks/machine/effects'
import { workspaceTools } from '@yaks/machine/tools'
import { machineDoc } from '@yaks/machine/vocab'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([machineDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = mint()
await g.apply([{ entity: { eid: workspace }, workspace: { root: '/repo' } }])
// A computer whose files hold their own path, to show which one is read.
let computer = {
  start: () => Promise.resolve('p1'),
  look: () => Promise.resolve(null),
  tail: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  read: (path: string) => Promise.resolve(path),
  stat: () => Promise.resolve([]),
  write: () => Promise.resolve(),
}

let tools = workspaceTools(g, { connect: () => Promise.resolve(computer) })
let read = tools.find((t) => t.name == 'read')!
equal(await read.run({ workspace, path: 'notes' }), '/repo/notes')

// A host that runs calls as effects lends the workspace to each one.
let effects = workspaceEffects(g, (_id, _actor, run) => run(computer))
let answer = await effects.read({ workspace, path: 'notes' }, {} as never)
equal(answer, { body: '/repo/notes' })
```

A call keeps the arguments its writer gave. The process a `shell` call starts
records the workspace and cwd it resolved to and names the call in
`process.request`, so the call run again, or recovered, reads that process
wherever the session's home points by then. A worker that leaves while a `shell`
or `wait` is unfinished puts the call down by throwing its signal's reason, and
the next worker runs it again. `wait` and `stop` follow the process entity's
`process.workspace`, even after its session selects another home. Missing or
unreachable targets refuse rather than execute on the graph server.

`shell`, `wait` and `stop` wait on a process with `settle`, exported at
`@yaks/machine`. It looks again after the machine's `poll` (100 ms unless the
machine says otherwise), then half again as long each time, up to two seconds
apart. An execution workspace takes its transport's `poll`: the local computer's
is 5 ms, since a look there is one shell, not a network round trip. A short
command answers within a fraction of a second; a call waiting on a long one
costs a look every two seconds. An abort ends only the wait, never the command.

```ts
import { follow, settle } from '@yaks/machine'
import { equal } from '@yaks/testing'

let ended = {
  look: () => Promise.resolve({ exit: { code: 0 } }),
  output: (_id: string, from: number) =>
    Promise.resolve(new TextEncoder().encode('done\\n').slice(from)),
}
equal(await settle(ended, 'p1'), { exit: { code: 0 } })
let said = ''
await follow(ended, 'p1', (bytes) => {
  said += new TextDecoder().decode(bytes)
})
equal(said, 'done\\n')
```

A process's `exit` is written by a look, so a run whose wait ended first (a
timeout, an abort, the waiting process gone) keeps none until something looks
again. `overdue(graph, workspaces, failed?)`, exported at
`@yaks/machine/targets`, looks once at every workspace process with no `exit`,
skipping a workspace that refuses to connect and passing any other failure to
`failed`. The `yak` worker runs it on start and every hour (@yaks/host `bury`).

A command outlives the call that started it, but not its session. Its process
row is signed with the session (`created.via`), and
`stopStarted(graph, workspaces,
session)`, exported at `@yaks/machine/tools`,
stops each one that has no `exit`: SIGTERM, then SIGKILL after the grace period.
The harness runs it once a session has ended, stopped or failed.

`@yaks/machine/targets` exports `sessionHome(graph, session, workspace, cwd?)`.
It validates the target and performs a guarded home write; omitting cwd clears
the old cwd. The harness offers this as `session_home`. A direct graph write can
set the same home. The machine graph facet validates home targets and absolute
directories for both doors, and refuses changes to workspace placement.

```ts
import { docs as harnessDocs } from '@yaks/harness/vocab'
import { graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { workspacePolicy } from '@yaks/machine/graph'
import { overdue, sessionHome, targetFor } from '@yaks/machine/targets'
import { machineDoc } from '@yaks/machine/vocab'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { docs as sessionDocs } from '@yaks/session/vocab'
import { equal } from '@yaks/testing'
import { docs as toolsDocs } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([
  kernelDoc,
  ...toolsDocs,
  processDoc,
  ...sessionDocs,
  ...harnessDocs,
  machineDoc,
])
let g = graph({ storage: ram(vocab), vocab, plugins: [workspacePolicy()] })
let [session, workspace] = [mint(), mint()]
await g.apply([
  { entity: { eid: session }, session: {} },
  { entity: { eid: workspace }, workspace: { root: '/repo' } },
  {
    entity: { eid: mint() },
    process: { workspace, command: 'make', cwd: '/repo' },
  },
])

await sessionHome(g, session, workspace, '/repo/src')
equal(await targetFor(g, session, {}), { workspace, cwd: '/repo/src' })

// The one process with no exit is looked at once.
let looked = await overdue(g, {
  connect: () =>
    Promise.resolve({
      start: () => Promise.resolve('p1'),
      look: () => Promise.resolve({ exit: { code: 0 } }),
      tail: () => Promise.resolve([]),
      kill: () => Promise.resolve(),
      read: () => Promise.resolve(''),
      stat: () => Promise.resolve([]),
      write: () => Promise.resolve(),
    }),
})
equal(looked, 1)
```

`@yaks/machine/workspaces` supplies `workspaces(graph, bindings)`, connecting
workspace records through explicitly configured connectors. A sandbox connector
is supplied by its host; this package neither provisions nor disposes resources.

```ts
import { equal } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { workspaces } from '@yaks/machine/workspaces'

let vocab = loadVocab([machineDoc])
let g = graph({ storage: ram(vocab), vocab })
let id = mint()
await g.apply([{ entity: { eid: id }, workspace: { root: '/repo' } }])
// Unknown computer placement is not a request to execute locally.
let refused = false
try {
  await workspaces(g, { connectors: {}, receipts: '/receipts' }).connect(id)
} catch {
  refused = true
}
equal(refused, true)
```

A CLI host enables connectors explicitly in its config:

```json
{
  "workspaces": {
    "connectors": {
      "local": { "use": "@yaks/machine/local" },
      "ssh": { "use": "@yaks/machine/ssh" }
    },
    "receipts": "/var/lib/yak/receipts"
  }
}
```

A command a session starts is run with the variables the host's `env(session)`
binding answers, over the computer's own; the CLI host names the session in
`TASKS_SESSION`, so a `yak` run in a session's shell writes as that session, and
the tool call running it in `TASKS_CALL`, so a call that `yak` records names the
shell's call in `call.source`.

The host's `enter(workspace)` binding makes a workspace's directory ready before
a command starts there or a file is reached. The CLI host puts back a managed
checkout that @yaks/git's service had collected, on the branch and commit it
stood at. Looking at a process, reading its output or stopping it enters
nothing.

The receipts directory is interpreted on the target computer. Other connector
modules export `connector(options)`. The host supplies credentials through its
configured bindings, not through resource addresses.

## Limits

This package provisions and disposes of no computer or sandbox:
[@yaks/sandbox](../sandbox) does. It grants no access on a computer, and a
workspace root confines no command.

## Compatibility

`.` and `./vocab` run in a browser too. The connectors and commands need a
server runtime and a Linux target.
