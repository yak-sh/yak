# @yaks/sandbox

Containers and jails recorded separately from computers, with provisioning
intentions and confirmed disposal in the graph.

A **sandbox** is an actual or requested container or jail. Its
`sandbox{provider, address, from, branch, image}` records the backend, the
resource locator, and the Git commit and branch its checkout started on. `from`
is a commit's SHA, which need not be a row in this graph. Its
`workspace{machine, root}` records placement and the default absolute directory.
A sandbox is not a computer; computers and workspace verbs belong to
[machine](../machine).

## Read lifecycle status

```ts
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { docs } from '@yaks/sandbox/vocab'
import { kernelDoc } from '@yaks/kernel'

let vocab = loadVocab([kernelDoc, ...docs])
equal(
  vocab.comp('sandbox')?.ladder?.rungs.find((r) => r.comp == 'pending')?.status,
  'requested',
)
equal(
  vocab.comp('sandbox')?.ladder?.rungs.find((r) => r.comp == 'released')
    ?.status,
  'released',
)
```

`pending{}` means provisioning is requested, `failed{reason}` records a failure,
and `released{at, by, via}` records that the provider stopped the sandbox and
retained its files in trash. Without these marks, `sandbox.status` is `ready`;
readiness does not promise the resource is awake. Providers must check
availability on connection. Missing computer placement is unknown, never an
implicit local computer. Changing a session's home does not release a sandbox.

## Exports

| Export            | Offers                                                         |
| ----------------- | -------------------------------------------------------------- |
| `.`               | `sandboxDoc`, sandbox provider types, export path validation   |
| `./vocab`         | `sandboxDoc`, `docs`, `description`                            |
| `./docker`        | `dockerSandboxes`                                              |
| `./pve`           | `pveClones`                                                    |
| `./bubblewrap`    | `sandboxProvider`, limits and options                          |
| `./cloudflare`    | `cloudflareProvider`, `hold` and `lending`, SDK types          |
| `./space`         | `sandboxProvider`: a linked machine's, from its yaks.app space |
| `./awake`         | `awakeMeter`, a container's awake seconds                      |
| `./lifecycle`     | `sandboxNew`, `sandboxConnect`, dispose, restore and export    |
| `./effects`       | `provisioning`, the `sandbox_provision` effect                 |
| `./tools`         | the `sandbox_new`, `sandbox_dispose`, `sandbox_restore` runs   |
| `./recovery`      | archiving a container's writable files and restoring them      |
| `./configuration` | `resolveOptions`, binding JSON configuration to providers      |

The interface an adapter answers (`SandboxProvider`), and what a config says
about sandboxes, are declared in `@yaks/host/sandboxes`, below this package.

## A person's sandbox in a space

yaks.app gives each person a sandbox in each space they work in. These exports
import neither @yaks/platform nor @yaks/egress: what they read of a space, a
plan or an address is an option the host lends (workers/yak/sandbox.ts).

| Export               | Offers                                                      |
| -------------------- | ----------------------------------------------------------- |
| `./workbench`        | `workbenches(host)`, a space's sandboxes                    |
| `./workbench-object` | `workbenchObject`, the container's Durable Object class     |
| `./sandbox-tools`    | the machine tools (@yaks/machine) run in a person's sandbox |
| `./shell`            | `shellLend`, an app's workspace for its builders' shell     |
| `./ship`             | the folder `sandbox_ship` sends, and where it lands         |
| `./launcher`         | the `yak` a sandbox runs, and the command installing it     |
| `./cli-assets`       | the CLI workspace the platform serves at `/_cli/`           |

- `workbenches(host)` runs each person's sandbox in a space, and each app
  store's: the hold on a place, the grant its commands wear, the seconds it is
  billed. The host lends the directory, the spend counter, the grants, the
  addresses, the plan's limits and words, and how a call is signed
  (@yaks/egress).
- `workbenchObject(Base, platform, kind)` makes the Durable Object class over
  the SDK class its Worker lends. `platform` is the domain served and how a
  container's call reaches the kernel.
- `LAUNCHER` and its `LAUNCHER_PATH` are the launcher; `INSTALL` installs it as
  a container starts, and `WARM` fetches the CLI ahead of the first command.
