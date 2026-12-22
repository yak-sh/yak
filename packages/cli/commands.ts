// Remote tools and apps' commands use the same grammar as local commands.
// The outer command keeps only its selector flags; the receiving schema is
// fetched before the remaining words are parsed by argsFor.
import { uploads } from './files.ts'
import { valueIn } from '@yaks/tools/value'
import type { Bundle } from '@yaks/graph'
import { argsFor, type Grammar, type Reads, Usage } from './args.ts'
import type { Command, Ctx } from './run.ts'
import { printed } from './platform.ts'
import { Refused, type Rpc } from './rpc.ts'
import { type Result, saidBy } from './roster.ts'
import { type Listed, type Schema, spelling } from './tool.ts'

type AppCommand = {
  name: string
  at: string
  description?: string
  input: Schema
  positional?: Grammar['positional']
}

// The commands the apps this caller reaches declare, or one app's.
let appCommands = async (ask: Rpc, app?: string): Promise<AppCommand[]> => {
  let answer = await ask('tools/call', {
    name: 'commands',
    arguments: app ? { app } : {},
  }) as Result
  if (answer.isError) throw new Refused(saidBy(answer).text)
  let result = (answer.structuredContent as { result?: Bundle[] } | undefined)
    ?.result
  let commands = result && valueIn(result)?.commands as AppCommand[] | undefined
  if (!Array.isArray(commands)) {
    throw new Refused('commands returned no command schemas')
  }
  return commands
}

let ambiguous = (name: string, found: AppCommand[]): string =>
  `${name} is in ${found.map((t) => t.at).join(', ')} — choose one`

/** Fetch a tool's schema, parse its words with the CLI grammar, and call it.
 * Connector tools take precedence over the commands of reachable apps. The
 * caller supplies the RPC door, so login and admin account selection share
 * this whole path. */
export let toolCall = async (
  ask: Rpc,
  name: string,
  words: string[],
  o: { app?: string; reads?: Reads } = {},
): Promise<Result> => {
  let listed = await ask('tools/list') as { tools: Listed[] }
  let tool = listed.tools.find((t) => t.name == name)
  if (tool) {
    // The selected app is an argument only to a tool that takes one, and the
    // tool's own words come after it, so its own --app wins.
    let spelt = spelling(tool)
    let takes = o.app && spelt.inputSchema?.properties?.app
    let args = await argsFor(
      { name, ...spelt },
      [...takes ? ['--app', o.app!] : [], ...words],
      o.reads,
    )
    return await ask('tools/call', {
      name,
      arguments: await uploads(args, spelt.inputSchema, ask.upload),
    }) as Result
  }
  let commands = await appCommands(ask, o.app)
  let found = commands.filter((t) => t.name == name)
  if (!found.length) throw new Usage(`No tool or app command named ${name}`)
  if (found.length > 1) {
    throw new Usage(`${ambiguous(name, found)} with --app`)
  }
  let command = found[0]
  let args = await argsFor(
    { name, inputSchema: command.input, positional: command.positional },
    words,
    o.reads,
  )
  return await ask('tools/call', {
    name: 'command',
    arguments: { name, app: command.at, args },
  }) as Result
}

let called = async (
  c: Ctx,
  given: Record<string, unknown>,
  app?: string,
): Promise<number> => {
  let answer = await toolCall(
    c.ask,
    String(given.name),
    (given.args ?? []) as string[],
    {
      app: app ?? given.app as string | undefined,
      reads: c.reads,
    },
  )
  return printed(c, null, 'command', answer)
}

let ABOUT = `Run a connector tool or one of an app's own commands. ` +
  `--as selects a saved yaks.app account by its whole address or the part before @; ` +
  `\`yak connection list <owner>\` lists connections (owner id or name); use a yaks.app entry’s account. ` +
  `On the shared box, a session defaults to checks. Select --as admin for platform operations. ` +
  `Outside a session, it is your own email, else the oldest connection. ` +
  `Connector tools come first; \`yak commands\` lists app commands and their schemas. ` +
  `Use positionals and --flags; --app chooses an app when two share a command. ` +
  `Values follow the schema's types; @path reads a file and - reads stdin.`

let schema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    name: { type: 'string', description: 'the tool or app command to run' },
    app: { type: 'string', description: 'which app' },
    args: {
      type: 'array',
      items: { type: 'string' },
      description: 'the command’s arguments',
    },
  },
}

/** Remote tools and apps' commands, as subcommands of this program. */
export let appTools: Command[] = [{
  name: 'command',
  title: 'run a remote tool or app command',
  description: ABOUT,
  inputSchema: schema,
  positional: ['name'],
  forward: 'args',
  run: (args, c) => called(c, args),
}, {
  // `yak tool <name>` is how agents often guess it; it runs the same call
  // rather than reading "tool" as an app, and the usage page lists only
  // `command`.
  name: 'tool',
  title: 'run a remote tool or app command (also `yak command`)',
  description: ABOUT,
  inputSchema: schema,
  positional: ['name'],
  forward: 'args',
  offered: () => false,
  run: (args, c) => called(c, args),
}]

/** `yak <app> <command>`: only reached when no command or command noun claims
 * the first word, so a tool or noun of the same name always wins. The host is
 * asked whether it has an app of that name. It has none: nothing is returned,
 * and the word is an unknown one. It has one: the command is that app's own
 * declaration, so its help page and its errors are drawn from the command's
 * own schema, and the words left are the ones after its name. */
export let appStray = async (
  app: string,
  args: string[],
  c: Pick<Ctx, 'ask'>,
): Promise<{ verb: Command; args: string[] } | undefined> => {
  let name = args[0]
  if (!name || name.startsWith('-')) return undefined
  let all = await appCommands(c.ask, app)
  if (!all.length) return undefined
  let found = all.filter((t) => t.name == name)
  if (!found.length) {
    throw new Usage(
      `${app} has no command called ${name}. Its commands: ${
        [...new Set(all.map((t) => t.name))].join(', ')
      }.`,
    )
  }
  if (found.length > 1) throw new Usage(ambiguous(name, found))
  let [command] = found
  return {
    verb: {
      noun: app,
      verb: name,
      description: command.description ?? `a command of the ${app} app`,
      inputSchema: command.input,
      positional: command.positional,
      run: async (given, c) =>
        printed(
          c,
          null,
          'command',
          await c.ask('tools/call', {
            name: 'command',
            arguments: { name, app: command.at, args: given },
          }) as Result,
        ),
    },
    args: args.slice(1),
  }
}
