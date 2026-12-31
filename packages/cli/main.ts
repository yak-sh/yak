import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
// What the `yak` command (./yak.ts) runs. It has built-in subcommands — `help`, `work`, `restart`, `init`,
// `auth`, `apply` — and other subcommands are graph tools (local.ts),
// an MCP server's tools (platform.ts), plugin terminal controls, or an app's
// own commands (commands.ts). Either
// list costs something to gather, so run.ts asks for it only when the
// built-in subcommands did not match.
//
// `serve` is one of those tools, not one of these four: @yaks/api declares it
// and implements it, and a config that names that package as a plugin is a
// config whose graph can be served.
//
//   yak app_list
//   yak app_files --app recipes --path index.html --content @index.html
//   yak recipes add_recipe --title 'Lemon cake' --serves 4
//   cat bundles.ndjson | yak apply
//
//   yak --config yak.json task list   # asks its server, else opens that graph
//   yak land                          # the same, on the checkout you are in
//   yak serve --config yak.json       # the same, for a tool that stays up
//
// There is no server process to start. A config file names a graph — a SQLite
// file and the plugins that read and write it — and a `yak` command asks the
// `yak serve` already running over it, which holds those plugins loaded
// (./warm.ts). Where none is running, the command opens the graph, imports
// them, runs the tool in this process and exits. SQLite in WAL mode accepts as
// many writers as there are commands running, so nothing waits on a daemon
// somebody had to start. `--host` is for a graph this machine cannot
// open as a file, and then the command talks to that machine's MCP server at
// `/mcp`; `yak serve` is the process that answers one.
//
// Reading the server's tool list at run time is why this package contains no
// list of tools: the CLI cannot drift from the MCP server an agent is talking
// to, and a tool a release adds becomes a subcommand the day it ships without
// anybody publishing this package again.
//
// Exit codes are the contract a script reads: 0 succeeded, 1 the tool or the
// server refused, 2 the command line was wrong.

import { Usage } from './args.ts'
import { bundlesIn, chunks } from './apply.ts'
import { appStray, appTools } from './commands.ts'
import {
  cli,
  type Command,
  type Ctx,
  GLOBALS,
  globals,
  helpTool,
  type Opts,
} from './run.ts'
import { script, SHELLS, typed } from './complete.ts'
import { commands, listed } from './platform.ts'
import { cached } from './store.ts'
import { accountName, closeAccounts, personal } from './accounts.ts'
import {
  type Config,
  configFormat,
  configPath,
  names,
  ownConfig,
  read,
} from './config.ts'
import type { Served } from './host.ts'
import { naming, personOf, refreshed, starter } from './init.ts'
import { command as launchCommand } from '@yaks/process/command'
import * as held from './held.ts'
import { restorable } from './restore.ts'
import { pinned } from './release.ts'
import { unitFailureCommand } from './unit_failure.ts'
import { startCommand } from './start.ts'
import { feedbackCommand } from './feedback.ts'
import { gitCredentialCommand } from './git-credential.ts'
import { journalUpgradeCommand } from './journal_upgrade.ts'

// The entry point uses the same loaded modules to drain on interruption.
export { closeAccounts }
export { close, cut, stop } from './held.ts'

/** The platform this command talks to when it opens no graph of its own. */
export let HOST = 'yaks.app'

// `apply` is `graph_apply` fed from a stream. One batch is applied in one
// transaction, and a file of fifty thousand bundles is a bulk load rather than
// one transaction, so it is sent in chunks. It calls the same `graph_apply`
// every other subcommand would — the one implemented by the graph this command
// opened, or the one the MCP server it named lists — so a load goes wherever
// the rest of the session went.
let applied = async (
  args: Record<string, unknown>,
  c: Ctx,
): Promise<number> => {
  let tool = (await c.all()).find((t) => t.name == 'graph_apply')
  if (!tool) {
    throw new Usage(
      `${c.config ?? c.host} has no graph_apply to apply through`,
    )
  }
  // A dry run is the tool's `check`: every phase runs and the transaction is
  // rolled back, so the result is what would have been written.
  let dry = args['dry-run'] === true
  let asked = (bundles: unknown) =>
    tool.run({ bundles, ...(dry ? { check: true } : {}) }, c)
  if (args.bundles) return await asked(args.bundles)
  // The positional is a path, read here. `@path` and `-` are read for every
  // argument value of every subcommand before this runs (args.ts `inflate`),
  // so a value that opens with `{` or `[`, or is empty, is already the
  // bundles. Given no argument at all, read stdin.
  let said = typeof args.path == 'string' ? args.path : undefined
  let text = said?.trim() ?? ''
  let body: string
  if (said == undefined) body = await c.reads.stdin()
  else if (!text || text.startsWith('{') || text.startsWith('[')) body = said
  else {
    try {
      body = await c.reads.file(said)
    } catch (error) {
      if (!disk.isNotFound(error)) throw error
      c.note(`yak apply: no file at ${said}`)
      return 2
    }
  }
  let code = 0
  for (let bundles of chunks(bundlesIn(body))) {
    code = await asked(bundles) || code
    if (code) break
  }
  return code
}