- `./cli-assets` writes the CLI workspace at deploy, and `launch.ts` beside it
  is what a sandbox runs from that workspace.

## Docker Sandboxes

A **sandbox provider** creates containers and retains disposed ones in
recoverable trash on an explicitly selected computer. A **sandbox connection**
offers workspace verbs for the existing filesystem; connecting never recreates a
missing sandbox. The provider takes a preallocated sandbox eid, before any
external action.

The `./docker` adapter runs `sbx` through a computer transport. Its local mode
uses Docker Sandboxes on that computer, not the graph server. No host directory
is bind-mounted. `sbx exec` wakes existing writable storage. A durable host
receipt and sandbox ownership marker prevent retries from creating another
resource or disposing a foreign resource. Keep the host receipt directory for as
long as sandbox ids can be retried, including after disposal.

The transport in this example is a stand-in that records each control script and
answers `ok`. A host connects a real one to an SSH computer running
authenticated `sbx`, with `sshConnector().connect('ssh://coder@container-host')`
from `@yaks/machine/connectors`.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { dockerSandboxes } from '@yaks/sandbox/docker'

let ran: string[] = []
let vocab = loadVocab([])
let provider = dockerSandboxes(graph({ storage: ram(vocab), vocab }), {
  transport: { execute: async (script) => (ran.push(script), 'ok\n') },
  state: '/home/coder/.local/state/yak-sandboxes',
})

let { workspace, root, address } = await provider.request!({ id: 'draft' })
equal([root, address], ['/workspace', 'yak-draft'])
await workspace.write('hello.txt', 'hello')
await provider.dispose({ id: 'draft' })
equal(ran.some((script) => script.includes('sbx create')), true)
equal(ran.at(-1)!.includes('sbx stop'), true)
```

The default root is `/workspace`; the adapter creates it and assigns its owner
to the shell template's default user. Templates need bash, base64, realpath,
setsid, flock, Python 3 and Linux `/proc`. Host control needs bash and flock.
Commands passed to `sbx` have stdin detached from the control script so an sbx
invocation cannot consume later lifecycle instructions. `from` requires an
idempotent `prepare` callback; without one it is refused before provisioning.
Initial provenance is not a backup. Disposal retains writable storage in trash
and stops its processes; it is never triggered by a session home change.

Exports accept relative names only. They open each path component by directory
descriptor inside the sandbox root and reject symlinks and special files. The
adapter does not provide idle eviction, permissions, host installation or a
local Docker fallback.

## Cloudflare containers

`cloudflareProvider(namespace, options?)` lends the containers in a deployed
Cloudflare Sandbox namespace. The request id is the container's name. Request
sets its idle sleep backstop; connect reaches the same files and processes;
dispose archives writable storage before stopping the container. The namespace
chooses its deployed image, so `from`, `image` and existing-sandbox addresses
are refused rather than ignored.

Commands keep completed processes for `look` and `tail`; their ceiling is four
minutes. SIGTERM and SIGKILL both use the SDK's single kill operation. Export
reads binary files through the SDK's base64 encoding; relative paths start in
`/workspace`, and absolute paths are supported for the platform's artifact
tools.

The host supplies `options.env` at command invocation (for example, a scoped
grant), `options.retry` for transient RPC failures, and `options.sleepError` to
report a failed idle configuration. This provider knows no account or meter.

The namespace in this example is a stand-in for the deployed binding:

```ts
import { equal } from '@yaks/testing'
import { type Box, cloudflareProvider } from '@yaks/sandbox/cloudflare'

