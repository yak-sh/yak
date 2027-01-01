# @yaks/cli

`@yaks/cli` provides `yak`, a command-line client for a
[@yaks/graph](../graph/README.md), and the functions that assemble a graph from
a config file.

## Terms

A **config** is a JSON file naming one graph: its SQLite database, its plugins
and how a process over it behaves. A config names a graph, not a server.

[Entity, component, bundle, batch](../graph/README.md#data-model) and
[tool](../graph/README.md#tools) are [@yaks/graph](../graph)'s terms.
[Host, facet and role](../host/README.md) are [@yaks/host](../host)'s; duty,
lease and effect pool are [@yaks/effects](../effects/README.md)'s.

An example that imports a `./` file uses a module of this package that isn't
exported, so it runs here and not from an install.

## Using `yak`

```sh
npm install -g @yaks/cli

yak init                        # Start this machine's own graph, with you as its person.
yak task new 'Add the sign-up page' # Open that graph, run a tool, and exit.
yak task list
yak serve                       # Run the graph's serve tool: HTTP.
yak --config yak.json task list # The same, on the graph another config names.
yak auth yaks.app               # Sign in to yaks.app,
yak app_list                    # then call its tools over MCP.
```

`yak completion <bash|zsh|fish>` prints a script that completes commands, their
options and their values on Tab, from the same schemas that run them. Load it
from your shell's startup file:

```sh
source <(yak completion bash)   # or zsh
yak completion fish | source    # fish
```

A Tab reads only the tool lists already on disk, so it never waits on the
network.

Use `pnpm add -g @yaks/cli` if pnpm's global bin directory is on your PATH. The
npm install includes Deno and SQLite for Node.js 22 or later on x64 or Arm64
macOS and Linux (glibc 2.38 or later). The first command fetches the matching
CLI release and plugins from JSR. If you already have Deno and SQLite, you can
also run `deno run -A jsr:@yaks/cli/install`.

pnpm normally selects a release at least a day old. To install a release
published today, append its version to `@yaks/cli`.

The [repository README](https://github.com/yak-sh/yak#start) walks a first
session.

`yak` turns each tool in the selected graph into a subcommand. Its arguments and
help come from the tool's input schema, so a new tool does not require a new CLI
release.

`yak` has built-in commands of its own, such as `help`, `init`, `apply`,
`start`, `work`, `restart` and `mcp`. Its other commands come from a configured
plugin, a graph opened in the current process, or an MCP server queried at run
time. `yak serve` is a tool rather than a command of this package:
[@yaks/api](../api/README.md) declares and implements it, so a config listing
that package is a config whose graph can be served.

`cli` runs the same lines inside a program. Where no server answers for the
config's graph, each line opens the graph in its own process:

```sh
yak task new 'Add the sign-up page'
yak list task                            # T-1 Add the sign-up page open
yak apply more.ndjson --dry-run          # what the file would write
```

A composed CLI host also offers `help`, `restart` and `feedback` through MCP.
`help` with `{ "words": ["task", "update"] }` returns that tool's arguments; no
words lists names. `restart` with `{}` uses the same ready-first systemd
handover as `yak restart`, with the host's configured processes.
`yak restarted --since <time>`, and the `restarted` tool, say whether a whole
restart that began after that time has finished.

An MCP client reaches them like any other tool. This one calls the host's
handler directly, with no listener:

```ts
import { rpc, toolCall } from '@yaks/cli'
import { compose } from '@yaks/cli/host'
import { match } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: ['@yaks/kernel', '@yaks/tools', '@yaks/api', '@yaks/mcp'],
}, ['graph', 'web'])
try {
  let ask = rpc({
    url: 'http://box/mcp',
    fetch: (request) => host.handler!(request),
  })
  let help = await toolCall(ask, 'help', ['--words', 'restart'])
  match(help.content, [{ text: /Usage: yak restart/ }])
  let checked = await toolCall(ask, 'help', ['--check', 'Run `yak restrat`.'])
  match(checked.content, [{ text: /did you mean: yak restart/ }])
} finally {
  await host.close()
}
```

`yak mcp --host http://localhost:5173` connects a local MCP client over stdio
and forwards requests to that host. Configure an agent with `command: "yak"` and
`args: ["mcp", "--host", "http://localhost:5173"]`. This client adds
`_files: true` to opt into reading `@/absolute/path` in declared string
arguments, including nested strings. A reference can fill the whole string or
appear on its own line in a multiline string if the absolute path contains no
whitespace. Use `@@` to escape a file reference. Omit `_files` for literal `@`
text. The client reads the file on its machine and sends the contents to the
HTTP server. CLI arguments such as `--body @note.md` expand locally. `--_files`
also expands strings inside JSON arguments.

The bridge is [`mcp.ts`](./mcp.ts). With a stand-in for the server, the file is
read on the client and its text is what gets sent:

```ts
import { bridge } from './mcp.ts'
import { equal } from '@yaks/testing'

let sent: unknown
let schema = { type: 'object', properties: { body: { type: 'string' } } }
let local = bridge((method, params) => {
  if (method == 'tools/list') {
    return Promise.resolve({
      tools: [{ name: 'note', inputSchema: schema }],
    })
  }
  sent = params
  return Promise.resolve({ content: [] })
}, (path) => `contents of ${path}`)

await local({
  id: 1,
  method: 'tools/call',
  params: { name: 'note', arguments: { _files: true, body: '@/tmp/note.md' } },
})
equal(sent, { name: 'note', arguments: { body: 'contents of /tmp/note.md' } })
```

For a [file argument](../mcp/README.md#file-arguments) declared with
`file: true`, `--file @report.pdf` streams the file to `POST /blob` on the same
host and passes its returned URL to the tool. A local stdio client can use
`{ "_files": true, "file": "@/path/to/report.pdf" }` for the same upload. Use
the argument name from the tool's schema in place of `file`.

The package has two main responsibilities:

- [`host.ts`](./host.ts) opens the graph a config names for the roles a process
  serves, importing only those roles' facets of the configured plugins. It
  serves no HTTP of its own: the request handler is built by the listed plugin
  that hosts routes, which is @yaks/api.
- [`platform.ts`](./platform.ts) lists and calls tools on a remote MCP server.
  [`subcommands.ts`](./subcommands.ts) lists the same command interface for a
  graph the current process can open, from its plugins' declarations alone, and
  [`local.ts`](./local.ts) opens that graph when one of them runs.
  [`member.ts`](./member.ts) makes a remote host a member of a reach
  (@yaks/reach): reads are its `graph_query`, writes its `graph_apply`, and its
  door carries that host's own connection token. `$YAKS_TOKEN` and `--as` reach
  only the host the line aims at.

## Running sessions on your own machine

`yak start` makes this machine run the sessions its space on yaks.app asks of
it, with your own `claude` or `codex`:

```sh
cd ~/code/my-app
yak start
yak session spawn T-1 --provider 'claude on my-laptop'
```

It signs you in to yaks.app if this machine has not, finds `claude` and `codex`
on the PATH, and adds yaks.app's MCP server to each as `yaks`. It registers the
machine in your space under its hostname (`--machine` names it otherwise),
lending each CLI it found as a provider, `<cli> on <machine>`
([@yaks/spawn/machines](../spawn/README.md#a-developers-own-machine)). Then it
installs a user service that keeps the runner going: the LaunchAgent
`app.yaks.runner` on macOS, which writes to `~/Library/Logs/yak-runner.log`, and
the systemd user unit `yak-runner` on Linux. Running it again replaces the
service.

The service runs `yak start --foreground`, which is the runner itself. It dials
out to yaks.app, so there is no tunnel and no open port. Each session asked of
one of the machine's providers runs in a worktree of the checkout `yak start`
was run in (`--dir`), on a branch of its own, under the state directory's
`runs/`. The run is connected to yaks.app's MCP server with this machine's
yaks.app token, and its transcript and final report go back to the space. The
runner reads no CLI's sign-in: each CLI uses its own.

When retiring a machine, finish its work and stop its runner. Then run
`yak --host yaks.app machine remove my-laptop` with the name you registered.
This removes the registration and the CLI providers it lent to the space.

`yak start` installs a service and needs a signed-in `claude` or `codex`, so it
is not run here. What the service runs is `run()` from
[@yaks/spawn/runner](../spawn/README.md#a-developers-own-machine). With
stand-ins for yaks.app, the checkout and the CLI, one session goes from asked to
ended:

```ts
import { run } from '@yaks/spawn/runner'
import { equal } from '@yaks/testing'

let stop = new AbortController()
let job = { session: 'S1', name: 'S-1', cli: 'claude', instruction: 'Fix it.' }
let jobs = [JSON.stringify(job)]
let exits: unknown[] = []
await run({
  machine: 'my-laptop',
  call: (tool, args) => {
    if (tool == 'session_take') return Promise.resolve(jobs.pop() ?? '')
    if ('exit' in args) {
      exits.push(args.exit)
      stop.abort()
    }
    return Promise.resolve('')
  },
  checkout: (session) => Promise.resolve(`/srv/runs/${session}`),
  launch: () =>
    Promise.resolve({
      pid: 42,
      lines: (async function* () {})(),
      done: Promise.resolve(0),
    }),
  signal: stop.signal,
})
equal(exits, [0])
```

## Roles

A plugin says what it contributes, one facet per subpath, and never where it
runs. A process serves roles, and imports only the facets of the roles it
serves:

| Role            | Facets                          | What the process does                          |
| --------------- | ------------------------------- | ---------------------------------------------- |
| `graph`         | `./vocab`, `./graph`, `./tools` | opens the file, admits writes, runs tool calls |
| `web`           | `./routes`                      | answers HTTP with the routes @yaks/api hosts   |
| `effects`       | `./effects`                     | claims and runs what commits owe, in a pool    |
| a plugin's name | that plugin's `./service`       | keeps that plugin's timer or poll running      |

The `yak` command serves commands and rendering itself. It reads the plugins'
`./vocab` for tools and optional `./cli` facets for terminal controls, so the
usage page opens no graph. A `./cli` command runs directly in the terminal
process and is not a stored tool call: input such as an OAuth return URL cannot
be replayed by another process. Running one opens the graph for that command's
roles: the graph and the roles it declares (`serve` declares `web`). The duty
roles, the effect pool and each plugin's service, run in independent processes
for `serve` where no live process serves them (see Duties). The rendering role
imports `./views`, and `./tui` under `--tui`.

`compose` asks for a plugin's modules by subpath. Its third argument is how one
is loaded, so a plugin written inline shows which are asked for. A process
serving `web` asks for `routes`; one serving only `graph` does not:

```ts
import { compose } from '@yaks/cli/host'
import { equal } from '@yaks/testing'

let asked = async (roles: string[]) => {
  let facets = new Set<string>()
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    roles,
    (_plugin, facet) => (facets.add(facet), Promise.resolve(null)),
  )
  await host.close()
  return facets
}

equal((await asked(['graph'])).has('routes'), false)
equal((await asked(['graph'])).has('effects'), false)
equal((await asked(['graph', 'web'])).has('routes'), true)
equal((await asked(['graph', 'effects'])).has('effects'), true)
```

## Where a command runs

A [host](../host/README.md) composes a graph and lends capabilities to its
plugins. The CLI is yak.sh's concrete host. A config file describes a local
graph: its SQLite database, plugins, and host settings. A command that selects a
config asks the `yak serve` running over that graph to run its tool, at the
address the config says it listens on, through the same `/mcp` an agent's MCP
tools use ([`warm.ts`](./warm.ts)). That server holds the graph's code loaded,
so the command loads none of it. Where no server answers for that graph file,
the command opens the graph in its own process, runs the tool, and exits, so it
does not require `yak serve`. SQLite uses WAL mode for file-backed graphs,
allowing separate CLI and server processes to share the database.

The `yak` a checkout installs hands that server the whole command line first
([`line.ts`](./line.ts), answered by [`routes.ts`](./routes.ts)), so the server
parses the line, runs it and says what to print, and the command starts none of
the CLI. The server leaves a line it cannot run whole, having run nothing, and
the CLI then starts as usual.

A command stays in its own process when the server could not run it the same
way: a tool that declares a role beyond the graph (`serve`), an answer held in
the terminal (`--tui`), a plugin's terminal control, and a write typed at a
keyboard with no session, which this process signs as the config's person. Every
request names the graph file it means (`x-yak-db`, @yaks/api/address); the
server serving that file says it back, and one serving another answers 421 and
runs nothing, so a copy whose config names the same port never writes to the
graph it was copied from.

`--host` has a different meaning on the command line: it selects a remote
hostname or origin whose MCP endpoint is `/mcp`. A bare hostname uses HTTPS.
`--host` and `--config` cannot be used together because they select different
graphs.

The CLI chooses its target in this order:

| Input             | Target                                               |
| ----------------- | ---------------------------------------------------- |
| `--config <path>` | The local graph described by that config             |
| `--host <host>`   | The remote MCP server at `<host>/mcp`                |
| `$YAKS_HOST`      | The remote MCP server named by the variable          |
| `$YAK_CONFIG`     | The local graph described by the variable            |
| `~/.yak/yak.json` | The local graph described by this file, if it exists |
| None of the above | `https://yaks.app/mcp`                               |

A config named on the line is the one place that line means. A config found
through `$YAK_CONFIG` or at `~/.yak/yak.json` is only first in the order: a
command its graph does not have is asked of the host next, so `yak app_list`
reaches yaks.app from a machine that keeps a graph of its own.

Local and remote tool invocations both create a call entity and run it through
`@yaks/tools`. Tool calls made by people and agents therefore use the same
validation, rules, effects, attribution, and stored record. Their answers are
shown the same way too: through the views of the packages that declared the
components, where this machine has them. A remote server's vocabulary, and the
package behind each component, come from its `graph_schema`, asked once and
cached beside its tool list; a reply that carries no entities prints as its
text. Terminal controls from a plugin's `./cli` facet, such as the harness's
`connection authorize`, run in that terminal process and use their own command
implementations, as do `help`, `init`, and `apply`.

`aimed` makes that choice from what the line said and the environment:

```ts
import { aimed } from '@yaks/cli'
import { equal } from '@yaks/testing'

let env = (vars: Record<string, string>) => (name: string) => vars[name]
let none = env({})

equal(aimed({ config: 'a.json' }, 'yaks.app', none).config, 'a.json')
equal(aimed({ host: 'box.test' }, 'yaks.app', none), { host: 'box.test' })
equal(
  aimed({}, 'yaks.app', env({ YAKS_HOST: 'other.test' })).host,
  'other.test',
)
// A config from the environment is only first: `onward` asks the host next.
equal(aimed({}, 'yaks.app', env({ YAK_CONFIG: 'b.json' })), {
  config: 'b.json',
  host: 'yaks.app',
  onward: true,
})
equal(aimed({}, 'yaks.app', none), { host: 'yaks.app', unplaced: true })
```

## The config

`yak init` starts a machine's own graph: it writes `~/.yak/yak.json` (or the
path `--config` names) with the plugins a graph, its tasks, sessions,
connections, `/mcp` and the web canvas need, and makes you the graph's `person`.
It asks for no name: it names you from git's `user.name`, or else your login,
and the graph's first task, T-1, filed to you, is confirming it, which any agent
that connects finds and asks you about. `yak name <your name>` renames you. It
never replaces a config that is already there. Its connections are where
`yak auth yaks.app` keeps your sign-in.

```sh
yak --config yak.json init               # a config and its database, yak.db
yak --config yak.json name Ada
yak --config yak.json init               # refused: it never replaces a config
```

### Upgrading an older graph

A graph made by an older release lists a bare `"@yaks/journal"`, which records
its history as values. Newer ones keep versions instead. To move one, stop
`yak serve` and anything else using the graph, then:

```sh
yak journal upgrade
```

It holds the graph alone while it works, and refuses to start while another
process has it open. Each entity's versions are checked against what was
recorded, and no recorded value is removed. When it finishes, the config's
journal line says `"versions": true`, and the old config is saved beside it. If
it is interrupted, run it again: until it finishes the config is unchanged. Run
on a graph already upgraded, it changes nothing.

### Adding a plugin

A config is plain JSON, so a plugin is one more line. Pass another with
`--config`, or set `$YAK_CONFIG`. This one adds @yaks/mail, with its options:

```json
{
  "db": "graph.db",
  "plugins": [
    "@yaks/kernel",
    "@yaks/provenance",
    "@yaks/id",
    "@yaks/secrets",
    "@yaks/doc",
    "@yaks/effects",
    "@yaks/tools",
    "@yaks/task",
    "@yaks/api",
    {
      "use": "@yaks/mail",
      "with": {
        "domain": "books.example",
        "sender": {
          "via": "cloudflare",
          "account": "a1b2",
          "token": { "secret": "CF_EMAIL_TOKEN" }
        }
      }
    }
  ],
  "numbers": true,
  "port": 8787
}
```

Relative database paths and plugin specifiers are resolved relative to the
config file.

| Field      | Meaning                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- |
| `db`       | SQLite path or `:memory:`. Required unless `$DB_PATH` is set.                                     |
| `plugins`  | Package specifiers, optionally paired with plugin-specific options.                               |
| `stacks`   | The kinds of child stack this one serves, each a config of its own.                               |
| `port`     | Port the `serve` tool listens on; defaults to `@yaks/api`'s `PORT`.                               |
| `hostname` | Network interface used by `serve`; defaults to `@yaks/api`'s `HOSTNAME`, `127.0.0.1`.             |
| `numbers`  | Enables short entity numbers, one series per prefix a component declares (@yaks/id).              |
| `name`     | MCP server name; defaults to `yak`.                                                               |
| `person`   | Who works at this machine, as any id the graph resolves; a command typed at a terminal is theirs. |
| `lease`    | Duty lease and effect-run claim duration in milliseconds; defaults to `30000` and `60000`.        |
| `depth`    | Last generation that can trigger effects. Client writes start at zero. Defaults to `2`.           |
| `duties`   | Whether this process runs its duties; defaults to `true`.                                         |

With `numbers: true`, an entity is numbered once, in the series of the prefix
its component declares (@yaks/id), and each prefix counts on its own: the person
`yak init` makes is U-1 and the first task is still T-1. An entity whose
components declare no prefix (an edge, an effect, an archetype descriptor) is
not numbered and shows @yaks/id's short handle (`#` plus ten eid characters),
accepted by `graph show`, `session peek` and the web view. Existing numbers stay
valid addresses.

A child stack is named by a fragment on its parent's config:
`yak --config
yak.json#app/ada task list` opens the `app` child called `ada`.
Its graph is `<kind>/<name>/graph.db` under the `stacks` option of the parent's
@yaks/sqlite, by default a `stacks` directory beside the parent's own graph, and
`person` and `tracker` are the parent's unless its kind's config names its own.

A kind may name a module instead of plugins,
`"app": { "use":
"@yaks/release/app-stack" }`. Its
`stack({ name, dir, config })` returns the child's whole config and what
composing it is lent, such as an app's words and commands (`@yaks/cli/stack`).
Every process that opens the child asks it.

There is no default database path. `compose` throws unless `db` or `$DB_PATH` is
present.

`read(path)` from `@yaks/cli/config` reads a config, and `configPath` picks the
one a command opens:

```ts
import { configPath, read } from '@yaks/cli/config'
import { equal } from '@yaks/testing'

let text = () => JSON.stringify({ db: 'graph.db', plugins: ['@yaks/task'] })
let config = read('/box/yak.json', text)
equal(config.db, '/box/graph.db')
equal(config.plugins, ['@yaks/task'])

let env = (name: string) => name == 'YAK_CONFIG' ? 'env.json' : undefined
equal(configPath('said.json', env), 'said.json')
equal(configPath(undefined, env), 'env.json')
```

### What a config passes to one plugin

A plugin entry is either a package specifier or an object with `use` and `with`
fields. Each exported plugin factory receives `(host, options)`. The host
contains the config, vocabulary, database connection, secrets vault, blob store,
store, graph, request handler, tool runner, duties, process entity, request
authentication function, and shutdown signal. An entry without `with` receives
an empty object. Option keys belong to the plugin.

The vault is where [@yaks/secrets](../secrets) keeps what is written through the
graph: one private file per secret in a `secrets` directory beside the database
(`~/.yak/secrets` for `~/.yak/yak.db`), or memory for a graph in memory. Removed
and replaced file values are retained in the private `secrets/trash/` directory.
Active reads exclude trash; `vault.trash()` lists archive metadata and
`vault.restore(id)` recovers a saved version, retaining any displaced value. No
background job purges this trash. `fileVault` and `vaultOf`
([vault.ts](./vault.ts)) are exported for code that opens a graph without
`compose`.

```ts
import { vaultOf } from '@yaks/cli/vault'
import { secretEid } from '@yaks/secrets'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/file/memory'

let dir = memory()
let vault = vaultOf(`${dir}/graph.db`)
let eid = secretEid('MAIL_TOKEN')
vault.seal(eid, { handle: 'yak_secret_a', value: 'key' })
equal(vaultOf(`${dir}/graph.db`).read(eid)?.value, 'key')
```

At any depth in `with`, an object containing only `{ "secret": "NAME" }` reads
that secret when the property is accessed: the local value in the vault, or else
the environment variable `NAME`. Runtime reads never invoke 1Password. This
keeps secrets out of the JSON file and lets a long-running plugin observe a
value supplied after startup. A secret nobody supplied produces `undefined`; the
plugin decides how to handle it.

Plugin factories may omit functionality when configuration is unavailable. Any
diagnostic behavior, including a `check` tool, belongs to the plugin; the CLI
does not impose a startup policy for missing plugin options.

A plugin reads the option as an ordinary property:

```ts
import { compose } from '@yaks/cli/host'
import { secretEid } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let options: Record<string, unknown> = {}
let host = await compose(
  {
    db: ':memory:',
    plugins: [{ use: 'mail', with: { token: { secret: 'EXAMPLE_TOKEN' } } }],
  },
  ['graph'],
  (_plugin, facet) =>
    Promise.resolve(
      facet == 'graph'
        ? {
          plugins: (
            _host: unknown,
            given: typeof options,
          ) => (options = given, []),
        }
        : null,
    ),
)
equal(options.token, undefined) // nobody has supplied it
await host.vault.seal(secretEid('EXAMPLE_TOKEN'), {
  handle: 'yak_secret_b',
  value: 'key',
})
equal(options.token, 'key')
await host.close()
```

## Plugin facets

Each facet of a plugin is one optional subpath export of its package.
`compose(config, roles)` imports, from each configured package, the facets of
the roles the process serves and no others. An unexported facet is skipped; an
exported facet that fails to import causes composition to fail. A package that
exports none of a process's facets contributes nothing to that process.

```json
{
  "name": "@yaks/mail",
  "exports": {
    ".": "./mod.ts",
    "./vocab": "./vocab.ts",
    "./graph": "./graph.ts",
    "./effects": "./effects.ts",
    "./routes": "./routes.ts"
  }
}
```

| Subpath     | Role       | Expected exports                                                                                                                               |
| ----------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `./vocab`   | `graph`    | `docs?`, `named?` (taken only by a config's `words`), `keywords?`, `derived?` and `backed?` declarations, and `description?` from package.json |
| `./graph`   | `graph`    | `schema?`, `plugins?: (host, options) => Plugin[]`, `extend?`, `reply?`, `meaning?`, `feed?`, and at most one `authenticate?`                  |
| `./tools`   | `graph`    | `runs?: (host, options) => Runs`, keyed by declared tool name, and `recovers?` likewise for tools that declare `outlasts.recovers`             |
| `./cli`     | `yak`      | `commands?: CliCommand[]`, direct terminal controls with a composed host                                                                       |
| `./effects` | `effects`  | `effects?: (host, options) => Handlers`, keyed by declared effect name                                                                         |
| `./routes`  | `web`      | `routes?: (host, options) => Passing[]`, `filter?`, and at most one `handler?`                                                                 |
| `./service` | its plugin | `service?: (host, options, signal)` for a duty                                                                                                 |
| `.`         |            | Public types and library functions; not loaded by `compose`                                                                                    |

The web UI separately imports `./vocab` and `./views`, and `yak` imports
`./views` to show a tool's answer. Those modules must work in a browser and must
not import SQL, storage drivers, or server-only APIs. `deno task check:types`
verifies this constraint. `compose` does not load `./views`: drawing is the
rendering role, which needs no graph open. Nor does it load `./web` or `./mail`:
@yaks/web finds an application's page in its `./web` facet, and @yaks/mail asks
each configured plugin's `./mail` facet (`reading?: (options) => Reading`) what
a letter that arrived means.

`@yaks/mail`, as `compose` reads it:

```ts
import { docs } from '@yaks/mail/vocab'
import { plugins } from '@yaks/mail/graph'
import { runs } from '@yaks/mail/tools'
import { loadVocab } from '@yaks/vocab'

// Its options are its entry in yak.json.
let options = { domain: 'books.example' }
docs // [mailDoc]
// The host's vocab says whether the store speaks the letter's words.
plugins({ vocab: loadVocab(docs) }, options) // [mailbox(...), recipients()]
Object.keys(runs({}, options)) // the tools it runs, by name
```

### Workspace execution and sandbox defaults

The CLI connects existing workspaces through `workspaces.connectors`; a missing
placement never selects the CLI's own directory. `sandboxes.providers`
configures sandbox adapters separately, and `sandboxes.defaultProvider` selects
the adapter for an omitted session workspace. No configured default means
refusal, not a process-directory sandbox.

```json
{
  "db": "./graph.db",
  "plugins": [
    "@yaks/kernel",
    "@yaks/provenance",
    "@yaks/machine",
    "@yaks/sandbox",
    "@yaks/harness"
  ],
  "sandboxes": {
    "defaultProvider": "coder",
    "origin": { "url": "https://github.com/yak-sh/yak.git" },
    "providers": {
      "coder": {
        "use": "@yaks/sandbox/docker",
        "machine": "sandbox-computer",
        "with": { "state": "/var/lib/yak/sandboxes" }
      }
    }
  }
}
```

The named computer must already be recorded with a configured connection
address. An omitted workspace requests a sandbox intention on the first file or
command call; the sandbox effect provisions it. See
[sandbox configuration](../sandbox/README.md) and
[workspace tools](../machine/README.md#workspace-tools-and-session-defaults).

`sandboxes.origin{url, branch}` is the Git repository a sandbox's checkout comes
from. A new sandbox starts at the commit that branch (`main` by default) points
at when it is asked for, on a branch named for its session. Git in the sandbox
fetches it with the sandbox's own credential. With no origin, a sandbox starts
empty.

`origin.token` names the environment variable the sandbox's commands hold the
push credential in. Git reads it when origin asks for a password; the checkout
keeps only the name. With `@yaks/sandbox/space` that variable is the binding of
a connection the machine's link is given, and its value is a sentinel.

With no default, a request that names no provider is refused:

```ts
import { compose } from '@yaks/cli/host'
import { match } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/provenance',
    '@yaks/machine',
    '@yaks/sandbox',
  ],
}, ['graph'])
let refused = await host.sandboxes!.request('s1').catch((e) => e.message)
match(refused, /no default sandbox provider/)
await host.close()
```

### A tool that acts on the machine

Some tools change the machine running them instead of only changing the graph.
For example, `land` updates a checkout, `hooks install` writes a settings file,
and `serve` binds a TCP port. The call such a tool is handed carries
`process{pid, command, cwd}` (@yaks/process), the program that executes the
call, and `cwd` is its working directory. A locally opened graph uses the
directory where the user ran `yak`; a remote call uses the server process's
directory. A tool accepting a `cwd` argument receives the CLI's current
directory when the flag is omitted. `land` requires that argument over MCP,
where a shared connection cannot identify a sub-agent's working directory.

A tool that declines a call throws `CallError`. The runner records the refusal,
and `yak` returns exit code `1`.

Factories receive the [portable host interface](../host/README.md), with no SQL
driver or state directory. They can retain `host.storage`, `host.graph`,
`host.handler`, `host.runner`, and `host.duties`, but must not access them
before initialization. Storage capabilities are available to `extend` from
`./graph`; graph reads wait until composition has bound all extensions. A route
is an `@yaks/api` `Route` with `method`, `path`, and a `(Request) => Response`
handler. Paths are exact unless they end in `*`; `*` also matches any method.

A process serving `web` answers requests only where a listed plugin exports
`handler` from `./routes`. @yaks/api is that plugin: it is handed the host once
`host.routes` holds every listed plugin's routes, and returns them in front of
`/apply`, `/query` and `/ws`, which answer whatever no route claimed. A config
that does not list it composes a host with no `handler`, no `serve` tool, and no
call to any plugin's `routes` factory — the routes are ignored rather than built
for a listener that does not exist. `/mcp` is the same arrangement one level
down: @yaks/mcp contributes it as a route, so a config that wants an agent's
door lists that package too.

Routes that write should use `host.who(request)` and `signed` from `@yaks/api`
to attribute their changes. `authenticate` belongs to `./graph`, because every
door asks it, a command line naming its session as much as an HTTP request, and
at most one plugin may export it. Without an authenticated caller, writes are
attributed to the host process.

This plugin's one tool answers with the directory of the program running it:

```ts
import { compose } from '@yaks/cli/host'
import { answerOf, toolEid } from '@yaks/tools'
import { equal } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'

let doc = {
  $defs: {
    where: {
      tool: true,
      description: 'The directory this call runs in',
      type: 'object',
      properties: {},
    },
  },
}
let shop = {
  vocab: { docs: [doc] },
  tools: {
    runs: () => ({
      where: (call: Bundle) => [{
        entity: { eid: '$said' },
        content: { body: String((call.process as Comp).cwd) },
        output: { source: call.entity.eid },
      }],
    }),
  },
}
let tools = await import('@yaks/tools/vocab')
let host = await compose(
  { db: ':memory:', plugins: ['@yaks/tools', 'shop'] },
  ['graph'],
  async (plugin, facet) =>
    plugin == 'shop'
      ? shop[facet as keyof typeof shop] ?? null
      : facet == 'vocab'
      ? tools
      : null,
)
await host.runner.ensure(['where'])
let id = crypto.randomUUID()
let landed = await host.runner.call({
  entity: { eid: id },
  call: { to: toolEid('where'), args: {} },
})
equal((answerOf(landed, id)[0].content as Comp).body, Deno.cwd())
await host.close()
```

## Process entities and start-up work

Every command, server, or TUI that opens a graph, and every thread of one that
does, creates its own process entity:

```text
process{pid, command, cwd, roles} ...and exit{code} when it closes
```

Writes without an explicit actor are attributed to that process. Authenticated
requests are attributed to the authenticated identity. On shutdown, `close()`
records the exit and releases the process's leases in one transaction.

Start-up work is an effect declared `start: true` (@yaks/effects): a process
that starts working the pool owes itself a run of it, and a command passing
through, which serves no `effects` role, owes none; there is no separate
`./boot` facet. Start-up work that must run in the process that started holds a
lease instead.

## Composition: `compose`

`compose(config, roles)` from `@yaks/cli/host` opens a config's graph in this
process. `words(config)` reads only its vocabulary and tools, opening nothing:

```ts
import { compose, words } from '@yaks/cli/host'
import { equal } from '@yaks/testing'

let config = {
  db: ':memory:',
  plugins: ['@yaks/kernel', '@yaks/doc', '@yaks/task'],
}
let { vocab } = await words(config)
equal(vocab.comp('task')?.name, 'task')

let host = await compose(config, ['graph'])
try {
  await host.graph.apply([{
    entity: { eid: 't1' },
    task: {},
    doc: { title: 'Add the sign-up page' },
  }])
  equal((await host.graph.read('.task.status=open')).length, 1)
} finally {
  await host.close()
}
```

[`compose(config, roles)`](./host.ts) opens yak.sh's resources and calls
[@yaks/host's assembly](../host/README.md#assembly). It performs these steps:

1. Imports, from each configured plugin, the facets of the roles given. Every
   process serves `graph`.
2. Combines vocabulary documents and keywords, rejecting duplicate component
   declarations.
3. Opens the SQLite graph, checks migration control, and binds storage with
   derived columns, backings of computed components, query extensions, optional
   entity numbers, and the full-text indexes. A host that may write brings the
   file to its composed schema first (below).
4. Builds the graph from plugins and the effect registry. Every process writes
   down the runs its commits owe, whatever roles it serves. An effect's `option`
   names the declaring plugin's boolean option, which must be `true` before any
   process owes that effect a run.
5. Joins tool declarations to their `runs` implementations; a declared tool
   without an implementation is an error. Serving `effects`, it handles each
   declared effect with the one plugin `./effects` that gives it code, usually
   the declaring plugin's own (a declared effect the config gives no code owes
   no run, and two plugins handling one is an error), and the tool runner's two
   effects for calls another process wrote.
6. Serving `web`, asks the plugin that hosts routes, if the config listed one,
   for the one handler this host answers with.
7. Creates the current process entity after registrations are ready, except for
   a read-only host (`readOnly: true`) or one composed with `process: false`. A
   write storage refuses as retryable is tried again with backoff, waited out on
   the `clock` option (an @yaks/fp `Clock`, the runtime's by default), which the
   host's graph and tool runner keep too.

**The schema follows the vocabulary**. Everything a graph's file needs is one
composed schema: migration control, blob storage, the store's component tables
and archetypes, each graph facet's `schema(host, options)` statements and the
full-text indexes. It has one print, and every host that may write compares it
with the prints the file has recorded (@yaks/sqlite `follow`). A recorded print
opens with no DDL and no write lock. A missing one adds what is missing (tables,
the columns a standing table lacks, indexes, full-text tables, filled), records
the print, and goes on. There is no installing step: a landing that grows the
vocabulary is on the file the first time a writer with the new code opens it,
`yak init`'s included. A pass only adds, so a process still running the older
code keeps its own print and finds nothing to change. A pass of five seconds or
more is reported as `SlowSchema`, with the statements that took the time.

A local read-only command opens SQLite with `readOnly: true`, records no
process, tool, call, claim or result, and invokes no write reply. Failed reads
return fault bundles without persisting them or writing telemetry to the graph.
It retains every configured graph facet and its addressing, scope and read
hooks. Attempts to apply, rehearse or admit a write refuse before writer hooks
can prepare external work. Read factories load before synchronous assembly
binding. Its connection can load native extensions to read installed indexes;
SQLite refuses any metadata writes. Semantic ranking uses the installed vector
index and scores vectors changed since its build beside its candidates. SQLite
still coordinates concurrent WAL readers through its shared-memory index; this
is not a database or WAL row write.

It returns a `Served` object: the `Host` fields — which include `roles`,
`tools`, `routes`, `handler`, `runner`, and `duties` — plus `fx` and `close`.
Nothing here binds a port. The `serve` tool does that, reading the handler off
the host it was composed into, and taking over the duties for as long as it
listens. `words(config)` ([`words.ts`](./words.ts)) reads the plugins' `./vocab`
alone: the vocabulary and the tools it declares, with nothing opened and none of
the code that opens a graph loaded.

Selected file-backed facets are loaded together as one module graph, so the
runtime traverses their shared dependencies once rather than once per dynamic
import. This happens for vocabulary discovery, composition, command discovery,
and portable views. It imports only the selected subpaths; tools stay lazy.
Unmapped packages use the ordinary JSR loader. An absent optional facet remains
absent; an exported facet that fails still fails the load.

A **runtime snapshot** is an immutable source tree a CLI command runs from. From
a Git checkout, every `yak` command runs in a runtime snapshot containing the
commit, its tracked edits and, beside such edits, its untracked files (nothing
committed imports one, so alone they change nothing), read while holding the
checkout's land lock shared (`@yaks/git/land`), so a launch never captures a
landing half done and never takes the index from one. The command runs in the
process that took the snapshot: that process loads only the land lock and the
launcher from the checkout, then imports the snapshot's own `yak.ts`, and Deno
resolves the snapshot's workspace through the snapshot's own `node_modules`.
Deferred tool imports read the snapshot too. A landing can add an export, change
a tool or remove a dependency while the running command keeps its own code. The
next launch uses the checkout's current code. Deno reads the checkout's
`deno.json` as the process starts, before the land lock; when a landing has
written it since, the command starts afresh from its snapshot in a process of
its own. JSR releases already have immutable sources.

Runtime snapshots live in numbered slots under `$XDG_CACHE_HOME/yak/runtime`
(otherwise `$HOME/.cache/yak/runtime`); `YAK_RUNTIME_CACHE` selects another
directory. A launch whose sources a slot already holds shares it. Otherwise it
rewrites the lowest slot no running process runs from, so a slot never changes
under a process, and its paths repeat: Deno's compiled modules and the CLI's
memo stay valid for every file the landing left alone. A command holds its
slot's `.live` lock while it runs, and a process started from a slot's `yak.ts`,
such as a duty worker, names the slot on its command line. Slots no process runs
from are removed at the next launch, so the cache holds one tree per running
version. Launchers take the cache's lock until their command holds its slot. A
detached duty worker starts from its web's snapshot and can outlive the web
command. The graph config, database and working directory retain their caller's
paths; file plugins and machine providers inside the source checkout follow the
runtime snapshot.

Where nothing serves the graph, a read starts from a **heap snapshot**
([`freeze.ts`](./freeze.ts)): the CLI and the config's plugins, loaded and
already run once over an empty graph, as Node's `--build-snapshot` keeps them.
The shim `bin/install` writes finds it in the shell and starts it, so the
command starts one runtime. It answers only when `git status` says the checkout
still holds the commit it was built at, with no tracked edits, and the config is
unchanged. It answers a command that only reads and succeeds; the CLI runs every
other line from its start. The first read that finds no snapshot for its commit
answers as usual and starts building one in the background. Snapshots are kept
under `$XDG_CACHE_HOME/yak/frozen` (otherwise `$HOME/.cache/yak/frozen`), one
for each checkout and config, and a machine with no `node` has none.

`@yaks/cli/memo` exports `remember(inputs, roots, make, options)` for derived
JSON data. A hit validates the source files before reusing the value; failed
derivations are never saved. `options.imports` can supply an explicit dependency
scanner when a caller already enumerates every source. `options.valid(value)`
can reject a cached value whose generated outputs were lost or changed.

```ts
import { remember } from '@yaks/cli/memo'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/file/memory'

let dir = memory()
let made = 0
let squares = () =>
  remember(['squares'], [], () => (made++, [1, 4, 9]), { dir })
equal(await squares(), [1, 4, 9])
equal(await squares(), [1, 4, 9])
equal(made, 1)
```

Command declarations and vocabulary documents are data. The CLI derives them
once and keeps an internal memo under `$XDG_CACHE_HOME/yak/cli` (otherwise
`$HOME/.cache/yak/cli`). Each command checks the configured plugins and the
contents of their facets, static dependencies and resolution config before
reusing it. Changing those inputs rebuilds the memo automatically; a missing,
damaged or unwritable memo uses ordinary discovery. A memo nothing has read for
a day, such as a deleted worktree's or a probe config's, goes at the next miss.
Nothing needs building or running beforehand. Vocabulary factories, selected
terminal controls and the facets for the process's roles still load their code
at runtime. A command imports its runtime, selected implementation and those
facets together; views join that import when the command will draw an answer.
Literal imports used to derive metadata are tracked too. Imports inside `run`
callbacks belong to invocation: the memo excludes those callbacks, and the
selected command loads their current code when it runs.

```ts
import { subpaths } from '@yaks/cli/facets'
import { equal } from '@yaks/testing'

let [words, absent] = await subpaths([
  ['@yaks/doc', 'vocab'],
  ['@yaks/doc', 'routes'],
])
equal(typeof words, 'object')
equal(absent, null)
```

## Duties

Working the effect pool and each plugin's `./service` export are duties: the
pool is the `effects` role's, and a service is the role named by its plugin. Any
number of processes work the pool at once, each claiming a run before it runs
it. Each service runs under a lease named for its owning package, so only one
process over a graph runs it at a time, and a process takes only the leases of
the roles it serves.

File hosts answer committed reads in read workers, including preflight, address
resolution, revision checks and journal polling. A first read starts its worker
and waits asynchronously; only the lookups a process makes to write itself in
are answered on its own connection, so its row never waits for a worker to
start. Two workers share every read, and a third takes only reads by key (`get`,
`revision`, `newest`), so those never wait behind a long query. A worker that
answers searches reads what its plugins `preload` as it starts and brings it
current every minute after (./refresh.ts), so a worker long idle answers its
next search as fast as a busy one. Writes and their transaction reads stay on
the owning connection; lock acquisition waits between attempts on timers. The
schema duty runs file upkeep, including planner statistics and index
maintenance, on a separate thread and connection. Shutdown drains its current
window before ending that thread.

```ts
import { compose, facet } from '@yaks/cli/host'
import { equal } from '@yaks/testing'

let ran = 0
let poll = { service: () => void ran++ }
let host = await compose(
  { db: ':memory:', plugins: ['@yaks/kernel', '@yaks/effects', 'poll'] },
  ['graph', 'poll'],
  (plugin, name) =>
    plugin != 'poll'
      ? facet(plugin, name)
      : Promise.resolve(name == 'service' ? poll : null),
)
// One pass under the service's lease, then the lease is released.
// `host.duties()` with no signal runs until the host shuts down.
await host.duties(AbortSignal.abort())
equal(ran, 1)
await host.close()
```

`yak serve` serves web without a duty thread in its process. It checks live
process roles and starts an independent `yak work --roles <missing>` for any
missing duties, using the current executable and module, detached, with null
output. Service leases remain singleton; duplicate effect workers are allowed. A
successfully started fallback worker drains when its requesting web process ends
(`work --tethered`): the web holds the worker's stdin open and never writes it,
so its close is the web's end on any platform, with no process table read.
Explicit `yak work` processes, including managed workers, are independent of web
shutdown. `yak work` composes the graph and duty roles directly; it drains when
interrupted, when its tether closes, or when its database file is removed or
replaced. It checks file identity every second. Its `--ready` file announces
that handlers and graph are assembled, its read lanes answer and its `realtime`
workers are up, not that an old service has surrendered its lease. Other command
hosts can still use a duty thread through [@yaks/threads](../threads/README.md);
[`duties.ts`](./duties.ts) only opens the yak.sh graph for the roles it is
handed. The same package works the pool and leased services for independent
`yak work` processes.

A web checks coverage, including with `--no-duties`: it reads the unexited
processes once, then follows the process rows its feed hears (what it hears
while that read is under way is folded into what the read found, since the read
may have looked first), and every second asks whether the pids of the processes
known to serve a duty still live; a store with no feed is read whole each
second. What is uncovered when the web starts, it starts at once, and the web
listens without waiting for those workers. A duty role lost after that has 30
seconds (`GRACE`) to be taken up again, as it is when systemd restarts a worker
in place; one still unserved then reports to the tracker's durable spool, before
an independent replacement is started. A replacement started sooner would race
the restarting worker for its service leases and hold them, on the web's code,
until the web ends. A process covers its roles only once its first row is
committed, and that row is stamped when its write begins: a first write of five
seconds or more is reported as `SlowFirstWrite`, with how long it waited for the
write lock and how its thread spent the time. Failed launches are reported and
retried; a draining process withdraws its duties before its in-flight work ends.
Config `duties: false` disables this too, for deliberately inert hosts.
Readiness names the worker's own process.

A process whose pid lives but whose main thread is held for good looks covered
here and serves nothing: its leases run out and no one takes them. So a process
given `--ready` pings systemd's watchdog from its main thread
([`watchdog.ts`](./watchdog.ts)) wherever its unit sets one, which
[`yak-unit-watchdog.conf`](./yak-unit-watchdog.conf) does (installed as
`<template>.service.d/watchdog.conf`): a thread held three minutes goes quiet,
systemd stops the process, its failure hook reports it, and the unit restarts.

A **process layout** is the config's `processes` list of systemd unit templates.
`yak work --process <unit>` selects that entry's `roles` (or all duties when
omitted), minus `except`. An explicit `--roles` selects duties instead, still
respecting the entry's exclusions. With no `--process`, work serves its given
roles or all duties. For example:

```json
{
  "processes": [
    { "unit": "yak-work", "except": ["@yaks/mail"] },
    { "unit": "yak-mail", "roles": ["@yaks/mail"] },
    { "unit": "yak-web" },
    { "unit": "yak-tracker", "optional": true },
    { "unit": "yak-tracker-web", "optional": true }
  ]
}
```

The worker templates run `yak work --process yak-work` and
`yak work --process yak-mail` over the same config, each with its own
`--ready %t/<unit>-%i.ready`. Web templates run
`serve --no-duties --share --ready <file>`. A separate tracker template may use
its own config. `yak restart --config <path>` rolls exactly that config's
process layout; entries marked `optional` roll only when active. Without a
process layout it rolls the primary worker and web and active tracker units.
`yak restart` queues a supervised ready-first handover and returns in seconds.
`yak restart --config /path/to/yak.json` selects its process layout. Its
`yak-restart-<uuid>.service` job warms one replacement at a time in the
background to limit CPU contention. It starts each replacement from its unit
template, waits for its readiness file, and queues the old units' stops before
starting the next role. Its journal says which units it started, how long each
took and which it is stopping.

`yak land --restart=web,work` lands a committed branch and queues a handover of
only the named units for the local config. It validates the unit names before
landing. A failed landing or push to a configured upstream does not queue a
restart. The CLI reports a queue failure separately from a landing failure.
Systemd reports failures in the queued handover as unit failures. To retry just
the handover, use `yak restart --only=web,work --replace=web,work`.

A role whose running units already run what a replacement would is left running,
so a landing that touched one package interrupts only the processes that load
it. A process given `--ready` keeps a code record beside its ready file
(`<unit>-<instance>.code`, ./code.ts): the tree it runs from, the modules it
imported by a computed specifier (a plugin's facets, the bundler and the browser
modules it bundled), the files it read in that tree, and its config's digest.
Once its imports have been quiet for ten seconds, the process computes its own
module graph by `deno info` in its tree and keeps the files it reaches in the
record too; its tree never changes, so the graph holds while it runs. The
handover proves the record against its own tree as the test runner proves a
pass: the module graph of the record's roots, literal dynamic imports included,
taken from the record and computed only for the roots it does not cover, with
every file it reaches, the `deno.json` and `package.json` over each, the lock
and every file read, compared byte for byte. A unit with no record, or one that
cannot be proved, is replaced, and its journal line says why each old unit went.

The handover is `restart()` in [`restart.ts`](./restart.ts). With stand-ins for
systemd and the ready files, each role's replacement is started and ready before
its old unit is stopped. The next `yak-work` handover waits for the previous
worker to exit, for as long as that worker may take to leave
([`drain.ts`](./drain.ts) `LEAVING`) and a minute more. An optional role absent
from the active units is started if `default.target` wants one of its instances
or if the caller selects it:

```ts
import { restart } from './restart.ts'
import { equal } from '@yaks/testing'

let done: string[] = []
await restart({
  runtimeDir: '/run/example',
  processes: [{ unit: 'yak-work' }, { unit: 'yak-web' }],
  lock: () =>
    Promise.resolve({
      read: () => Promise.resolve(''),
      write: () => Promise.resolve(),
      close: () => {},
    }),
  run: (_command, args) => {
    let [verb, unit] = args.filter((a) => !a.startsWith('--'))
    if (verb == 'start' || verb == 'stop') {
      done.push(`${verb} ${unit.replace(/@.*/, '')}`)
    }
    return Promise.resolve({
      code: 0,
      stderr: '',
      stdout: verb == 'list-units'
        ? (args.includes('yak-web@*.service')
          ? 'yak-work@old.service\nyak-web@old.service\n'
          : 'yak-work@old.service\n')
        : '',
    })
  },
  ready: () => Promise.resolve(true),
  stale: () => Promise.resolve('a.ts differs'),
})
equal(done, [
  'start yak-work',
  'stop yak-work',
  'start yak-web',
  'stop yak-web',
])
```

A worker is ready once its pool and graph are assembled, its read lanes answer
and the `realtime` workers of its config
([@yaks/host](../host/README.md#workers)) are up, or have failed to start and
been reported; the old worker drains its steps in flight. A web listens on the
old web's shared port before that web stops taking requests
([@yaks/api](../api/README.md)). Inactive optional units stay untouched. A
second restart waits for the running handover, then coalesces into a later one
that began after it was called, or else rolls again, so it always ends with code
at least as new as its caller's. Each replacement has two minutes to become
ready. If a replacement fails to become ready, its predecessors keep serving and
the handover cleans up that candidate. The job reports failures through the
ordinary `unit failure` tracker spool. The report captures the candidate's
systemd state before cleanup unloads its instance. Nobody waits on that job
before finishing a landing.

`yak --no-duties` turns inline duties off for a host that stays up: it takes no
lease, works no effects, and runs neither the services nor the start-up passes
`@yaks/session` and `@yaks/spawn` hold a lease for; what it commits is left
written down for another host. `yak --no-duties serve` answers requests while
independent workers do the duties; its monitor starts one if needed. Config
`duties: false` disables inline duties and external recovery for an inert host.

`stop()` winds a host down with the graph still open: it aborts `host.stopping`,
so the duties stop, a server takes no new request and a transcript starts no new
step, and it leaves the pool, claiming no new run. `close()` does the same,
closes the duty thread, waits for every effect the host started to finish, and
after thirty seconds says in the log which ones it is waiting on, repeating
every thirty seconds ([`drain.ts`](./drain.ts)); then it ends every call its
runner is still running as `interrupted{code}`, releases leases, records the
process exit, and closes SQLite. A graph-only CLI writer neither starts nor
drains an effects pool; it records owed effects for a worker. A prompt drain
prints nothing. What a run left owed is the next worker's. Plugin timers and
loops should listen to `host.stopping` or the signal passed to `service`.

An interrupt winds a command down (`@yaks/process/wind`, wired in
[`yak.ts`](./yak.ts)): a SIGTERM, SIGINT or SIGHUP, or Ctrl-C in a terminal app.
The first stops every graph the command opened, so `yak serve` stops taking
requests, answers the ones in flight and returns, and the command closes the way
it always does once its effects have finished, exiting with the interrupt's code
(143, 130, 129) rather than its own. A supervisor can then tell a signalled
process from one that left for its replacement, which exits 0. Nothing here puts
a deadline on that for interactive commands. A web that has answered every
request it admitted waits five seconds more to write its own closing records,
then exits without them, naming whoever holds the graph's write lock; the next
process to bury the dead writes its ending. A second interrupt ends their duty
thread where it stands, closes with that interrupt's code and exits.

`yak work` gives in-flight session steps five minutes to finish after shutdown
starts, while its replacement takes new work: a step cut off is asked again from
its start, and one at high effort can think for minutes. A step still waiting
then hands its admitted request back with its recorded output. 45 seconds later
the worker fences any remaining effect claims and hands them back for recovery
at its deadline, five seconds after that. It exits with a failure if the drain
reaches that point, even if the handoff write is blocked. The replacement can
recover the durable claims when their leases expire.

## Shared command grammar

Import `@yaks/cli/grammar` for command parsing and completion in a browser or
another host that does not need the CLI runtime. Both functions read the same
`Grammar` descriptors: command names, `inputSchema`, optional `positional`, and
`short` on input properties. A final positional suffixed `...` takes every
remaining bare word. A browser caller does not need a separate argument parser.

```ts
import { argsFor, complete, type Grammar } from '@yaks/cli/grammar'
import { equal } from '@yaks/testing'

let greet: Grammar = {
  name: 'greet',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', enum: ['Ada', 'Lin'] } },
    required: ['name'],
  },
}

equal(await argsFor(greet, ['--name=Ada']), { name: 'Ada' })
equal(await argsFor(greet, ['--name', 'Ada']), { name: 'Ada' })
equal(await complete([greet], 'greet --name A'), ['Ada'])
```

`argsFor(tool, argv, reads?)` returns a promise of the typed, validated argument
object, including schema defaults. It accepts `name=value`, `--name=value` and
`--name value`, declared short options, boolean flags, positional arguments, and
repeated list options; `--` ends option parsing. Invalid input throws `Usage`.
File and stdin expansion (`@path`, `-`, `@-`) happens only when the host
supplies `Reads{file, stdin}`; without it, those words stay literal.

A property marked `secret: true` (a key, a password) is never an argument:
naming it on the line is a `Usage`. With `Reads` it is read from
`reads.hidden(prompt)`, which the command supplies at a terminal, and otherwise
from stdin, trimmed. `@yaks/cli/hidden` exports that masked reader (`hidden`,
`readHidden`).

`complete(tools, line, look?)` returns a promise of whole replacement words, not
suffixes. `line` may be a string or a words array. It offers commands, options
and schema values (enums, booleans and examples), recognizing both option-value
forms. Optional `Lookup{ids, hits}` callbacks supply entity IDs and full-text
matches without putting graph IO in the grammar.

`readHidden` takes the bytes from anywhere, so a paste can be shown without a
terminal:

```ts
import { readHidden } from '@yaks/cli/hidden'
import { equal } from '@yaks/testing'

let chunks = [new TextEncoder().encode('\x1b[200~key-123\x1b[201~\r')]
let shown: boolean[] = []
let line = await readHidden(
  () => Promise.resolve(chunks.shift() ?? null),
  (masked) => shown.push(masked),
)
equal(line, 'key-123')
equal(shown, [true])
```

## The command line

`cli(commands, opts)` parses and runs one command and returns an exit code:

| Code | Meaning                                        |
| ---- | ---------------------------------------------- |
| `0`  | Success                                        |
| `1`  | A tool or server refused or failed the request |
| `2`  | Invalid command-line usage                     |

A program with commands of its own passes them in, with `helpTool` for its help
page:

```ts
import { cli, type Command, helpTool } from '@yaks/cli'
import { equal } from '@yaks/testing'

let lines: string[] = []
let opts = {
  name: 'greeter',
  env: () => undefined,
  out: (line: string) => void lines.push(line),
  note: () => {},
}
let greet: Command = {
  name: 'greet',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string' } },
    required: ['name'],
  },
  run: ({ name }, c) => {
    c.out(`Hello, ${name}`)
    return 0
  },
}
let run = (...argv: string[]) => cli([helpTool(opts), greet], { ...opts, argv })

equal(await run('greet', '--name', 'Ada'), 0)
equal(lines, ['Hello, Ada'])
equal(await run('greet'), 2)
```

Commands earlier in the array take precedence. A graph's tools become commands
unless their `surfaces` leaves out `cli`. Tools with a noun and verb can be
written in either order, such as `yak task list` or `yak list task`. `yak` alone
prints a table for each place commands run: the config's graph, then the host
from the tool list already kept on disk, so it makes no request. A noun is one
row listing its verbs, cut with `… (N)` at the terminal's width; a single-word
command is a row with its title. `yak graph`, `yak graph --help`, and
`yak help graph` print the commands in the `graph` group.

`yak help --global` prints the options every command takes, drawn from the
`GLOBALS` schema in run.ts, which is also what `globals()` lifts off a command
line.

`yak help --check <files>` reads each file and lists every `yak <x>` it shows,
in inline or fenced code, whose `<x>` is not a command, as
`file:line  yak login  (did you mean: yak auth?)`, and exits 1 when it found
any. Over MCP, `help` with `{ "check": "<text>" }` answers the same list for
that text.

An argument value written as `@path` is read from that file; `-` reads from
stdin. Strings stay literal: `--body null` writes the word `null`, as does a
file containing that word. For a nullable input, `--clear <field>` supplies JSON
`null`; repeat it to clear several fields:

```sh
yak task update T-42 --clear blocked --clear priority
```

`yak apply <path>` reads a file holding a JSON array or newline-delimited JSON;
`-`, or no argument, reads stdin. For streamed input, it groups bundles into
batches of 50; `--dry-run` validates and reports the result while rolling back
the transaction.

`yak graph apply --restore` accepts supplied server-owned values, including
historical `at`, `by` and `via`, in the local graph a config names. Admission,
guards, rules, stamps, indexes and journaling still run; the current caller
writes the journal entry. `--check` rehearses the restoration and rolls it back.
The flag is refused when the command names a remote MCP server.

```sh
yak graph apply --config ./yak.json --bundles @history.json --restore --check
yak graph apply --config ./yak.json --bundles @history.json --restore
```

For a repair that must preserve provenance, `--restore --stamp=false` accepts
the supplied stamps without generating new ones. Guards, rules, reference
admission and journaling still run, and the journal records the current writer.

Remote authentication uses `$YAKS_TOKEN` when set. Otherwise,
`yak auth yaks.app` signs in through OAuth. The sign-in is a connection in the
configured graph, which needs @yaks/connections among its plugins; `yak init`'s
config has it. A machine with no graph creates a small personal graph in its CLI
state directory on its first `yak auth`.

`--as <account>` is optional on commands that reach yaks.app. An agent session
on the shared box defaults to `checks@bot.yak.sh`. Select `--as admin` for
platform operations. For other CLI calls, the connection whose account matches
the configured person's own address wins, with the oldest connection as
fallback. `YAKS_TOKEN` still supplies a sandbox bearer without opening a graph.

A flag a command declares as its own argument is that command's once its name
has been typed; before the name it is still the program's. This selects the
installer's account and names the copy `my-books`:

```sh
yak --as installer app_install --name reading-list --as my-books
```

Omit the second `--as` to let `app_install` choose the copy's address.

`yak auth` opens a browser and signs in to a live service:

```ts ignore
import { main } from '@yaks/cli/main'

await main(['auth', 'yaks.app'])
```

On a box whose @yaks/admin plugin names a `forward` endpoint, the account picks
the route:

```ts
import {
  adminForward,
  boxAccount,
  CHECKS_ACCOUNT,
  forwarded,
} from '@yaks/cli/account-forward'
import { equal } from '@yaks/testing'

let config = {
  plugins: [{ use: '@yaks/admin', with: { forward: 'http://127.0.0.1:9/f' } }],
}
equal(boxAccount(config, undefined, true), CHECKS_ACCOUNT) // an agent session
equal(boxAccount(config, undefined, false), undefined) // a person
let credential = adminForward(config, 'admin')
let sent = forwarded('https://yaks.app/mcp', credential, false, {})
equal(sent.url, 'http://127.0.0.1:9/f?url=https%3A%2F%2Fyaks.app%2Fmcp')
```

A local plugin can explicitly bind a global flag to one of its tool inputs by
exporting `globals` from its `./cli` facet, keyed by tool name. For example,
`export let globals = { admin_fee: ['as'] }` supplies the selected account to
`admin_fee`'s `as` input. Commands passed directly to `cli` declare the same
binding on `Command.globals`.

A local plugin's `./cli` facet can also export `tools`, keyed by an existing
tool name. Each callback receives validated arguments and the CLI context,
without opening a graph. Returning an exit code finishes the invocation;
returning `undefined` delegates to the ordinary tool runner. Remote calls always
use the graph tool. For example, `@yaks/session` answers prompt timing from the
local transcript and delegates session creation to the graph:

```sh
echo '{"hook_event_name":"UserPromptSubmit"}' | yak session context --hook -
```

| File                           | Contents                                                                |
| ------------------------------ | ----------------------------------------------------------------------- |
| `accounts.json`, `accounts.db` | The personal account graph on a machine with no configured graph        |
| `secrets/`                     | Private vault beside the account graph; no token in graph text          |
| `tools.json`                   | Per-host tool schemas, protocol version, roster version, and vocabulary |

The tool cache avoids an MCP round trip for ordinary calls. A server response
that reports a changed roster invalidates the cache, and an `about` naming a
version the cache is not stamped with lists the tools again and stamps them with
it. A command line the cached schema refuses, such as an argument a release
added, is read against a fresh list once before it is refused.

## Showing a tool's answer

`registry(plugins, load)` from `@yaks/cli/answer` collects the views of those
plugins, and `printed` draws an answer as text. `show` from `@yaks/cli/terminal`
also fetches what the drawing refers to:

```ts
import { printed, registry } from '@yaks/cli/answer'
import { pluginViews } from '@yaks/cli/facets'
import { words } from '@yaks/cli/host'
import { show } from '@yaks/cli/terminal'
import { prepared } from '@yaks/render'
import { equal } from '@yaks/testing'

let plugins = ['@yaks/kernel', '@yaks/doc', '@yaks/task']
let { vocab } = await words({ db: ':memory:', plugins })
let views = await prepared(await registry(plugins, pluginViews))
let answer = [{
  entity: { eid: '6f1c2b9e-0000-4000-8000-000000000001' },
  task: {},
  doc: { title: 'Add the sign-up page' },
}]
let text = printed(views, vocab, answer)
equal(text.endsWith('Add the sign-up page open'), true)

let lines: string[] = []
await show(
  { tui: false, out: (line) => void lines.push(line) },
  views,
  vocab,
  answer,
)
equal(lines, [text])
```

## A workspace's install

`@yaks/cli/dependencies` reads a workspace's members from its `package.json`:

```ts
import { members } from '@yaks/cli/dependencies'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/file/memory'

let root = memory({
  'package.json': JSON.stringify({ workspaces: ['./packages/*'] }),
  'packages/shop/package.json': '{}',
})
equal(members(root), ['packages/shop'])
```

## Pages for plugin routes

`@yaks/cli/page` serves what a plugin's `./routes` answer a page with. `kept`
answers an address with a body made once and kept for the process. It is
bounded, made again on the next request after a failure, and ended as its host
closes:

```ts
import { kept } from '@yaks/cli/page'
import { equal } from '@yaks/testing'

let made = 0
let script = kept(
  '/app.js',
  'text/javascript',
  async () => `let n = ${++made}`,
)
let get = async () => (await script(new Request('http://box/app.js'))).text()
equal(await get(), 'let n = 1')
equal(await get(), 'let n = 1')
```

`bundle(entry, signal)` makes a page's script and everything it imports into one
browser module with esbuild and Deno's module resolver, from a file or from an
entry written for the host (`Written`: its code, and where its imports resolve
from). `split(entries, signal)` makes several of a checkout's page scripts in
one build, what they share in chunks they import from the site's `/_yak/`
(`imports` reads which). The chunks are few and large (`layers.ts`), at most
about one for each script, so a phone waits on fewer files; a page may fetch a
little code that only another of the scripts uses. esbuild loads only when a
body is made, so a host that serves only bodies a release made ahead downloads
none. @yaks/web serves the application its plugin config chooses through a
contributed `./web` facet, such as @yaks/browse.

```ts
import { bundle } from '@yaks/cli/page'
import { match } from '@yaks/testing'

let code = `let name: string = 'Ada'; document.title = name`
match(await bundle({ code, at: new URL(import.meta.url) }), /Ada/)
```

## Exports

| Import path                 | Exports                                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@yaks/cli`                 | Command parsing and running (`cli`, `helpTool`), schema conversion, display and completion, MCP transport, token and tool-list storage, config reading. Importing it starts nothing. |
| `@yaks/cli/grammar`         | The command grammar and completion with no runtime IO, for a browser: `argsFor`, `complete`, `Grammar`, `Reads`, `Lookup`, `Prop`, `Schema`.                                         |
| `@yaks/cli/main`            | What the `yak` command runs: `main(argv, extra)`, its built-in commands, and the `YAK`, `TOOLS` and `HOST` defaults.                                                                 |
| `@yaks/cli/yak`             | The executable module, which starts `main` from a runtime snapshot.                                                                                                                  |
| `@yaks/cli/config`          | Reading a config: where its graph is and the plugins it names. It imports no plugin.                                                                                                 |
| `@yaks/cli/host`            | `compose`, `words`, the facet loader, and the `Host` types of [@yaks/host](../host).                                                                                                 |
| `@yaks/cli/facets`          | Loading one plugin subpath: `subpath`, `subpaths`, `exported`, `located`, `pluginViews`, `pluginTui`.                                                                                |
| `@yaks/cli/vault`           | `fileVault` and `vaultOf`, the vault kept in private files.                                                                                                                          |
| `@yaks/cli/memo`            | `remember`, derived JSON data kept until its sources change.                                                                                                                         |
| `@yaks/cli/page`            | `kept`, `bundle`, `split` and the helpers for bodies made ahead.                                                                                                                     |
| `@yaks/cli/answer`          | Drawing a tool's answer through plugins' views, in a page or a terminal.                                                                                                             |
| `@yaks/cli/terminal`        | `show`, an answer prepared and printed as text.                                                                                                                                      |
| `@yaks/cli/dependencies`    | A workspace's members and its install: `members`, `stale`, `installed`.                                                                                                              |
| `@yaks/cli/install`         | The installer: run it and `yak` is on PATH at the installer's own release, under a config that lets Deno resolve that release the day it publishes.                                  |
| `@yaks/cli/release`         | That config (`released`), for anything else that resolves a release from JSR.                                                                                                        |
| `@yaks/cli/account-forward` | Routing platform requests through a private admin sign-in: `boxAccount`, `adminForward`, `forwarded`.                                                                                |
| `@yaks/cli/hidden`          | The masked reader for secret arguments: `hidden`, `readHidden`.                                                                                                                      |

## App commands

Application commands use `yak command <name> [arguments] --app <app>`, or the
short form `yak <app> <name> [arguments]`, as the selected yaks.app connection.
The command's `vocab.json` declares `positional` beside `input`, with a final
`...` suffix for every remaining bare word, and `short` on the input property it
shortens. Without `positional`, it takes only named arguments (`name=value` or
`--name value`). Its input schema decides each value's type; `@path` reads a
file and `-` reads stdin. `--app` selects an app when several share a command
name. A graph tool with the same command name takes precedence.

The same optional `--as` selects an account for connector tools and app
commands; no separate admin forwarding command is needed.

```sh
yak app_list --space checks --as checks
yak app_errors --space checks --app vale --as checks
```

With a stand-in for yaks.app that has one app, `recipes`, declaring
`add_recipe`:

```ts
import { appStray, appTools, cli } from '@yaks/cli'
import { equal } from '@yaks/testing'

let ran: unknown[] = []
let input = {
  type: 'object',
  properties: { title: { type: 'string' }, serves: { type: 'integer' } },
}
let commands = [
  { name: 'add_recipe', at: 'recipes', input, positional: ['title'] },
]
let lines: string[] = []
let yak = (...argv: string[]) =>
  cli(appTools, {
    argv,
    env: () => undefined,
    out: (line) => void lines.push(line),
    stray: appStray,
    ask: (method, params) => {
      if (method == 'tools/list') return Promise.resolve({ tools: [] })
      let { name, arguments: args } = params as Record<string, unknown>
      if (name == 'commands') {
        return Promise.resolve({
          content: [],
          structuredContent: {
            result: [{ entity: { eid: 'c' }, output: { value: { commands } } }],
          },
        })
      }
      ran.push(args)
      return Promise.resolve({ content: [{ type: 'text', text: 'Added' }] })
    },
  })

equal(await yak('recipes', 'add_recipe', 'Lemon cake', '--serves', '4'), 0)
equal(await yak('command', 'add_recipe', 'Scones', '--app', 'recipes'), 0)
equal(ran, [
  {
    name: 'add_recipe',
    app: 'recipes',
    args: { title: 'Lemon cake', serves: 4 },
  },
  { name: 'add_recipe', app: 'recipes', args: { title: 'Scones' } },
])
equal(lines, ['Added', 'Added'])
```

### Reporting outside the watched graph

`tracker: {spool: "tracker-spool"}` names the file spool relative to the config
file. Hosts report unexpected tool, effect, request and duty failures there,
tagged with their handler and target. Reports contain no letter or tool
arguments and open no tracker database. The separate @yaks/tracker role imports
the spool using its own config and database. Its configured remote tracker
receives failures through signed intake before the spool is acknowledged, so an
outage leaves failures ready for retry. The task graph keeps no tracker error
rows. Console telemetry remains enabled.

A "database is locked" report also names the process holding the graph's write
lock and what its main thread is waiting on, where Linux lists it
(`/proc/locks`), or says why the lookup failed.

```ts
import { reporter } from './report.ts'
import { readDirSync } from '@yaks/file/io'
import { equal } from '@yaks/testing'
import { memory } from '@yaks/file/memory'

let spool = `${memory()}/spool`
let report = reporter({ plugins: [], tracker: { spool } })
await report(new Error('the mail poll failed'), { tags: { step: 'poll' } })
await report.close()
equal([...readDirSync(spool)].length > 0, true)
```

The daily `bin/backup` uses this same reporter for nonzero exits, including its
hard timeout. Its supervisor stays outside the bounded backup child, forwards
stdout and stderr to the cron log, and retains only the last 8 KiB of stderr in
the error. The report has `during.kind=backup` and `job`, `exit_code` and
`elapsed_seconds` tags. When available, `backup_progress` gives the last 12
stage starts and timings, without paths or arbitrary command output.
`elapsed_seconds` is how long the run lasted, in whole seconds: at least its
limit (`YAK_BACKUP_TIMEOUT`, 75 minutes by default) when the timeout ended it,
less when someone stopped it before its limit. Intake groups it into a bug like
other yak.sh errors. A successful backup writes no report. Reporting failure
never changes the backup's exit code. A restore (`bin/backup restore`) is a
person's: it runs unbounded and reports nothing. The newest seven completed
nights stay in `snapshots/`; older and incomplete nights move to
`trash/snapshots/`. A backup that completes deletes nights moved there more than
30 days ago. `bin/backup restore <new dir> trash/<night>` restores a completed
trashed night. Copies are staged in `backup-staging/` beside the real `yak.db`,
wherever `~/.yak/yak.db` links to, unless `YAK_BACKUP_SNAPSHOT_DIR` names a
directory. Failed and interrupted local snapshot work moves into private records
in `backup-failures/` there, or in `YAK_BACKUP_TRASH_DIR`, with its original
path, time and bytes. The filesystem `restore(record)` operation recovers it.
Interrupted runs discard raw database copies when the retained compressed copy
decodes to the same bytes. Unique local snapshots are kept.

Before copying databases, the nightly job trims local filesystem trash to 8 GiB,
process output trash to 2 GiB, and the selected build and download caches to 8
GiB combined. It evicts older entries first and preserves entries modified
within the last day.

The existing cron command invoking `bin/backup` needs no change. It reads the
yak.sh config (`$YAK_CONFIG`, otherwise `$HOME/.yak/yak.json`) only for
reporting, and the vault only for the R2 key pair and the tracker's secret; it
opens no graph. Each run ends by posting a receipt to the tracker that config's
`@yaks/tracker` names as `remote`, which reports a night with none
([@yaks/tracker](../tracker/README.md#backup-receipts)). To use another spool,
set `YAK_CONFIG=/path/to/yak.json` on that cron command. Run under
`systemd-cat -t yak-backup`, its output is read with `journalctl -t yak-backup`.
`YAK_BACKUP_BOUND` is internal to the supervised child, not a cron setting.

`bin/offsite.ts <directory>` copies files the graph does not hold to storage at
another company, encrypted first with restic. The directory lists the
`repository`, `paths` and `excludes`, and may have a `gather` script that
fetches files from other machines. It reads `OFFSITE_KEY_ID`,
`OFFSITE_APPLICATION_KEY` and `OFFSITE_PASSWORD` from the vault, or from the
environment away from the box. It keeps 7 daily, 4 weekly and 12 monthly copies.
A failed step doesn't stop the others; the run then exits 1 and reports to the
tracker. Each night posts a receipt as `bin/backup` does.
`bin/offsite.ts <directory> restore latest --target <new dir>` restores, and any
other restic command works the same way.

### yak.sh request traces

Every yak.sh host records request, effect and apply span trees in memory. HTTP
`/query`, `/apply`, the web UI's applies, socket messages (`ws subscribe`,
`ws unsubscribe`, `ws relay`, `ws message`) and subscription refreshes
(`ws
refresh`) retain phase, plugin and SQL ancestry. A reader thread returns
its query/SQL tree and counts to the requesting server; it does not send a
duplicate trace. A streamed import has an independent `http stream apply` root
lasting through the whole import rather than only the HTTP response head.

Only selected completed roots go to `tracker.spool`: work strictly over 10,000
rows read or written, an armed capture, or an ordinary random sample. Automatic
traces are admitted once per operation and code name per rolling hour in a host;
suppressed repeats accompany the next admitted trace as root `repeats{n}`.
Captures and samples bypass that automatic quota. Sampling defaults to zero.
Unselected trees stay in memory only: no extra SQL, projection or delivery. A
tree is held until its root ends, so one whose root outlives its work (an effect
that watches for the life of the process) is cut back past `4 × TRACE_MAX_SPANS`
spans to the ones `@yaks/timing`'s `held` names. Open spans are never cut, so a
tree still large after a cut is cut again only once it has doubled. There are no
per-minute timing rows. Traces use `@yaks/timing`'s span entities and
independent metric components, not JSON trees in the watched store.

Arm the next operations without opening the database:

```sh
yak trace --config /path/to/yak.json --next 3
yak trace --config /path/to/yak.json --rate 0.01
# Only the already-running web server consumes this capture:
yak trace --config /path/to/yak.json --process <serve-pid> --next 3
# Disable ordinary sampling for that process:
yak trace --config /path/to/yak.json --process <serve-pid> --rate 0
```

`--next` replaces the remaining capture count; omitted settings are unchanged.
`--rate` is a probability from zero to one. Without `--process`, next captures
are shared across processes over that database. A PID-specific rate overrides
the shared rate; PID-specific pending captures are consumed before shared ones.
`--profile --process <pid>` writes the next finished minute of that web's or
worker's main-thread stacks, sampled at 10 Hz, to `<db>.<pid>.cpuprofile`: what
keeps the thread busy when nothing holds it long enough to be reported. The
controls are persisted in `<db>.trace.json`, with advisory locking for capture
consumption and a 250 ms unref poll updating each host's cache. Idle requests
consult memory only. The command can arm an absent database and never opens or
creates it; the sidecar directory must be writable. Controls do not require a
service restart. To target the web server, use its `yak serve` PID, not a
`yak work` PID.

The separate tracker config must compose `@yaks/timing` beside `@yaks/tracker`
and its browser/inspect plugins. Both the watched config's `tracker.spool` and
the tracker service's `with.spool` name the same spool directory. Browse
`/?.trace` on the tracker for grouped traces and each trace's flamegraph and
places list.

Arming, and what an armed host delivers. The recorder here is given a stand-in
for the tracker's spool:

```ts
import { cli } from '@yaks/cli'
import { traceCommand, traceControl } from './trace_control.ts'
import { traces } from './traces.ts'
import { during, peek } from '@yaks/trace'
import { equal, until } from '@yaks/testing'
import { memory } from '@yaks/file/memory'

let db = `${memory()}/graph.db` // never opened
equal(
  await cli([traceCommand({ db, plugins: [] })], {
    argv: ['trace', '--next', '1'],
    env: () => undefined,
    out: () => {},
  }),
  0,
)

let control = traceControl(db)
let host = {}
let delivered: unknown[] = []
let recorder = traces(host, {
  process: crypto.randomUUID(),
  take: control.take,
  sink: (rows) => void delivered.push(rows),
})
let tracing = peek(host)!
during(tracing.begin({ kind: 'request', name: 'query' }), () => {})
// Selection reads the capture controls, so delivery follows the root's end.
await until(() => delivered.length == 1, { poll: 1, label: 'delivery' })
await recorder.close()
control.close()
```

### Reporting systemd unit failures

`yak unit failure <unit> --config <config>` is an `ExecStopPost` command. It
reads systemd's `SERVICE_RESULT`, `EXIT_CODE`, `EXIT_STATUS` and `INVOCATION_ID`
and writes a failed unit to the config's tracker spool without opening its
graph. This includes failures that the unit's main process cannot report itself,
such as a stop timeout or SIGKILL. A successful stop reports only when it leaves
its template with no other active instance ready (its
`$XDG_RUNTIME_DIR/<template>-<instance>.ready` file). Restarting or stopping the
only web in place with `systemctl` is that: every connection is refused until
another listens. A `yak restart` handover stops old units only once their
replacements are ready, and a user manager that is stopping stops everything, so
neither reports. Nor does a stop beside an instance systemd is bringing back
from a failure: a replacement that crashes while the old unit drains has its own
report. `yak restart` keeps a role whose units already run its code;
`yak restart --replace yak-work` hands that role over anyway, the ready-first
way to restart one role.

Install `yak-unit-handoff.conf` as `handoff.conf` in the drop-in directory of
every template whose instances run with `--ready` (`yak-web@.service.d`,
`yak-work@.service.d`, `yak-mail@.service.d`, `yak-tracker@.service.d` and
`yak-tracker-web@.service.d`) to cover direct systemd stops and in-place
restarts of each role. A template without it is the `SystemdUnitAlone` report:
`systemctl --user restart` of its only instance leaves nothing serving until it
comes back. Its `ExecStop` hook starts a peer and waits for it to be ready
before the role's last ready unit drains; a web's peer shares its port. After an
in-place restart, the peer drains once the restarted unit is ready: a worker or
a web given `--ready` leaves once a newer instance of its role is ready
(./lifetime.ts). One that leaves exits 0, so the drop-in sets
`Restart=on-failure`: restarted, it would supersede the unit it left to. A unit
sent SIGTERM by anything but systemd exits 143, so its template needs
`RestartForceExitStatus=143` to bring it back. The hook skips replacement when
the user manager is shutting down.

A service runs its checkout's `bin/yak`, never the `yak` on PATH, which any
install may replace. Each template names it twice: in `ExecStart=`, and in
`Environment=YAK_BIN=<checkout>/bin/yak`, which the handoff and failure drop-ins
run. A template whose processes start agents also sets
`Environment=DENO_INSTALL_ROOT=` to a directory of the agents' own, so a command
one installs with Deno lands there and not in your `~/.deno/bin`.

Install `yak-unit-worker.conf` as `worker.conf` in `yak-work@.service.d` and
`yak-mail@.service.d`. Every `yak work` gives itself up to 350 seconds to stop
and hand its claims back (./drain.ts), so systemd must wait longer than that
before it kills one, whichever roles it serves.

Install `yak-unit-web.conf` as `web.conf` in `yak-web@.service.d`. A stopping
web lets a model's reply it is streaming finish for up to five minutes after its
grace (@yaks/api `FINISH`); one with none open stops as soon as before.

Install `yak-unit-failure.conf` as `tracker.conf` in each user unit template's
drop-in directory (`yak-web@.service.d`, `yak-work@.service.d`,
`yak-mail@.service.d`, `yak-tracker@.service.d`, and
`yak-tracker-web@.service.d`). The report runs after the template's own
`ExecStopPost` lines, and systemd skips it when one of them fails, so each
carries `-` (`ExecStopPost=-/usr/bin/rm -f …`). The config must name the spool
consumed by tracker intake. Reload the user manager after installing the
drop-ins; use `yak restart` for a ready-first handover.

The same drop-in sets `CollectMode=inactive-or-failed`. Each handover starts a
new instance, so without it every failed one stays in
`systemctl --user --failed` until someone resets it. The tracker's bug and the
journal keep the failure.

`bin/limits` runs the servers in `yak.slice`, gives them the CPU before anything
else on the box, keeps them an 8 GB floor of memory for the yak.db pages they
read, and caps the memory and disk for everything else, so neither sessions'
tests nor bulk work can slow their reads. On the host it limits how much each
process may leave dirty, by its memory, so a capped job's queue cannot hold the
shared ext4 journal and a server waits only on its own writes. Each session gets
6 GB and all of them together 16 GB; a session over its cap loses its largest
process.

```sh
# Inside a systemd service's [Service] section:
ExecStopPost=/usr/bin/env ${YAK_BIN} unit failure %n --config %h/.yak/yak.json
```

What the command reports, with stand-ins for the journal and the spool:

```ts
import { reportUnit } from './unit_failure.ts'
import { equal, match } from '@yaks/testing'

let reports: [string, Record<string, string>][] = []
let report = (error: Error, tags: Record<string, string>) => {
  reports.push([error.name, tags])
  return Promise.resolve()
}
let journal = () => Promise.resolve('Fatal JavaScript out of memory')

await reportUnit(
  { unit: 'yak-web@a.service', result: 'signal', status: 'ABRT' },
  report,
  journal,
)
// A clean stop that leaves no other instance ready.
await reportUnit(
  { unit: 'yak-web@a.service', result: 'success', others: 0 },
  report,
  journal,
)
// A handover: another instance is ready, so nothing is reported.
await reportUnit(
  { unit: 'yak-web@a.service', result: 'success', others: 1 },
  report,
  journal,
)
equal(reports.map(([name]) => name), ['SystemdUnitFailure', 'SystemdUnitAlone'])
match(reports[0][1], { status: 'ABRT', stderr: /out of memory/ })
```

### Worker inspection and unit failures

`YAK_WORK_INSPECT=0 yak work --config /path/to/yak.json` starts a loopback
inspector on an automatically assigned port, printed by Deno. A fixed port
(`YAK_WORK_INSPECT=9237`) is for a single worker only: overlapping workers
during a ready-first handover cannot share it. Set profiling configuration only
on the worker being inspected, and remove it after profiling.

`yak unit failure <unit> --config /path/to/yak.json` is the ExecStopPost door.
It includes the last 40 journal lines (at most 8192 characters) from the failed
invocation as the `stderr` report tag. These units merge stdout and stderr in
the journal, so this includes both. If the user's journal has no output, it
tries `sudo -n journalctl` with the same unit, invocation and uid filters;
unavailable journal access never suppresses the exit metadata report.

systemd names the signal that ended a unit, never its sender. A unit that ended
by one, or wound down on a SIGTERM and exited 143, also reports `memory`, the
machine's memory, swap and memory pressure just after, and `killer`, what
earlyoom, systemd-oomd or the kernel logged about a kill in the two minutes
before. So does a unit its watchdog ended, whose `killer` reaches back six
minutes, past the three it was quiet for.

A unit on a machine without yak sends its exit here instead:
`yak unit failure
<unit> --machine <name> --exit -` reads the hook's
`SERVICE_RESULT`, `EXIT_CODE`, `EXIT_STATUS` and `INVOCATION_ID` from stdin as
`NAME=value` lines, then a blank line and the output. The Docker VM's image
publisher sends its failures this way
([workers/machine](../../workers/machine/README.md)).