// The code that lists a graph's subcommands (./subcommands.ts) and the code
// that opens one (./local.ts) are each imported by the first command that
// needs them, and by no other: the workspace runs with `lazy-dynamic-imports`
// (deno.json), because without it Deno walks every module a literal
// `import('./local.ts')` reaches as the program starts, whichever branch the
// run then takes.
let local = () => import('./local.ts')

// Where this command's tools come from: the graph a config names, opened here,
// or the MCP server the command named.
let table = async (
  c: Ctx,
  o?: { fresh?: boolean },
): Promise<Command[]> => {
  let commands = c.config
    ? await (await import('./subcommands.ts')).commands(c)
    : await listed(c, o)
  // Each says where it runs: the graph this config names, or the host.
  let place = c.config ?? c.host
  return commands.map((command) => ({
    ...(command.name == 'graph_apply'
      ? restorable(
        command,
        async (args, c) =>
          c.server ? c.server.leave() : (await local()).restore(args, c),
      )
      : command),
    place,
  }))
}

/** What `yak` itself is, besides the tools it lists. */
export let YAK: Opts = {
  name: 'yak',
  version: pinned['@yaks/cli'],
  host: HOST,
  nowhere: 'not signed in to yaks.app, and no graph on this machine: ' +
    '`yak auth yaks.app` signs you in, or `yak init` starts a graph here',
  more: table,
  // The box's own groups win over a roster's group of the same name.
  nouns: async (c) => ({
    ...(await cached(c.host, c.state))?.nouns,
    ...await (await import('./subcommands.ts')).nouns(c),
  }),
  elsewhere: async (c) => {
    let kept = await cached(c.host, c.state)
    // A roster cached before the server sent its group lines is listed again once.
    if (kept && kept.nouns === undefined) {
      kept = await (await import('./platform.ts'))
        .rosterOf(c.host, c.ask, c.state, true)
        .catch(() => kept)
    }
    return kept ? commands(kept) : undefined
  },
  account: (c) =>
    accountName(c.host, c.state, {
      config: c.config,
      as: c.as,
      agent: !!c.via,
    }),
  stray: appStray,
}

// `init` is the one command that runs before there is a graph: it writes the
// config a machine's own graph starts from (./init.ts) and makes the person
// who works there, so what they type is signed as them from the first command.
// It asks for nothing: the person is named from git's `user.name`, or else the
// login user, and confirming that name is the graph's first task, filed to
// them, which any agent that connects finds and asks them about. It never
// replaces a config unless forced: one already there is somebody's graph. A
// forced one is rewritten at this release with its graph and person kept, the
// old file saved beside it.
/** What making and naming the person reach outside themselves for. */
export type Machine = {
  open: (path: string) => Promise<Pick<Served, 'graph'>>
  whose: () => Promise<string | undefined>
}

let MACHINE: Machine = {
  open: async (path) => (await local()).opened(path, ['graph'], false),
  whose: () => whose(),
}