let destroyed = 0, retained = ''
let provider = cloudflareProvider({
  idFromName: (name) => name,
  get: () =>
    ({
      readFile: async () => ({ content: 'unfinished draft' }),
      destroy: async () => {
        destroyed++
      },
    }) as unknown as Box,
}, {
  // In production this callback runs under a distributed lock and save commits
  // to durable storage outside the container. This example only disposes once.
  trash: async (_ref, box) => {
    // This example has one file. A host archives every editable directory.
    retained = (await box.readFile('/workspace/draft')).content
    await box.destroy()
  },
  lifecycle: {
    locked: async (_id, act) => await act({ save: async () => {} }),
  },
})
await provider.dispose({ id: 'build-example' })
equal(destroyed, 1)
equal(retained, 'unfinished draft')
```

Cloudflare placement is unknown: the connection supplies a `Workspace` and
`root`, never an invented computer id. Durable use requires
`CloudflareOptions.lifecycle.locked`, backed by storage outside the container
and distributed serialization. The callback's `save` must commit before it
returns. `connect` refuses stopped/missing storage instead of recreating it;
`dispose` requires `trash(ref, box)`, which preserves recoverable writable
storage before it stops the container, then keeps a durable trash receipt.
`restore(ref, box)` restores that storage when requested explicitly. No callback
means disposal fails before touching storage.

A deployed Cloudflare Container's disk does not outlive its nap. A host using
`ephemeral: true` restores retained files in the container's object itself,
before every workspace RPC it answers, and preserves them before idle shutdown
as well as explicit disposal: the adapter sends each call once, with no
preparing call ahead of it. The host owns this storage boundary; an initial
image is never a backup of edits.

Unlike the common relative-only export contract, Cloudflare also accepts
absolute export paths for the hosted `sandbox_ship` published API. SDK process
ids remain scoped to this container; durable graph process-handle migration is
not supplied by this adapter.

### Lent sandboxes

A host that lends one container per person within a group (yaks.app lends one
per member of a space) names it `named(group, person)` and keeps who has one as
**lent** rows, `lent{to, within, until, link, disposed}`, in whichever store
keeps the group. `hold(store, group, person, allowed)` holds the person's
sandbox awake for `HELD` seconds, the longest command and then the nap, unless
`allowed` others already are; it answers how many and writes nothing then. It
rewrites the row only once half the hold is spent; given the `holds()` the host
has made, a hold with more than half of it left is answered without reading the
store. `slept` gives the place back when the host stops the container after
preserving its files. `lending(store, group)` is every sandbox the group has
lent, asleep ones included, so the host can preserve their files when a group is
trashed. A row stays discoverable with its group in the trash.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { sandboxDoc } from '@yaks/sandbox'
import { hold, lending } from '@yaks/sandbox/cloudflare'

let vocab = loadVocab([kernelDoc, sandboxDoc])
let store = graph({ storage: ram(vocab), vocab })
let [space, ada, bob] = ['a', 'b', 'c'].map((n) =>
  `a0000000-0000-4000-8000-00000000000${n}`
)
await store.apply(
  [space, ada, bob].map((eid) => ({ entity: { eid }, opened: {} })),
)
equal(await hold(store, space, ada, 1), { held: true })
equal(await hold(store, space, bob, 1), { held: false, awake: 1 })
equal((await lending(store, space)).map((l) => l.to), [ada])
```

### A linked machine's sandboxes

`./space` is the provider for a machine linked to a yaks.app space
(@yaks/serving/machine-link). Every call is one request to
`/api/machine/sandbox` with the link's token, so the machine holds no Cloudflare
credential:

```json
{
  "sandboxes": {
    "defaultProvider": "space",
    "providers": {
      "space": {
        "use": "@yaks/sandbox/space",
        "with": { "link": { "secret": "YAK_LINK" } }
      }
    }
  }
}
```

`with.url` names another deployment than https://yaks.app. A commit is checked
out through the config's `sandboxes.origin`; an `image` is refused, since the
space's containers run one. Files last through idle sleep and disposal, and
processes end with either. Disposal saves the files first. While a save outlasts
one request, the door answers `timeout` with `saving: true`, and the provider
asks again until the save ends or fails. A call to a sleeping sandbox waits for
its files the same way: while restoring them outlasts one request, the door
answers `timeout` with `restoring: true`, and the provider sends the call again.
The call has not run when it hears that, so a command starts once.

Each command's environment has a sentinel for every connection the machine's
link is given, under its binding. A coder container's calls to `github.com` that
carry one in `Authorization` are signed by the platform on the way out, so
`git push` works and the container never holds the credential. A sentinel in the
address is refused, and one in the body is sent as it is.

