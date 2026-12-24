// A fixed listing and dispatch pair for commands that apps and connected
// sources may change without changing an MCP connector's published roster.
import { addressed } from '@yaks/connections'
import { argsOf } from '@yaks/graph/call'
import type { Comp, NamedTool } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import { refuse, text } from '@yaks/tools/arguments'
import { inputSchemaOf } from '@yaks/tools/schema'
import { saying } from '@yaks/tools/value'
import {
  type Command,
  type CommandAnswer,
  commandListing,
  type CommandReach,
  runCommand,
} from './command-pool.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { CARRIER, PLATFORM, toolAt } from '@yaks/platform/tool-by-name'

/** The command pool and the host's account of a named app. */
export type ReachingCommands<A extends { space: Space; app: App }> = {
  commands: CommandReach<A> & {
    entry: (space: Space, app: App, commands: Command[]) => Promise<string>
    workedIn: (space: Space) => void
    /** the tools this door lists now, which `command` runs by name */
    platform?: () => NamedTool[]
  }
}

// A command's arguments as JSON Schema, as far as its signature reads them.
type Schema = {
  type?: unknown
  format?: unknown
  enum?: unknown[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  description?: unknown
}

// One command's arguments, as a signature a model reads: each in the order
// declared, `?` on one it may leave out, what it holds and, where the app
// said, what it is for. It is the JSON Schema `command` takes in `args`
// (@yaks/tools/declared `schemaOf`) said the short way, every fact of it,
// since some hosts show their model only the words; the schema rides in the
// answer's data too.
export let signature = (input: unknown): string => {
  let s = (input ?? {}) as Schema
  let need = new Set(s.required ?? [])
  return Object.entries(s.properties ?? {}).map(([arg, a]) => {
    let what = shape(a)
    return `${arg}${need.has(arg) ? '' : '?'}${what && `: ${what}`}${
      a.description ? ` (${a.description})` : ''
    }`
  }).join(', ')
}

// What one argument holds: the values it may take, or its type with its
// format, what an array holds and an object's own fields.
let shape = (a: Schema): string =>
  a.enum ? a.enum.map((v) => JSON.stringify(v)).join(' | ') : [
    ...a.type == null ? [] : [[a.type].flat().join(' | ')],
    ...a.format == null ? [] : [String(a.format)],
    ...a.items ? [`of ${shape(a.items) || 'anything'}`] : [],
    ...a.properties ? [`{${signature(a)}}`] : [],
  ].join(' ')

/** A command's signature, effect and description, as a model reads it. */
export let commandLine = (one: Command): string =>
  `${one.name}(${signature(one.input)}) ${
    one.readOnly ? 'reads' : 'writes'
  } — ${one.description}`

/** The platform's own tools, for a client whose list is older: every name, or
 * one tool whole. */
export let platformListing = (
  tools: NamedTool[],
  name: string,
): CommandAnswer => {
  let run = `Run one with ${CARRIER}(app: "${PLATFORM}", name, args)`
  if (!name) {
    return {
      value: {
        commands: tools.map((t) => ({
          at: PLATFORM,
          name: t.name,
          title: t.title ?? t.name,
        })),
      },
      text: tools.map((t) => `${t.name}: ${t.title ?? t.name}`).join('\n') +
        `\n\ncommands(app: "${PLATFORM}/<name>") says what one takes. ${run}.`,
    }
  }
  let t = tools.find((t) => t.name == name)
  if (!t) {
    throw refuse(
      'missing',
      `yaks.app has no tool ${name}. commands with app "${PLATFORM}" lists them.`,
    )
  }
  let one: Command = {
    at: PLATFORM,
    name: t.name,
    title: t.title ?? t.name,
    description: t.description ?? '',
    readOnly: !!t.readOnly,
    input: inputSchemaOf(t),
  }
  return { value: { commands: [one] }, text: `${commandLine(one)}\n\n${run}.` }
}

let list = async <A extends { space: Space; app: App }>(
  reach: ReachingCommands<A>['commands'],
  said: string,
): Promise<CommandAnswer> => {
  let tool = toolAt(said)
  if (tool != null && reach.platform) {
    return platformListing(reach.platform(), tool)
  }
  let { commands: all, uses, named, heard } = await commandListing(reach, said)
  // Each command whole, for a program: the words below are the same list
  // said for a model, grouped and shortened.
  let value = { commands: all, ...uses.length ? { uses } : {} }
  let outside = heard ? { heard: true as const } : {}
  if (named) {
    let { space, app } = named
    return { value, text: await reach.entry(space, app, all), ...outside }
  }
  let used = uses.length
    ? '## Apps you use as a customer\n' +
      uses.map((u) => `${u.at}: ${u.names.join(', ')}`).join('\n') +
      '\ncommands(app) says what each takes; command needs that app too.'
    : ''
  if (!all.length) {
    if (used) return { value, text: used, ...outside }
    if (addressed(said)) {
      return {
        value,
        text:
          `No commands available at ${said}. Check your access or connection.`,
      }
    }
    return {
      value,
      text: said
        ? `${said} declares no commands — app_deploy plants the two every ` +
          'word in its vocab.json is worth, and a $defs entry marked ' +
          '"tool": true declares another'
        : 'no app you can reach declares a command yet. A vocab.json is ' +
          'worth two of them per word it declares (add_<word>, ' +
          'find_<word>), and a $defs entry marked "tool": true declares ' +
          "any other. To use somebody's app as their customer, name " +
          'it: commands(app: "<space>/<app>").',
    }
  }
  // Grouped by app, because that is how a person thinks about them: the
  // app, then its verbs, each with the arguments written the way `command`
  // takes them. The whole listing is the answer — an agent that reads it
  // needs no second call to know what to send.
  let lines: string[] = []
  let seen = new Set<string>()
  for (let one of all) {
    if (!seen.has(one.at)) {
      seen.add(one.at)
      lines.push(`${lines.length ? '\n' : ''}## ${one.at}`)
    }
    lines.push(commandLine(one))
  }
  return {
    value,
    ...outside,
    text: `${lines.join('\n')}\n\nRun one with command(name, args) — and ` +
      'app too where two apps spell the same command.' +
      (used ? `\n\n${used}` : ''),
  }
}

/** Run the tools declared in command-tools.vocab.json as the host's caller. */
export let runs = <A extends { space: Space; app: App }>(
  _host: unknown,
  { reach: { commands } }: { reach: ReachingCommands<A> },
): Runs => ({
  commands: async (call) => {
    let { app } = argsOf(call)
    let out = await list(commands, app == null ? '' : text(app, 'app'))
    return saying(out.text, out.value, out.heard)
  },
  command: async (call) => {
    let { app, name, args } = argsOf(call)
    let out = await runCommand(
      commands,
      app == null ? '' : text(app, 'app'),
      text(name, 'name'),
      (args ?? {}) as Record<string, unknown>,
    )
    if (out.space) commands.workedIn(out.space)
    let answer = saying(out.text, out.value, out.heard)
    if (out.images) {
      answer[0].output = {
        ...(answer[0].output as Comp | undefined),
        images: out.images,
      }
    }
    return answer
  },
})