export let init = async (
  args: Record<string, unknown>,
  c: Pick<Ctx, 'config' | 'out' | 'note'>,
  machine: Machine = MACHINE,
): Promise<number> => {
  let path = c.config ?? system.env.get('YAK_CONFIG') ?? ownConfig()
  if (!path) {
    throw new Usage('no $HOME to keep a config in — name one with --config')
  }
  let dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.'
  let graph = (db: string) => db.startsWith('/') ? db : `${dir}/${db}`
  let old: Record<string, unknown> | undefined
  try {
    old = configFormat.read(JSON.parse(disk.readTextFileSync(path)))
  } catch (error) {
    if (!(error instanceof disk.errors.NotFound)) throw error
  }
  if (old && !args.force) {
    c.note(
      `${path} already exists, and yak init never replaces a config. ` +
        'yak init --force rewrites it for this release, keeping your graph.',
    )
    return 1
  }
  // A forced init never loses the config it replaces.
  let saved = old && `${path}.${new Date().toISOString().replaceAll(':', '-')}`
  if (saved) disk.copyFileSync(path, saved)
  if (old?.person) {
    let { config, replaced } = refreshed(old)
    disk.writeTextFileSync(path, JSON.stringify(config, null, 2) + '\n')
    c.out(
      `Rewrote ${path} for yak ${pinned['@yaks/cli']}. ` +
        `Your graph (${graph(config.db!)}) and your person are kept.`,
    )
    for (let line of replaced) c.out(`Replaced ${line}`)
    c.out(`The old config is at ${saved}.`)
    return 0
  }
  let person = crypto.randomUUID()
  let name = await machine.whose()
  disk.mkdirSync(dir, { recursive: true })
  try {
    disk.writeTextFileSync(
      path,
      JSON.stringify(
        starter(person, old?.plugins as Config['plugins']),
        null,
        2,
      ) + '\n',
      { createNew: !old },
    )
  } catch (error) {
    if (!(error instanceof disk.errors.AlreadyExists)) throw error
    c.note(`${path} already exists, and yak init never replaces a config.`)
    return 1
  }
  try {
    let host = await machine.open(path)
    await host.graph.apply([
      personOf(person, name),
      naming(person, name),
    ])
  } catch (error) {
    // A config naming a person its graph never made is worse than none: the
    // next `yak init` could not replace it.
    disk.removeSync(path)
    throw error
  }
  c.out(`Wrote ${path}. Your graph is ${graph(starter(person).db!)}.`)
  c.out(
    name
      ? `You are ${name}. If that is wrong, run: yak name "Your Name"`
      : 'No name was found for you. Run: yak name "Your Name"',
  )
  if (saved) c.out(`The old config is at ${saved}.`)
  c.out('Next: yak task list, then yak serve')
  return 0
}

// The name the person at this machine already goes by: git's `user.name`,
// else the login user, else none.
let whose = async (): Promise<string | undefined> => {
  try {
    let { code, stdout } = await launchCommand('git', {
      args: ['config', '--get', 'user.name'],
      stdout: 'piped',
      stderr: 'null',
    }).output()
    let name = new TextDecoder().decode(stdout).trim()
    if (code == 0 && name) return name
  } catch {
    // no git on this machine
  }
  return system.env.get('USER') || system.env.get('USERNAME') || undefined
}

// `name` renames the person who works in this machine's graph: their
// `doc.title`, which is how what they type is signed.
export let rename = async (
  args: Record<string, unknown>,
  c: Pick<Ctx, 'config' | 'out'>,
  machine: Machine = MACHINE,
): Promise<number> => {
  let path = configPath(c.config)
  if (!path) {
    throw new Usage('no graph on this machine yet: `yak init` starts one')
  }
  let name = String(args.name ?? '').trim()
  if (!name) throw new Usage('yak name <your name>')
  let eid = read(path).person
  if (!eid) throw new Usage(`${path} names no person`)
  let host = await machine.open(path)
  await host.graph.apply([{ entity: { eid }, doc: { title: name } }])
  c.out(`you are ${name}`)
  return 0
}

/** The command's built-in subcommands, which shadow a tool of the same name
 * from either list. */