The space needs a paid plan. The container's object counts the seconds it is
awake (`awakeMeter`) to the space, a command left running included. These
sandboxes are `lent` rows with a `link`, held by `holdLinked`: the space's plan
bounds how many of its machine's are awake, and one bound covers every machine
on the platform, so members' sandboxes keep places of their own. `disposed`
marks one its machine let go, until it is restored.

## Bubblewrap sandboxes

`sandboxProvider` lends a persistent `/workspace`, backed by one directory per
sandbox under its configured `dir`. Commands see that workspace, read-only
`/usr`, `/bin`, `/lib` and `/lib64`, a private `/tmp`, minimal `/dev`, and their
own PID, IPC, UTS, user, network and cgroup namespaces. They do not see the
host's home, `/etc`, other workspaces, the control socket or the user manager.
Files read and written through Workspace use the same restricted filesystem;
absolute paths are guest paths, not host paths. Export resolves symlinks in that
filesystem, so a symlink cannot expose a host file. A layer at `/workspace` is
mounted once, around the supervisor, and every command and file operation binds
that mount, so overlapping ones see each other's writes.

The provider requires Linux, `/usr/bin/bwrap`, `/usr/bin/python3`, bash,
`flock`, `choom`, `unshare`, `mount`, a systemd user manager, usable
unprivileged namespaces and delegated cgroup v2 CPU, memory and pids
controllers. It refuses to lend a sandbox if bubblewrap cannot execute or the
scope's limits are absent. It never falls back to the unrestricted process
provider. No Docker daemon, image, or installation by this package is involved.

The host supplies these **sandbox limits** for the whole sandbox:

| Provider option    | Meaning                                                                |
| ------------------ | ---------------------------------------------------------------------- |
| `limits.cpuQuota`  | Percentage of one CPU, mapped to `CPUQuota`; 50 is half one CPU        |
| `limits.memoryMax` | Maximum resident bytes, mapped to `MemoryMax`; swap is disabled        |
| `limits.tasksMax`  | Maximum processes and threads, mapped to `TasksMax`                    |
| `binds`            | More host paths, each bound read-only at the same guest path           |
| `layers`           | What the host made of the commit, each bound read-only at a guest path |

`layersUsed(dir)` answers the layer sources the unreleased sandboxes under `dir`
were made from, so a host can remove the layers nothing needs. `layers` answers
`{layers, missing}`: `missing` says what the host could not make, and `request`
passes it on beside the workspace, which runs without it.

All commands and the detached supervisor share one systemd scope. Starting
another command does not grant another quota. CPU quota must be finite and at
least 1; memory must be an integer of at least 16 MiB; tasks must be an integer
of at least 16. The host chooses workable limits for its workload. A command
that runs out of memory is killed alone (exit 137); the supervisor and the other
commands keep running. While the sandbox's commands hold all its tasks, a new
command or file operation is refused (`full`), saying so, and nothing starts. If
the supervisor itself dies, `connect` replaces it with the host's current
runner, keeps the workspace and marks unfinished receipts with an unknown exit
code. Connecting with different limits or network policy is refused rather than
silently changing a running sandbox.

This example is marked `ts ignore` because it starts real namespaces in a
systemd scope, which needs the Linux configuration above:

```ts ignore
import { equal } from '@yaks/testing'
import { sandboxProvider } from '@yaks/sandbox/bubblewrap'

let dir = await Deno.makeTempDir({ prefix: 'sb-' })
let options = {
  dir,
  limits: { cpuQuota: 50, memoryMax: 256 * 1024 * 1024, tasksMax: 64 },
}
let provider = sandboxProvider(options)
let ref = { id: 'example' }
try {
  let { workspace: machine } = await provider.request!(ref)
  await machine.write('hello.txt', 'hello')
  equal(await machine.read('/workspace/hello.txt'), 'hello')
  let command = await machine.start('sleep 30', undefined, 'durable-call')
  let reopened = await sandboxProvider(options).connect(ref)
  equal(await reopened.workspace.receipt!('durable-call'), command)
  await reopened.workspace.kill(command, 'SIGKILL')
} finally {
  await provider.dispose(ref)
  await Deno.remove(dir, { recursive: true })
}
```

The example runs against the actual namespaces and user manager, not a fake
launcher. The provider's root must be short enough for its Unix socket path (107
bytes including the sandbox id and `/control/control.sock`). Control files are
private to the host and separate from the workspace. Their receipts are local
backend state, not graph rows or shell-visible files. A filesystem lock
serializes lifecycle operations across hosts; command receipt creation is
serialized by the supervisor. File operations run beside the control requests, a
few at a time, so a slow read never holds up `look`, `kill` or `connect`. One
that runs past a minute is ended and fails, saying so. A durable call is never
launched again, even when its launch was interrupted and its outcome is unknown.
Output and exit status survive the requesting host's exit; `look`, `tail` and
`kill` reach the same supervisor from a replacement host. Termination targets
the command's process group and PID namespace; dispose stops the entire scope
while retaining the workspace and receipts. Restore it before exporting files.

`request` optionally calls idempotent `prepare(request, machine, '/workspace')`
to populate a graph commit. A failed preparation is retried by `request`;
`connect` refuses incomplete preparation. Preparation is recorded outside the
guest workspace and reused on retry. `image` and existing-machine attachment are
unsupported: use the process provider to explicitly attach local disk.

Network is isolated by default. `network: true` explicitly shares the host's
network namespace, including access to loopback services, and therefore weakens
isolation. DNS configuration and extra tools are not inherited; a host can
provision what its workload needs through the workspace. `env(session?)`
supplies only explicit command environment and short-lived graph grants; nothing
in the launching host's environment is inherited by commands. This provider
constructs a namespace sandbox, not a microVM: it shares the host kernel and
does not claim protection against kernel exploits.

## PVE LXC clones

The `./pve` adapter clones an explicitly configured template on the computer
reached by its transport.
`pveClones(graph, { transport, state, template,
storage, vmidRange })` requires
a storage id and reserved VMID range; a stable hash of the sandbox eid chooses
one VMID. A collision refuses the request, rather than adopting another
container or trying an unreserved VMID. A random clone description token and
host receipts establish ownership. Keep `state` after disposal, as with Docker.
A stopped clone can be started by `request`; `connect` refuses stopped, missing
or incomplete clones.

The transport here is a stand-in too. A real one reaches a PVE computer that has
a prepared template, a reserved VMID pool and permission to clone into the
storage.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { pveClones } from '@yaks/sandbox/pve'

let ran: string[] = []
let vocab = loadVocab([])
let provider = pveClones(graph({ storage: ram(vocab), vocab }), {
  transport: { execute: async (script) => (ran.push(script), 'ok\n') },
  state: '/var/lib/yak-sandboxes',
  template: 9000,
  storage: 'guests',
  vmidRange: [9200, 9299],
})

let box = await provider.request!({ id: 'draft' })
equal(Number(box.address) >= 9200 && Number(box.address) <= 9299, true)
await box.workspace.write('result.txt', 'ready')
await provider.dispose({ id: 'draft' })
equal(ran.some((script) => script.includes('pct clone 9000')), true)
equal(ran.at(-1)!.includes('pct stop'), true)
```

The template needs bash, setsid, flock, base64, Python 3 and Linux `/proc`.
Commands use `pct exec` through the PVE computer; no QEMU guest-agent API is
assumed for LXC. `image` is refused; `from` requires an idempotent `prepare`
callback. Disposal stops and retains the token-matching clone in trash. No PVE
account, API token, template or storage allocation is created by the adapter.

## Sandbox lifecycle

A **binding** gives a provider name its implementation and computer
(`SandboxBindings`). `sandboxNew` records a sandbox as `pending`, the
`provisioning` effect asks the provider to create it, `sandboxDispose` retains
it in trash and `sandboxRestore` brings it back. `sandboxConnect` and
`sandboxExport` reach one that is ready.

```ts
import { equal } from '@yaks/testing'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { sandboxDoc, type SandboxProvider } from '@yaks/sandbox'
import {
  sandboxConnect,
  sandboxDispose,
  sandboxExport,
  sandboxNew,
  sandboxRestore,
} from '@yaks/sandbox/lifecycle'
import { provisioning } from '@yaks/sandbox/effects'