export let own: Command[] = [
  {
    name: 'ui',
    title: 'Open the @yaks/ui style guide in this terminal',
    description: "Open @yaks/ui's style guide in this terminal: every part " +
      'in every variant, as /ui shows it in a browser, in each theme.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    // What it runs is imported when it runs: every command line lists this one.
    run: async () => {
      let { open } = await import('@yaks/tui/guide')
      await open()
      return 0
    },
  },
  unitFailureCommand,
  {
    name: 'unit_handoff',
    noun: 'unit',
    verb: 'handoff',
    description: 'Keep a systemd role served while its last ready unit drains',
    offered: (c) => names(c.config, 'processes'),
    positional: ['unit'],
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['unit'],
      properties: {
        unit: { type: 'string', description: 'the unit about to stop (%n)' },
      },
    },
    run: async (args, c) => {
      let runtimeDir = system.env.get('XDG_RUNTIME_DIR')
      if (!runtimeDir) {
        throw new Usage('yak unit handoff needs $XDG_RUNTIME_DIR')
      }
      let { beforeStop } = await import('./restart.ts')
      let said = await beforeStop(String(args.unit), { runtimeDir })
      if (said) c.out(said)
      return 0
    },
  },
  startCommand,
  feedbackCommand,
  gitCredentialCommand,
  journalUpgradeCommand,
  {
    name: 'mcp',
    description:
      'Connect a local MCP client over stdio, expanding its own @files',
    inputSchema: { type: 'object', additionalProperties: false },
    readOnly: true,
    run: async (_, c) => {
      let [{ bridge, stdio }, { createInterface }, { Readable }] = await Promise
        .all([
          import('./mcp.ts'),
          import('node:readline'),
          import('node:stream'),
        ])
      await stdio(
        createInterface({ input: Readable.from(system.stdin.readable) }),
        c.out,
        bridge(c.ask, c.reads.file),
      )
      return 0
    },
  },
  helpTool(YAK),
  {
    name: 'completion',
    description: 'Print the Tab completion script: ' +
      '`source <(yak completion bash)`',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['shell'],
      properties: {
        shell: {
          type: 'string',
          enum: [...SHELLS],
          description: 'the shell the script is for',
        },
      },
    },
    positional: ['shell'],
    readOnly: true,
    run: (args, c) => (
      c.out(script(args.shell as typeof SHELLS[number], YAK.name)), 0
    ),
  },
  {
    // What the completion script calls on Tab. It reads only the lists
    // already on disk, so a Tab never waits on the network.
    name: 'complete',
    description: 'Print what could come next on a line, one word per line',
    offered: () => false,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['line'],
      properties: {
        line: {
          type: 'string',
          description: 'the line up to the cursor, the program name first',
        },
      },
    },
    positional: ['line'],
    readOnly: true,
    run: async (args, c) => {
      let { here, far } = await c.held().catch(() => ({ here: [], far: [] }))
      let said = await typed([...here, ...far ?? []], String(args.line), {
        options: Object.keys(GLOBALS.properties),
        rest: (words) => globals(words).rest,
      })
      if (said.length) c.out(said.join('\n'))
      return 0
    },
  },
  {
    name: 'version',
    description: 'the @yaks/cli release this is',
    inputSchema: { type: 'object', additionalProperties: false },
    readOnly: true,
    run: (_, c) => (c.out(YAK.version!), 0),
  },
  {
    name: 'work',
    description: 'Run the effects pool and plugin services without the web',
    offered: (c) => names(c.config, 'processes'),
    inputSchema: {
      type: 'object',
      properties: {
        ready: { type: 'string', description: 'Readiness file' },
        process: {
          type: 'string',
          description: 'Configured process unit name',
        },
        tethered: {
          type: 'boolean',
          description: 'Exit when stdin closes: the requesting process ended',
        },
        roles: {
          type: 'string',
          description: 'Only these comma-separated duties',
        },
      },
    },
    run: async (args, c) => {
      let path = c.config ?? ownConfig()
      if (!path) throw new Usage('yak work needs --config')
      let ready = typeof args.ready == 'string' ? args.ready : undefined
      let roles = typeof args.roles == 'string'
        ? args.roles.split(',')
        : undefined
      await (await local()).work(
        path,
        ready,
        roles,
        args.tethered === true,
        typeof args.process == 'string' ? args.process : undefined,
      )
      return 0
    },
  },
  {
    name: 'worker',
    description:
      "Run one of the config's workers, for the process that owns it",
    offered: () => false,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Which of the config’s workers' },
        as: {
          type: 'string',
          description: 'The entity its process is kept on',
        },
        socket: { type: 'string', description: 'Where it hears a ring' },
        door: { type: 'string', description: 'The socket of its store' },
        beside: {
          type: 'boolean',
          description: 'Started beside a full one: it ends once idle',
        },
      },
      required: ['name', 'socket', 'door'],
    },
    run: async ({ name, as, socket, door, beside }, c) => {
      let path = c.config ?? ownConfig()
      if (!path) throw new Usage('yak worker needs --config')
      // Before anything asks who this process is.
      if (as) (await import('@yaks/process')).become(String(as))
      let { worker } = await import('./worker.ts')
      await worker(path, String(name), String(socket), String(door), {
        beside: !!beside,
      })
      return 0
    },
  },
  {
    name: 'restart',
    title: "Restart the box's workers and webs, ready first",
    description:
      "Queue a ready-first handover of the box's workers and webs in the background",
    offered: (c) => names(c.config, 'processes'),
    inputSchema: {
      type: 'object',
      properties: {
        handover: {
          type: 'boolean',
          description: 'Run the supervised handover',
        },
        only: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Restrict the handover to these unit names or shorthands.',
        },
        replace: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Units to hand over even when they run this code. Accepts full names like yak-web or shorthand like web.',
        },
      },
    },
    run: async (args, c) => {
      let runtimeDir = system.env.get('XDG_RUNTIME_DIR')
      if (!runtimeDir) throw new Usage('yak restart needs $XDG_RUNTIME_DIR')
      let { restart, queue } = await import('./restart.ts')
      let path = configPath(c.config)
      let replace = Array.isArray(args.replace) ? args.replace.map(String) : []
      let only = Array.isArray(args.only) ? args.only.map(String) : []
      if (!args.handover) {
        c.out(await queue(runtimeDir, { config: path, replace, only }))
        return 0
      }
      c.out(
        await restart({
          runtimeDir,
          processes: path ? read(path).processes : undefined,
          replace,
          only,
        }),
      )
      return 0
    },
  },
  {
    name: 'init',
    description:
      "start this machine's own graph: write its config and make you its person",
    offered: (c) => !c.config,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        force: {
          type: 'boolean',
          description:
            'rewrite an existing config for this release, keeping its graph and person',
        },
      },
    },
    run: init,
  },
  {
    name: 'name',
    description:
      "rename yourself, the person who works in this machine's graph",
    offered: (c) => !!configPath(c.config),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          description: 'your name, as the graph knows you',
        },
      },
    },
    positional: ['name'],
    run: rename,
  },

  {
    name: 'apply',
    title: 'Apply bundles read as NDJSON',
    description:
      'apply bundles read as NDJSON, in transactions of 50; --dry-run ' +
      'reports what would be written and writes none of it',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: {
          type: 'string',
          description: 'a file of bundles; - reads stdin',
        },
        bundles: {
          type: 'array',
          description: 'one batch of bundles, inline',
        },
        'dry-run': {
          type: 'boolean',
          description: 'report what would be written, and write none of it',
        },
      },
    },
    positional: ['path'],
    destructive: true,
    run: applied,
  },
]

/** What a plain install carries, in precedence order. The apps' commands come
 * after this command's built-ins and before the graph's tools, because one of
 * those tools is `command` itself: the graph's version takes the app's
 * arguments as a JSON object, and the one here takes them the way a person
 * types them. */
export let TOOLS: Command[] = [...own, ...appTools]

/** One command line, from argv to an exit code, printing any refusal on the
 * way. A program with subcommands of its own passes them in, and they shadow
 * everything here. Whatever graph the command opened is closed when it is
 * done, and the exit code it returns is what its `process` row records as its
 * ending. */
export let main = async (
  argv: string[],
  extra: readonly Command[] = [],
  started: number = performance.now(),
): Promise<number> => {
  let code = 1
  try {
    let { configPath } = await import('./config.ts')
    if (
      argv.includes('auth') && !configPath() &&
      !argv.some((a) => a == '--config' || a.startsWith('--config='))
    ) {
      let path = await personal()
      argv = ['--config', path, ...argv]
    }
    return code = await cli([...extra, ...TOOLS], {
      ...YAK,
      argv,
      started,
    })
  } finally {
    await held.close(code)
    await closeAccounts()
  }
}