let vocab = loadVocab([kernelDoc, machineDoc, sandboxDoc])
let g = graph({ storage: ram(vocab), vocab })
let machine = 'b3bc6db8-d998-4cde-b14e-c56ef2af59ab'
await g.apply([{ entity: { eid: machine }, machine: {} }])

// A stand-in provider. An adapter below is a real one.
let workspace = {} as never
let provider: SandboxProvider = {
  request: async () => ({ workspace, root: '/workspace' }),
  connect: async () => ({ workspace, root: '/workspace' }),
  dispose: async () => {},
  restore: async () => {},
  export: async function* (_ref, paths) {
    for (let path of paths) yield { path, bytes: new Uint8Array([1, 2]) }
  },
}
let providers = { local: { machine, provider } }

let row = await sandboxNew(g, providers, { provider: 'local', machine })
let status = async () =>
  ((await g.get([row.entity.eid]))[0].sandbox as Comp).status
equal(await status(), 'requested')

// The effect a host runs for a pending sandbox.
await provisioning({ providers })(
  { entity: row.entity } as never,
  g,
  (bundles) => g.apply(bundles),
)
equal(await status(), 'ready')

let connection = await sandboxConnect(g, providers, row.entity.eid)
equal(connection.root, '/workspace')
let exported: string[] = []
for await (
  let file of sandboxExport(g, providers, row.entity.eid, ['dist/app.js'])
) exported.push(file.path)
equal(exported, ['dist/app.js'])

await sandboxDispose(g, providers, row.entity.eid)
equal(await status(), 'released')
await sandboxRestore(g, providers, row.entity.eid)
equal(await status(), 'ready')
```

## Tools

`runs(host, configuration)` of `./tools` answers the functions behind the
`sandbox_new`, `sandbox_dispose` and `sandbox_restore` tools. Each reads its
arguments from a tool call and answers the sandbox's row. The sandbox's id is
derived from the call's, so a call run twice names one sandbox.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { sandboxDoc } from '@yaks/sandbox'
import { runs } from '@yaks/sandbox/tools'

let vocab = loadVocab([kernelDoc, machineDoc, sandboxDoc])
let g = graph({ storage: ram(vocab), vocab })

// A provider whose placement is unknown, so it names no computer.
let provider = {
  request: async () => ({ workspace: {} as never, root: '/workspace' }),
  connect: async () => ({ workspace: {} as never, root: '/workspace' }),
  dispose: async () => {},
  export: async function* () {},
}
let tools = runs({ graph: g }, { providers: { cloud: { provider } } })
let call = {
  entity: { eid: '4f0c9a1e-52a4-4c0e-9f7f-6a3a1a6f2b10' },
  call: { args: { provider: 'cloud' } },
}

type Row = { entity: { eid: string }; pending?: object }
let [row] = await tools.sandbox_new(call, g) as Row[]
let [again] = await tools.sandbox_new(call, g) as Row[]
equal(row.pending, {})
equal(again.entity.eid, row.entity.eid)
```

## Configure graph provisioning

The plugin's `with.providers` binds provider names to implementation modules and
computer eids. Docker and PVE have built-in JSON bindings; other modules export
`sandboxProvider(host, options, placement)`. Module factories can supply
Cloudflare SDK bindings or bubblewrap's local jail setup. `placement` carries
the explicit computer eid and its transport, when known. Programmatic hosts may
pass `{ provider, machine }` directly. No default provider or computer is
guessed.

```json
{
  "use": "@yaks/sandbox",
  "with": {
    "providers": {
      "coder": {
        "use": "@yaks/sandbox/docker",
        "machine": "775c579e-fdaa-4548-838a-89838ef83879",
        "with": {
          "state": "/home/coder/.local/state/yak-sandboxes",
          "identity": "/home/graph/.ssh/coder"
        }
      }
    }
  }
}
```

`resolveOptions(host, configuration)` of `./configuration` turns this
configuration into the providers the lifecycle functions take. It reads the
computer's row and builds the adapter without connecting to the computer. A
Docker or PVE binding that names no computer is refused:

```ts
import { equal, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { resolveOptions } from '@yaks/sandbox/configuration'

let vocab = loadVocab([kernelDoc, machineDoc])
let g = graph({ storage: ram(vocab), vocab })
let machine = '775c579e-fdaa-4548-838a-89838ef83879'
await g.apply([{
  entity: { eid: machine },
  machine: { address: 'ssh://coder@container-host' },
}])

let coder = { use: '@yaks/sandbox/docker', with: { state: '/state' } }
let { providers } = await resolveOptions({ graph: g }, {
  providers: { coder: { ...coder, machine } },
})
equal(providers.coder.machine, machine)
equal(typeof providers.coder.provider.request, 'function')
await throws(
  () => resolveOptions({ graph: g }, { providers: { coder } }),
  'requires an explicit computer',
)
```

The computer row's `machine.address` selects `local://` or `ssh://user@host`.
`identity` and `knownHosts` are optional SSH file paths, not credentials stored
in graph rows. The binding's `state` path is interpreted on that computer. PVE
additionally requires `template`, `storage` and a two-number `vmidRange`; linked
clones require every template volume to use that storage. Built-in JSON bindings
are given the host's `sandboxes.source`: `prepare`, which puts a request's
commit in the new workspace, and `tip`, the commit a request that names none
starts from. A module factory is given the same `prepare` in its `placement`. A
host with no source refuses `from`.

`sandbox_new` records an intention and returns its sandbox/workspace row. The
`sandbox_provision` effect creates the resource later; read `sandbox.status`
until it is ready or failed. `sandbox_dispose` stops execution and retains
editable files in trash; `sandbox_restore` restores the same resource. Neither
purges storage. `sandbox_dispose` is an explicit durable tool call, not a
home-switch action. Adapter exports and these tools do not change which plugins
the host enables or grant access to another computer.

Disposed Docker sandboxes and PVE clones keep their reserved backend identifiers
while in the trash. Bubblewrap keeps the complete workspace and control files.
`provider.restore(ref)` returns the retained resource; a graph-managed sandbox
uses `sandbox_restore`. These adapters have no automatic purge.

## Recovering a container's files

A Cloudflare container's disk does not outlive its nap. `./recovery` keeps the
files the container changed, as immutable archives in a bucket, and restores
them into the next container before a call reaches it.
`recovery(files, state, bucket, id)` takes the container's filesystem, a
key-value store that holds which archive is current, and the bucket. It answers:

- `use(act)`: restore if the container is fresh, then run `act`.
- `save()`: send what changed since the current snapshot, or nothing if nothing
  did. A failed save leaves the container running and the current snapshot as it
  was.
- `idle(busy, stop)`: save and stop a container with no calls running. A
  workspace call arriving during the save can run once the files are packed and
  sent. The container stays up in that case.
- `stop(act)`: save, then run `act`, which stops the container.
- `purge(stop)`: stop, then delete every archive. A host calls it only for a
  deletion its person confirmed.

A snapshot is a whole archive, which holds every file that differs from the
image, followed by one archive for each save since, which holds the files that
save found changed and the names it found gone. A wake applies them in order. A
save starts over with a whole archive when the archives after the first reach
half its size or the snapshot has 32 (`extendable` in `snapshot.ts`), and when
the container has lost its scan of the current snapshot, which is how it tells
what changed. An edited file is sent whole, however small the edit.

A save writes its archive, then a receipt naming every archive of the snapshot,
then the state, which names the current snapshot and the one before it in one
write. Last, it deletes every archive and receipt neither of those needs,
including what an interrupted save left.

Releases from before 2026-12-31 read a snapshot as one archive, so a rollback
never goes back to one (`sandbox-chain` in @yaks/admin's
`migration-boundaries.ts`). To stop sending changes alone, revert the commit
that began it: the release before it reads these snapshots and writes whole
ones.

`filesystem(box)` makes that filesystem from a container's `exec`, by running a
Python script in it. The script sends an archive in parts as it packs it, and
extracts one as it arrives, so neither needs room on the container's disk. A
download cut partway goes on from its last byte. `snapshot(bucket, id, request)`
answers both at `RECOVERY_HOST`: a container reads and writes only its own
archives. The container, store and bucket in this example are stand-ins held in
memory:

```ts
import { equal } from '@yaks/testing'
import {
  filesystem,
  recovery,
  RECOVERY_HOST,
  snapshot,
} from '@yaks/sandbox/recovery'

let bytes = (text: string) => new TextEncoder().encode(text)
let objects = new Map<string, Uint8Array<ArrayBuffer>>()
let parts: Uint8Array<ArrayBuffer>[] = []
let bucket = {
  createMultipartUpload: async (key: string) => {
    parts = []
    return {
      uploadId: 'upload',
      complete: async () => {
        let whole = await new Blob(parts).bytes()
        objects.set(key, whole)
        return { size: whole.length }
      },
      abort: async () => {},
    }
  },
  resumeMultipartUpload: () => ({
    uploadPart: async (partNumber: number, part: Uint8Array) => {
      parts.push(new Uint8Array(part))
      return { partNumber, etag: String(partNumber) }
    },
  }),
  get: async (key: string) => {
    let found = objects.get(key)
    return found
      ? { body: new Blob([found]).stream(), size: found.length }
      : null
  },
  put: async (key: string, text: string) => objects.set(key, bytes(text)),
  list: async () => ({
    objects: [...objects.keys()].map((key) => ({ key })),
    truncated: false,
  }),
  delete: async (keys: string[]) => keys.forEach((key) => objects.delete(key)),
}
let values = new Map<string, unknown>()
let state = {
  get: async <T>(key: string) => values.get(key) as T | undefined,
  // Written together, so a cut never leaves one without the other.
  put: async (entries: Record<string, unknown>) => {
    for (let [key, value] of Object.entries(entries)) values.set(key, value)
  },
  delete: async (key: string) => values.delete(key),
}

let awake = false
let file = ''
let container = {
  live: () => awake,
  // Answers the mode it was run in.
  run: async (mode: string) => {
    awake = true
    return mode
  },
  save: async (name: string, upload: string) => {
    let body = bytes(file)
    let url = `http://${RECOVERY_HOST}/${name}?upload=${upload}&part=1`
    let sent = await snapshot(
      bucket,
      'box',
      new Request(url, { method: 'PUT', body }),
    )
    return { size: body.length, parts: [await sent.json()] }
  },
  restore: async (name: string) => {
    file = new TextDecoder().decode(objects.get(`workbench/box/${name}`))
    return ''
  },
}
// Stopping the container loses its disk.
let stop = async () => {
  awake = false
  file = ''
}

let held = recovery(container, state, bucket, 'box')
await held.use(async () => {
  file = 'unfinished draft'
})
await held.idle(async () => false, stop)
equal([awake, file], [false, ''])
equal(await held.use(async () => file), 'unfinished draft')

let key = [...objects.keys()].find((key) => key.endsWith('.tar.gz'))!
let served = await snapshot(
  bucket,
  'box',
  new Request(`http://${RECOVERY_HOST}/${key.slice('workbench/box/'.length)}`),
)
equal(await served.text(), 'unfinished draft')

await held.purge(stop)
equal(objects.size, 0)

let disk = filesystem({
  live: () => true,
  exec: async () => ({
    exitCode: 0,
    stdout: '{"size":42,"parts":[]}\n',
    stderr: '',
  }),
})
equal(await disk.save('name.tar.gz', 'upload', ''), {
  size: 42,
  parts: [],
})
```

## Backing up workbenches

`./backup` copies each lent workbench's current snapshot and puts it into an
account whose Durable Objects have other ids. A snapshot is one archive, or
several applied in order; an entry is their bytes one after another.

- `workbenchEntries(bucket, lent, { WORKBENCH, CODER })`: backup entries
  ([@yaks/backup](../backup/README.md)), one for each workbench, naming whom it
  is lent to, in which group, its container's class and, where there are
  several, each archive's size. Archives the current snapshot does not need are
  left out, and no container is woken. A snapshot whose archives a save deletes
  while it is copied gives way to the current one. A current snapshot that lacks
  an archive fails the backup. The last entry lists the ids whose archives no
  `lent` row accounts for.
- `restoreWorkbench(entry, bucket, { WORKBENCH, CODER })`: writes the restored
  archives under their owner's id in this account and, once all have arrived
  whole, makes them current through the object's `adopt(head)`, which refuses a
  workbench that already has files. With a fourth argument, `omit(owner)`, a
  snapshot erased since the backup is read through and not kept.
