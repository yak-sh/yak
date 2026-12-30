import * as system from '@yaks/process/system'
import * as files from '@yaks/file/io'
// One command line, run. `cli(commands, opts)` is the whole interface: hand
// it the commands and it reads the command line — the subcommand, either order
// of a two-word tool, the arguments through that tool's own input schema —
// runs the one it found, and returns the exit code.
//
// A command is a @yaks/graph `Tool` declaration and nothing else. There is no
// registration format between a tool and the command line that runs it: a
// program that wants more subcommands passes more commands, and the first to
// claim a name wins, so the order of the list is the precedence.
//
// Where a command runs is {@link aimed}: the graph a config file names, opened
// in this process, or an MCP server to call over `/mcp`. The file is the
// ordinary case — a graph this machine can open needs nothing listening — and
// an MCP server is for a graph it cannot open.
//
// Two things cost more to gather than a list does, and both are opts rather
// than commands. `more` is a list that has to be fetched — the tools of the
// graph this command opens, or an MCP server's `tools/list` — asked for only
// when the commands already in hand did not match the first word, so
// `yak auth` still works with no graph in sight, and printed on the usage
// page as a reason when it cannot be had. A list that came from a cache is
// trusted for what it holds, never for what it lacks: a word it does not have
// is asked of the source again (`fresh`) before anything else reads it, since
// the server behind a cached address may list tools the cache never saw.
// `stray` is the other half: a first word nothing claimed. `yak recipes
// add_recipe` is an app and one of its commands, and only something that knows
// about apps can recognize that, so it is asked last and only when nothing
// else matched. A word that is no app either is an unknown word.

import type { Tool, ToolId } from '@yaks/graph'
import { argsFor, commandFor, type Grammar, type Reads, Usage } from './args.ts'
import { optionLines, safe, sketch, toolHelp, wrap } from './show.ts'
import { commandLine, refusal } from './refusal.ts'
import { hidden } from './hidden.ts'
import {
  commandOf,
  pairOf,
  type Prop,
  type Schema,
  titleOf,
  typeOf,
} from './tool.ts'
import { nearest } from './nearest.ts'
import { reported, unknownIn } from './named.ts'
import { timed } from '@yaks/api/timing'
import { doorUrl, Refused, type Rpc, rpc, Unauthorized } from './rpc.ts'
import { REFUSAL_COMMANDS, renderCommands } from '@yaks/tools/errors'
import { configPath } from './config.ts'
import type { Tty } from './answer.ts'
import { type Env, stateDir, tokenFor } from './store.ts'

// This process's environment: what every `env` seam here defaults to.
let own: Env = (name) => system.env.get(name)

/** What a command is handed: where it runs, where to print, and the global
 * flags. */
export type Ctx = {
  /** Start of this invocation on the monotonic clock, including launch if known. */
  started?: number
  /** The MCP server this command talks to, where it talks to one — and the
   * name its bearer token is stored under either way. */
  host: string
  /** Optional account name; absent uses the computed default. */
  as?: string
  /** The config file naming the graph this command opens, in this process.
   * Absent where the command named an MCP server instead ({@link aimed}). */
  config?: string
  /** Whether this command may run duties if it explicitly starts them —
   * false under `--no-duties`: no inline duties; web still restores external workers. */
  duties: boolean
  json: boolean
  /** Whether an answer is held in the terminal (@yaks/tui) rather than
   * printed — `--tui`. */
  tui: boolean
  /** Where an answer is painted rather than printed: present when stdout is
   * a terminal (and `NO_COLOR` is unset), with its width and a writer that
   * keeps the painter's escapes — the painter strips content's own. */
  tty?: Tty
  help: boolean
  /** The session this command line speaks for ({@link via}), named the same
   * way to a host over HTTP and to a graph this process opened. */
  via?: string
  /** The tool call this command line runs under ({@link callOver}). */
  under?: string
  /** The directory this machine keeps its token and tool lists in
   * (./store.ts): its own, unless a test hands in a scratch one. */
  state?: string
  ask: Rpc
  /** Set where a running server runs this line for the process it was typed
   * in (./routes.ts): how it calls its own `/mcp`, and how a command that
   * needs a process of its own leaves the line to one. */
  server?: {
    /** Absent in a frozen CLI (./frozen.ts), which has no server and opens
     * the graph itself, to read. */
    fetch?: (request: Request) => Promise<Response>
    leave: () => never
  }
  reads: Reads
  out: (line: string) => void
  note: (line: string) => void
  /** Say a tool refusal with this command line’s spelling. */
  refused?: (
    message: string,
    code: string,
    refs?: unknown,
    lookup?: (name: string) => Grammar | undefined,
  ) => void
  /** Every command this run can reach, including the ones that cost a
   * composition or a round trip. Gathered once; a list that cannot be fetched
   * is left out. */
  all: () => Promise<Command[]>
  /** The commands already in hand, without a round trip: the ones this line
   * offers here, and the host's as its list is kept on disk, where one is. */
  held: () => Promise<{ here: Command[]; far?: Command[] }>
  /** The usage page: a table of commands per place they run, and why a list
   * is missing. */
  page: () => Promise<string>
  /** The one-line description of each group this line's commands declare, by
   * noun, where the program gives them (`Opts.nouns`). */
  nouns?: () => Promise<Nouns>
}

/** A terminal an answer is painted on: how wide it is, and where its bytes go. */
export type { Tty } from './answer.ts'

// This process's stdout, where it is a terminal a person reads in color. A
// terminal that reports no size (`script` run without one) is the usual 80
// wide, rather than a width nothing fits in.
let terminal = (env: Env): Tty | undefined =>
  system.stdout.isTerminal() && !env('NO_COLOR')
    ? {
      columns: system.consoleSize().columns || 80,
      write: (t) => console.log(t),
    }
    : undefined

/**
 * One command this program can run: a tool's declaration — its name, its
 * schema, how it is written on a command line — with a run of its own.
 *
 * A graph tool is `run(call, graph) → bundles` and only @yaks/tools' runner
 * calls one. A command is the other end: it takes the arguments parsed off the
 * command line, prints, and returns an exit code. The same declaration, so a
 * command is listed, helped and tab-completed from the one schema; a different
 * run, because a command line is not a tool call. `yak <tool>` is a command
 * wrapping a call — local.ts writes one against the graph this command opened,
 * platform.ts sends one to the MCP server it named.
 */
export type Command = Omit<Tool, 'run' | 'recover'> & {
  /** Global flags explicitly bound to this command's input properties. */
  globals?: readonly GlobalFlag[]
  /** Whether the usage page lists it here: a command for something this
   * line's graph does not have (a box's process plan) is still run when
   * typed and still has its own page, but is not offered. */
  offered?: (c: Ctx) => boolean
  /** Where it runs, stamped by whoever gathered it: the config file naming
   * the graph it is a command of, or the host whose tool it is. Absent for a
   * command that runs in the terminal itself. */
  place?: string
  run: (
    args: Record<string, unknown>,
    c: Ctx,
  ) => number | Promise<number>
}

// The flags a command may declare as its own argument instead.
let LIFTED = ['as', 'json', 'tui', 'host', 'config', 'timing'] as const

export type GlobalFlag =
  | 'as'
  | 'host'
  | 'config'
  | 'duties'
  | 'json'
  | 'tui'
  | 'help'
  | 'timing'

// A command a line named, and the words left after its name.
type Found = { verb: Command; args: string[] }

/** What a program brings besides its tools. */
export type Opts = {
  /** Start of the invocation on the monotonic clock, when launched by yak. */
  started?: number
  /** The words to read. Defaults to `system.args`. */
  argv?: string[]
  /** What the program calls itself, in its usage and its help pages. */
  name?: string
  /** The line the usage page opens with, where a program has one. */
  about?: string
  /** The release this program is, which `--version` prints. */
  version?: string
  /** The MCP server a command talks to where it names neither a config nor a
   * host. */
  host?: string
  /** More commands, where gathering them costs a composition or a round
   * trip. `fresh` asks past any cache the list is kept in. */
  more?: (c: Ctx, o?: { fresh?: boolean }) => Command[] | Promise<Command[]>
  /** The commands of the host a line would call, where they are already in
   * hand: the usage page lists them under the host's own heading and never
   * makes a request for them. Nothing where there is no list yet. */
  elsewhere?: (c: Ctx) => Promise<Command[] | undefined>
  /** The account the host's calls are made as, for that heading. */
  account?: (c: Ctx) => Promise<string | undefined>
  /** What to say where a line named no place and this machine keeps no graph,
   * and the host it fell to would not answer it (`aimed`'s `unplaced`). */
  nowhere?: string
  /** The one-line description of each command group this program's commands
   * declare, by noun. A group with none draws as `(no description)`. */
  nouns?: (c: Ctx) => Promise<Nouns>
  /** A command for a first word nothing else claimed, and the words left
   * after its name. Nothing where the word is nobody's: it is then an unknown
   * word, and the error says so. */
  stray?: (
    word: string,
    args: string[],
    c: Ctx,
  ) => Found | undefined | Promise<Found | undefined>
  /** How a JSON-RPC request is sent, where a program has a caller of its own
   * — a test passes a function that records what it was asked. */
  ask?: Rpc
  /** The session this command line speaks for. Defaults to {@link via}. */
  via?: string
  /** Where the environment is read from: this process's by default. A test
   * passes a function, so it never sets a variable every other test shares. */
  env?: Env
  /** Where a value written `@path` or `-` is read from. */
  reads?: Reads
  /** The terminal answers are painted on, for a program printing somewhere
   * other than its own stdout. */
  tty?: Tty
  out?: (line: string) => void
  note?: (line: string) => void
}

/**
 * The tools, refused where two of them answer to one command line. A two-word
 * tool is reachable in either order, so `session list` and `list session` are
 * the same tool, and a second tool using either pair is a command line that
 * means two things.
 *
 * `cli` does not apply this to the whole list, because shadowing is the point
 * of the order: a program that carries its own `login` means it. A contributor
 * runs this over its own list, where two tools of one name are a mistake.
 */
export let unique = <T extends ToolId>(tools: readonly T[]): readonly T[] => {
  let said = new Set<string>()
  for (let t of tools) {
    let words = t.noun && t.verb
      ? [`${t.noun} ${t.verb}`, `${t.verb} ${t.noun}`]
      : [commandOf(t)]
    if (!words[0]) throw new Error('a tool needs a name, or a noun and a verb')
    for (let w of new Set(words)) {
      if (said.has(w)) throw new Error(`two tools answer to: ${w}`)
      said.add(w)
    }
  }
  return tools
}

/**
 * The tool a command line names, and the words left for its schema. A two-word
 * tool takes the word after it in either order; a one-word tool takes none.
 *
 * ```ts
 * commandFor([{noun: 'session', verb: 'list', description: '', run: () => 0}],
 *   ['list', 'session', '--all'])?.args // ['--all']
 * ```
 */
export { commandFor } from './args.ts'

// The widest a listing's first column grows: a longer name pushes its own
// row out rather than every other row.
let WIDE = 20

/** One tool per listed name, in the order they were given: where two answer
 * to one command line, the first one wins. */
let once = <T extends Grammar>(tools: readonly T[]): T[] => {
  let seen = new Set<string>()
  return tools.filter((t) => !seen.has(commandOf(t)) && seen.add(commandOf(t)))
}

/**
 * The tools grouped under the noun each is typed with: `graph` holds `apply`,
 * `query` and the rest, and a tool that declared one word alone — or none — is
 * grouped under `''`, which is the page's own first block. Nouns come in the
 * order they were first named, so the order of the list is still the order of
 * the page.
 *
 * ```ts
 * nouns([{ noun: 'graph', verb: 'apply', description: '', run: () => 0 }])
 *   .map(([noun]) => noun) // ['graph']
 * ```
 */
export let nouns = <T extends Grammar>(
  tools: readonly T[],
): [string, T[]][] => {
  let by = new Map<string, T[]>([['', []]])
  for (let t of once(tools)) {
    let noun = t.noun && t.verb ? t.noun : ''
    let said = by.get(noun) ?? []
    by.set(noun, said)
    said.push(t)
  }
  return [...by].filter(([, said]) => said.length)
}

type Listed = Grammar & {
  title?: string
  description?: string
  globals?: Command['globals']
}

// A path as a person reads it: under their home, written from `~`.
let tilde = (path: string, env: Env): string => {
  let home = env('HOME')
  return home && path.startsWith(home + '/')
    ? '~' + path.slice(home.length)
    : path
}

// The name every door gives a command, whichever way it was declared.
let keyOf = (t: Grammar): string => {
  let pair = pairOf(t)
  return pair ? `${pair.noun}_${pair.verb}` : commandOf(t)
}

// One command's help page, saying where it runs ({@link Command.place}) and,
// where the other place has a command of the same name, the line that
// reaches that one. The host's list is the one already on disk
// (`elsewhere`), so a help page never makes a request.
let helpFor = async (
  t: Command,
  opts: Opts,
  c: Ctx,
  env: Env,
): Promise<string> => {
  let program = opts.name ?? 'yak'
  let twin = (list: readonly Command[] = []) =>
    list.find((o) => keyOf(o) == keyOf(t))
  let where: string[]
  if (!t.place) where = ['Runs in this terminal']
  else if (t.place == c.host) {
    let path = c.config ?? configPath(undefined, env)
    let box = { ...c, config: path }
    let who = await opts.account?.(box).catch(() => undefined)
    let theirs = path && opts.more
      ? twin(
        (await (async () => await opts.more!(box))().catch(() => []))
          .filter((o) => o.place && o.place != c.host),
      )
      : undefined
    // A line that names no place goes to the box's graph, unless the
    // environment sends it to a host. Only a machine with a config has one.
    let flag = () => env('YAKS_HOST') ? `--config ${tilde(path!, env)} ` : ''
    where = [
      `Runs on ${c.host}${who ? ` as ${who}` : ''}`,
      ...(theirs
        ? [`This box has one too: ${program} ${flag()}${commandOf(theirs)}`]
        : []),
    ]
  } else {
    let theirs = twin(await opts.elsewhere?.(c).catch(() => undefined))
    where = [
      `Runs on this box (${tilde(t.place, env)})`,
      ...(theirs
        ? [
          `${c.host} has one too: ${program} --host ${c.host} ${
            commandOf(theirs)
          }`,
        ]
        : []),
    ]
  }
  return toolHelp(t, opts.name, where)
}

/** One place commands run, and the commands it has there. A place with no
 * heading is the only one a program has. */
export type Place = {
  heading?: string
  tools: readonly Listed[]
  nouns?: Nouns
}

/** The one-line description of each command group (noun), by noun. */
export type Nouns = Record<string, string>

// A row of the listing: a noun and its verbs, or one command and its title.
type Row = { name: string; verbs?: string[]; title?: string }

// A place's rows, in the order its tools first named them. A single-word
// command and a noun group of one name are one row: the group's line is what
// the row says, and the command's title stands only where no group is typed.
let rowsOf = (tools: readonly Listed[]): Row[] => {
  let rows = new Map<string, Row>()
  for (let t of once(tools)) {
    let pair = pairOf(t)
    let name = pair ? pair.noun : commandOf(t)
    let row = rows.get(name) ?? { name }
    rows.set(name, row)
    if (!pair) {
      row.title ??= titleOf(t)
      continue
    }
    row.verbs ??= []
    if (!row.verbs.includes(pair.verb)) row.verbs.push(pair.verb)
  }
  return [...rows.values()]
}

// A group's line: its description, or a plain marker where no place has one.
let described = (noun: string, groups: Nouns = {}): string =>
  Object.hasOwn(groups, noun) ? groups[noun] : '(no description)'

// A group's first line on its own page: its word, then its description wrapped
// to `columns`, continued under the description's own start.
let groupHead = (
  word: string,
  opts: { columns?: number; nouns?: Nouns },
): string => {
  let lead = ' '.repeat(word.length + 2)
  return `${word}  ${
    wrap(described(word, opts.nouns), opts.columns ?? 80, lead).slice(
      lead.length,
    )
  }`.trimEnd()
}

let cut = (text: string, room: number): string =>
  text.length <= room
    ? text
    : text.slice(0, Math.max(0, room - 1)).trimEnd() + '…'

/**
 * Every command as a table that fits `columns`, a block per place: one row
 * per noun, drawn as its one-line description, and one row per single-word
 * command, with its title. It closes with where a command's own arguments and
 * the global options are shown.
 *
 * ```ts
 * usage([{ tools: [{ noun: 'task', verb: 'new' }, { noun: 'task', verb: 'list' }], nouns: { task: 'Tasks' } }])
 *   .split('\n')[0] // '  task  Tasks'
 * ```
 */
export let usage = (
  places: readonly Place[],
  opts: { about?: string; name?: string; columns?: number } = {},
): string => {
  let width = opts.columns ?? 80
  let program = opts.name ?? 'yak'
  let tables = places.map((p) => ({ ...p, rows: rowsOf(p.tools) }))
  let wide = Math.min(
    WIDE,
    Math.max(0, ...tables.flatMap((t) => t.rows.map((r) => r.name.length))),
  )
  let closing = [
    [`${program} <command> --help`, "a command's arguments and options"],
    [`${program} help --global`, 'the options every command takes'],
  ]
  let drawn = (r: Row, groups: Nouns): string => {
    let lead = `  ${r.name.padEnd(wide)}  `
    let room = width - lead.length
    return (lead +
      (r.verbs ? cut(described(r.name, groups), room) : cut(r.title!, room)))
      .trimEnd()
  }
  return [
    ...(opts.about ? [opts.about, ''] : []),
    ...tables.flatMap((t, i) => [
      ...(i ? [''] : []),
      ...(t.heading ? [t.heading] : []),
      ...t.rows.map((r) => drawn(r, t.nouns ?? {})),
    ]),
    '',
    ...closing.map(([line, what]) =>
      cut(`${line.padEnd(closing[0][0].length)}  ${what}`, width)
    ),
  ].join('\n')
}

/**
 * One noun's own page, what `yak help graph` and `yak graph --help` print: the
 * word and its description, then a row per verb in two columns. The left is
 * the verb and its positional arguments, padded to the widest; the right is
 * the verb's title, wrapped to `columns` and continued under its own start.
 * Options are left to each verb's `--help`. A bare noun gives the same page.
 * Nothing where no tool here is typed under that word.
 */
export let nounUsage = (
  tools: readonly Listed[],
  word: string,
  opts: { columns?: number; name?: string; nouns?: Nouns } = {},
): string | undefined => {
  let said = nouns(tools).find(([noun]) => noun && noun == word)
  if (!said) return undefined
  let head = groupHead(word, opts)
  let rows = said[1].map((t) => ({
    text: `${t.verb} ${sketch(t, [], true)}`.trimEnd(),
    title: titleOf(t),
  }))
  let wide = Math.max(0, ...rows.map((r) => r.text.length))
  let lead = ' '.repeat(wide + 4)
  return [
    head,
    ...rows.map(({ text, title }) =>
      `  ${text.padEnd(wide)}  ${
        wrap(title, opts.columns ?? 80, lead).slice(lead.length)
      }`.trimEnd()
    ),
    '',
    `\`${opts.name ?? 'yak'} ${word} <verb> --help\` shows a verb's options`,
  ].join('\n')
}

// A first word nothing answers to: the nearest nouns, single-word commands
// and flat names, and where every command is listed.
let noCommand = (
  word: string,
  tools: readonly Grammar[],
  program = 'yak',
): string => {
  let near = nearest(
    word,
    tools.map((t) => t.noun && t.verb ? t.noun : commandOf(t)),
  )
  return [
    `no command called ${word}.`,
    ...(near.length ? [`Did you mean: ${near.join(', ')}?`] : []),
    `\`${program}\` lists every command.`,
  ].join('\n')
}

// A noun's second word that is none of its verbs: the nearest of them, then
// the noun's table.
let noVerb = (
  noun: string,
  word: string,
  tools: readonly Grammar[],
  page: string,
): string => {
  let near = nearest(
    word,
    tools.flatMap((t) => t.noun == noun && t.verb ? [t.verb] : []),
  )
  return `${noun} has no verb called ${word}.` +
    (near.length ? ` Did you mean: ${near.join(', ')}?` : '') + `\n\n${page}`
}

/**
 * The options every command takes, as a schema: what {@link globals} lifts
 * off a command line, and what `help --global` prints. A flag is added here,
 * with what it means, and nowhere else.
 */
export let GLOBALS: { type: 'object'; properties: Record<string, Prop> } = {
  type: 'object',
  properties: {
    as: {
      type: 'string',
      description:
        'the saved yaks.app account to act as, by its whole address or the ' +
        'part before @. `yak connection list <owner>` lists them (owner id ' +
        'or name); use a yaks.app entry’s account. On the shared box a ' +
        'session defaults to checks, and admin is the one for platform ' +
        'operations. Outside a session it is your own email, else the ' +
        'oldest connection. $YAK_AS sets it for a whole process tree, and ' +
        '$YAKS_TOKEN, when set, is the bearer token instead.',
    },
    host: {
      type: 'string',
      description:
        'an MCP server to call over /mcp, for a graph this machine cannot ' +
        'open as a file (default $YAKS_HOST, else the platform this ' +
        'program came with)',
    },
    config: {
      type: 'string',
      description: 'the config file naming the graph to open: its db and its ' +
        'plugins, imported in this process (default $YAK_CONFIG)',
    },
    json: {
      type: 'boolean',
      description: 'print the structured result instead of the text',
    },
    tui: {
      type: 'boolean',
      description: 'hold the answer in the terminal, scrollable, until Ctrl-C',
    },
    timing: {
      type: 'boolean',
      description:
        'one line on stderr per response, with its Server-Timing (or ' +
        'YAKS_TIMING=1)',
    },
    'no-duties': {
      type: 'boolean',
      description:
        'run no inline effects or services; serve still monitors and ' +
        'restores independent workers for uncovered duty roles',
    },
    help: {
      type: 'boolean',
      short: 'h',
      description: 'every command, or the page of the one named',
    },
    version: {
      type: 'boolean',
      description: 'the release this program is, when typed before any command',
    },
  },
}

/** The flags a program keeps for itself, lifted off the command line before a
 * command ever sees it: the properties of {@link GLOBALS}. `host` and `config`
 * are what the command line gave and nothing else — where a command runs when
 * it gives neither is {@link aimed}'s answer.
 *
 * A flag a command declares for itself is that command's once its name has
 * been typed: `keep` names those flags, and `after` is how many words the
 * command's name is. Before the name the flag is still the program's.
 *
 * ```ts
 * globals(['auth', 'x', '--as', 'y'], () => undefined, ['as'], 1).rest
 * // ['auth', 'x', '--as', 'y']
 * globals(['--as', 'me', 'auth', 'x'], () => undefined, ['as'], 1).as // 'me'
 * ```
 */
export let globals = (
  argv: readonly string[],
  env: Env = own,
  keep: readonly string[] = [],
  after = 1,
): {
  host?: string
  config?: string
  as?: string
  duties: boolean
  json: boolean
  tui: boolean
  help: boolean
  version: boolean
  timing: boolean
  rest: string[]
} => {
  let props = GLOBALS.properties
  let said: Record<string, string | boolean | undefined> = {
    // A whole process tree runs as one account with YAK_AS (`yak admin
    // throwaway`); one command asks with the flag.
    as: env('YAK_AS') || undefined,
    // A whole shell asks for the timing line with YAKS_TIMING=1; one command
    // asks with the flag.
    timing: env('YAKS_TIMING') == '1',
  }
  let rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    let [flag, ...value] = a.startsWith('--') ? a.slice(2).split('=') : [
      Object.keys(props).find((n) =>
        props[n].short && a == `-${props[n].short}`
      ) ?? '',
    ]
    let p = Object.hasOwn(props, flag) ? props[flag] : undefined
    if (!p || (rest.length >= after && keep.includes(flag))) rest.push(a)
    // After a command's name, --version is one of its arguments
    // (`app_rollback --version 3`), not a question about this program.
    else if (flag == 'version' && rest.length) rest.push(a)
    else if (typeOf(p) != 'boolean') {
      said[flag] = value.length ? value.join('=') : argv[++i] ?? said[flag]
    } else if (value.length) rest.push(a)
    else said[flag] = true
  }
  let on = (name: string) => said[name] === true
  let text = (name: string) => said[name] as string | undefined
  return {
    host: text('host'),
    config: text('config'),
    as: text('as'),
    duties: !on('no-duties'),
    json: on('json'),
    tui: on('tui'),
    help: on('help'),
    version: on('version'),
    timing: on('timing'),
    rest,
  }
}

/**
 * Where this command runs what it was asked: the graph a config file names,
 * which it opens in this process, or an MCP server it calls over `/mcp`.
 *
 * A config names A graph. `yak --config yak.json task list` reads that file,
 * composes its plugins over the SQLite file it names, runs the tool here and
 * exits — no server, and nothing to wait for. `--host` is for a graph this
 * machine cannot open as a file; given together the two name two places, which
 * is a command line that means two things.
 *
 * In order: `--config`, `--host`, `$YAKS_HOST`, `$YAK_CONFIG`, the config this
 * machine keeps for its own graph (`~/.yak/yak.json`), and the platform this
 * program came with. A host name comes back either way, because it is also the
 * name a bearer token is stored under.
 *
 * A config the line named is the one place the line means. A config found in
 * the environment or at home is only the first place in the order, so a word
 * its graph lacks goes `onward`, to the host: `yak app_list` on a machine that
 * keeps a graph of its own still reaches the platform.
 *
 * A line that said nothing, on a machine that keeps no graph, falls to the
 * platform only by default: it is `unplaced`, and a platform that will not
 * answer it is not what the person was asking about.
 *
 * ```ts
 * aimed({ host: 'yaks.app' }) // { host: 'yaks.app' }
 * aimed({}, 'yaks.app', () => undefined) // { host: 'yaks.app', unplaced: true }
 * aimed({}, 'yaks.app', (n) => n == 'YAK_CONFIG' ? 'yak.json' : undefined)
 * // { config: 'yak.json', host: 'yaks.app', onward: true }
 * ```
 */
export let aimed = (
  said: { host?: string; config?: string },
  dflt = 'yaks.app',
  env: Env = own,
): { config?: string; host: string; onward?: boolean; unplaced?: boolean } => {
  if (said.host && said.config) {
    throw new Usage('--host and --config name two places — a line names one')
  }
  if (said.config) return { config: said.config, host: dflt }
  let door = said.host ?? env('YAKS_HOST')
  if (door) return { host: door }
  let path = configPath(undefined, env)
  return path
    ? { config: path, host: dflt, onward: true }
    : { host: dflt, unplaced: true }
}

/** Claude Code keeps its session beside the process that starts an MCP
 * client. Reading that parent's record preserves identity over stdio. */
export let parentVia = (
  env: Env = own,
  parent = system.ppid,
  read: (path: string) => string = files.readTextFileSync,
): string | undefined => {
  let directory = env('CLAUDE_CONFIG_DIR') ||
    (env('HOME') ? `${env('HOME')}/.claude` : undefined)
  if (!directory) return
  try {
    let session = JSON.parse(read(`${directory}/sessions/${parent}.json`))
    return typeof session.sessionId == 'string' ? session.sessionId : undefined
  } catch {
    return undefined
  }
}

/**
 * The run this command line is part of, as the environment names it: a harness
 * sets it, every shell and hook under that harness inherits it, and a write
 * made from any of them carries the transcript that produced it without
 * anybody passing a flag. It is sent in the `x-via` header, which the server
 * resolves to the session, and what the command writes is signed with it
 * (@yaks/session/graph). A graph this process opened itself is asked the
 * same way, through the same door (local.ts).
 *
 * The variable names are the harnesses' own. Claude Code hands a subagent its
 * parent's session id and marks the shell as an agent's (`AI_AGENT=…_agent`),
 * so the one place a subagent's own id shows is the worktree Claude Code made
 * for it, `.claude/worktrees/agent-<id>`: a command a subagent runs there
 * speaks for that subagent, whose session the harness's `SubagentStart` hook
 * wrote (@yaks/session `session_context`). A subagent working in its parent's
 * directory is told apart by nothing in its environment, and speaks for the
 * parent.
 */
export let via = (
  env: Env = own,
  cwd = here(),
  parent: () => string | undefined = () => parentVia(env),
): string | undefined => {
  let claude = env('CLAUDE_CODE_SESSION_ID')
  let agent = claude && env('AI_AGENT')?.endsWith('_agent')
    ? cwd.match(WORKTREE)?.[1]
    : undefined
  return agent ?? claude ?? env('TASKS_SESSION') ?? env('CODEX_THREAD_ID') ??
    parent()
}

/** The tool call whose shell this command line was typed in, where the native
 * harness named it (@yaks/session `sessionVars`). Only a line speaking for that
 * same session has it: another harness started inside the shell inherits the
 * variable, and its commands are not that call's. */
export let callOver = (env: Env, speaks?: string): string | undefined =>
  speaks && speaks == env('TASKS_SESSION') ? env('TASKS_CALL') : undefined

// The worktree Claude Code makes for a subagent, named by the subagent's id.
let WORKTREE = /\/\.claude\/worktrees\/agent-([0-9a-f]+)(?:\/|$)/

// This process's directory, or none where it was removed under it.
let here = (): string => {
  try {
    return system.cwd()
  } catch {
    return ''
  }
}

let disk: Reads = {
  cwd: system.cwd,
  file: (path) => files.readTextFile(path),
  stdin: () => new Response(system.stdin.readable).text(),
  // Only a person at a terminal is prompted; a pipe is read whole.
  get hidden() {
    return system.stdin.isTerminal()
      ? (prompt: string) => (console.error(prompt), hidden())
      : undefined
  },
}

/**
 * Run one command line. Returns the exit code a script reads: 0 succeeded, 1
 * the tool or the server refused, 2 the command line was wrong.
 */
export let cli = async (
  tools: readonly Command[],
  opts: Opts = {},
): Promise<number> => {
  let started = opts.started ?? performance.now()
  let out = opts.out ?? ((line: string) => console.log(safe(line)))
  let note = opts.note ?? ((line: string) => console.error(safe(line)))
  let env = opts.env ?? own
  let argv = opts.argv ?? system.args
  let said = globals(argv, env)
  // Until the command is known, a flag after its name may be the program's or
  // its own. One typed before the name is the program's either way, so it is
  // the one the command is looked up with.
  let early = globals(argv, env, LIFTED, 1)
  if (early.as != globals([], env).as) said.as = early.as
  said.host = early.host ?? said.host
  said.config = early.config ?? said.config
  let { duties, json, tui, help, timing, rest, as } = said
  // Like the usage page, the version needs no graph, no network and nobody
  // signed in.
  if (said.version && opts.version) {
    out(opts.version)
    return 0
  }
  // Where nothing placed this line, the host's refusal is not the answer: the
  // program's own word for a machine with no graph is.
  let lost = (why: string) => why
  try {
    // Where this command runs: a file it opens, or an MCP server it calls. A
    // command line naming both is refused here, like any other that means two
    // things.
    let { config, host, onward, unplaced } = aimed(
      said,
      opts.host ?? 'yaks.app',
      env,
    )
    let asks = (): Rpc =>
      opts.ask ?? rpc({
        url: doorUrl(host),
        token: () =>
          tokenFor(host, state, { config, as, env, agent: !!speaks }),
        via: speaks,
        fetch: timing ? timed(note) : undefined,
      })
    lost = (why: string) => unplaced && opts.nowhere ? opts.nowhere : why
    let state = stateDir(env)
    // A list that cannot be fetched is a reason printed on the page, not a
    // page nobody gets: `yak` with no argument is what a person types when
    // nothing works.
    let extra: Command[] | undefined
    let why: string | undefined
    let asked = false
    let fetched = async (fresh = false): Promise<Command[]> => {
      if (!opts.more || (extra && (!fresh || asked))) return extra ?? []
      asked ||= fresh
      try {
        extra = [...await opts.more(c, { fresh })]
        why = undefined
      } catch (e) {
        extra = []
        why = (e as Error).message
      }
      return extra
    }
    let speaks = opts.via ?? via(env)
    let c: Ctx = {
      started,
      host,
      config,
      as,
      duties,
      json,
      tui,
      // Only this process's own stdout can be a terminal: a caller that hands
      // in `out` reads text.
      tty: opts.tty ?? (opts.out ? undefined : terminal(env)),
      help,
      via: speaks,
      under: callOver(env, speaks),
      state,
      ask: asks(),
      reads: opts.reads ?? disk,
      out,
      note,
      all: async () => [...tools, ...await fetched()],
      // A list that costs a round trip is never asked for: the host's rows
      // are the ones `elsewhere` already holds.
      held: async () => {
        let near = config || !opts.elsewhere ? await c.all() : [...tools]
        return {
          here: near.filter((t) => t.offered?.(c) ?? true),
          far: await opts.elsewhere?.(c),
        }
      },
      nouns: async () => (opts.nouns ? await opts.nouns(c) : {}),
      page: async () => {
        let program = opts.name ?? 'yak'
        let { here, far } = await c.held()
        let who = far && await opts.account?.(c).catch(() => undefined)
        let path = config && tilde(config, env)
        let groups = (await c.nouns?.()) ?? {}
        let places: Place[] = opts.elsewhere
          ? [
            {
              heading: path ? `This box (${path})` : 'This box',
              tools: here,
              nouns: groups,
            },
            {
              heading: `${host} (${
                far
                  ? `signed in${who ? ` as ${who}` : ''}`
                  : `not signed in: ${program} auth ${host}`
              })`,
              tools: far ?? [],
              nouns: groups,
            },
          ]
          : [{ tools: here, nouns: groups }]
        let reason = why
          ? lost(why)
          : unplaced && opts.elsewhere && !far
          ? opts.nowhere
          : undefined
        return usage(places, {
          about: opts.about,
          name: opts.name,
          columns: c.tty?.columns,
        }) + (reason ? `\n\n  (${reason})` : '')
      },
    }
    // The one thing that must work with no network and nobody signed in.
    if (!rest.length) {
      out(await c.page())
      return 0
    }
    // A stray is asked of the host, so a line that named a graph of its own
    // has none: it names that graph, and a word the graph lacks is a word
    // the graph lacks, not an app somewhere else. A graph the line did not
    // name was only first in the order (`aimed`), so a word it lacks is
    // asked of the host, exactly as a line aimed there would ask it.
    let far: Ctx = { ...c, config: undefined }
    let at = c
    // A held list is trusted for what it holds, never for what it lacks: a
    // word it lacks is asked of its source again at once, and a line the
    // schema it holds refuses (an argument added since) is read against the
    // source's list once more before it is refused (`again`).
    let lookup = async (list: (fresh: boolean) => Promise<Command[]>) => {
      let held = await list(false)
      let found = commandFor(held, rest)
      if (found) {
        let again = async () => commandFor(await list(true), rest)
        return { found, list: held, again }
      }
      let now = await list(true)
      return { found: commandFor(now, rest), list: now, again: undefined }
    }
    let found = commandFor(tools, rest)
    let again: (() => Promise<typeof found>) | undefined
    if (!found) ({ found, again } = await lookup(fetched))
    // Asked only for a line nothing matched: a list that costs a round trip
    // is not fetched for a command already in hand.
    let known: Command[] = found ? [] : await c.all()
    let groups = found ? {} : ((await c.nouns?.()) ?? {})
    let page = !found
      ? nounUsage(known, rest[0], {
        columns: c.tty?.columns,
        name: opts.name,
        nouns: groups,
      })
      : undefined
    if (!found && !page) {
      // A host whose list never came is the answer: past this point a line
      // it would have understood reads as an app's stray, and its words as
      // that app's arguments.
      if (why) throw new Error(lost(why))
      // An app's command is the host's.
      let strayed = async (ctx: Ctx): Promise<Found | undefined> => {
        let stray = await opts.stray?.(rest[0], rest.slice(1), ctx)
        return stray && { ...stray, verb: { ...stray.verb, place: ctx.host } }
      }
      let stray = config ? undefined : await strayed(c)
      if (stray) found = stray
      else if (onward && opts.more) {
        let more = opts.more
        let theirs: Awaited<ReturnType<typeof lookup>>
        try {
          // The host's list is a cache too.
          theirs = await lookup(async (fresh) => [
            ...await more(far, { fresh }),
          ])
        } catch (e) {
          // Most often a typo, and the host only a second place to look: say
          // where the commands are listed, then what asking the host needs.
          throw new Error(
            `${config} has nothing called ${rest[0]} (\`yak help\` lists ` +
              `what it has), and ${host} could not be asked: ` +
              (e instanceof Unauthorized
                ? `sign in to it with \`yak auth ${host}\``
                : (e as Error).message),
          )
        }
        ;({ found, again } = theirs)
        known = [...known, ...theirs.list]
        page = !found
          ? nounUsage([...tools, ...theirs.list], rest[0], {
            columns: c.tty?.columns,
            name: opts.name,
            nouns: groups,
          })
          : undefined
        if (!found && !page) {
          let stray = await strayed(far)
          if (stray) found = stray
        }
        if (found) at = far
      }
    }
    if (!found) {
      // A noun on its own is a question, not a mistake: `yak graph` (and
      // `yak graph --help`, which is the same command line with the flag
      // lifted off) asks what that word can do, and the answer is its verbs.
      if (page) {
        if (rest.length > 1) {
          throw new Usage(noVerb(rest[0], rest[1], known, page))
        }
        out(page)
        return 0
      }
      throw new Usage(noCommand(rest[0], known, opts.name))
    }
    if (help) {
      out(await helpFor(found.verb, opts, at, env))
      return 0
    }
    // The command is known, so the flags it declares for itself are read
    // again as its own: only what it binds, or was typed before its name,
    // stays the program's.
    let theirs = LIFTED.filter((n) =>
      Object.hasOwn(
        ((found!.verb.inputSchema ?? {}) as Schema).properties ?? {},
        n,
      ) && !found!.verb.globals?.includes(n)
    )
    if (theirs.length) {
      let named = rest.length - found.args.length
      said = globals(argv, env, theirs, named)
      ;({ json, tui, timing, rest, as } = said)
      let placed = aimed(said, opts.host ?? 'yaks.app', env)
      found = { verb: found.verb, args: rest.slice(named) }
      let moved = host != placed.host || config != placed.config
      ;({ host, config } = placed)
      for (let ctx of [c, far]) {
        Object.assign(ctx, { as, json, tui, ask: asks() })
        if (moved) ctx.host = host
      }
      if (moved) c.config = config
    }
    let command = [
      opts.name ?? 'yak',
      ...rest.slice(0, rest.length - found.args.length),
    ]
      .join(' ')
    let refused: NonNullable<Ctx['refused']> = (message, code, refs, lookup) =>
      note(
        refusal(message, code, found!.verb, command, refs, (ref) =>
          commandLine(
            ref,
            opts.name ?? 'yak',
            lookup ??
              ((name) => tools.find((t) => (t.name ?? keyOf(t)) == name)),
          )),
      )
    c.refused = far.refused = refused
    try {
      let given = await argsFor(found.verb, found.args, c.reads).catch(
        async (e) => {
          let now = e instanceof Usage && await again?.()
          if (!now) throw e
          found = now
          return await argsFor(now.verb, now.args, c.reads)
        },
      )
      return await found.verb.run(
        {
          ...given,
          ...Object.fromEntries(
            (found.verb.globals ?? []).flatMap((name) =>
              said[name] === undefined ? [] : [[name, said[name]]]
            ),
          ),
        },
        at,
      )
    } catch (e) {
      if (!(e instanceof Usage)) throw e
      refused(e.message, e.code)
      return 2
    }
  } catch (e) {
    let message = (e as Error).message
    if (e instanceof Refused && e.data && typeof e.data == 'object') {
      message = renderCommands(
        message,
        (e.data as Record<string, unknown>)[REFUSAL_COMMANDS],
        (ref) => commandLine(ref, opts.name ?? 'yak'),
      )
      message = message.replace(
        'Call tools/list for the full list.',
        `Run ${opts.name ?? 'yak'} --help for the full list.`,
      )
    }
    note(
      `${opts.name ?? 'yak'}: ${
        e instanceof Unauthorized ? lost(message) : message
      }`,
    )
    return e instanceof Usage ? 2 : 1
  }
}

/** The `help` command every program here carries: the whole usage page, or
 * one subcommand's own. */
export let helpTool = (opts: Opts = {}): Command => ({
  name: 'help',
  description: 'every command, as a table — or one command’s own page',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      words: {
        type: 'array',
        items: { type: 'string' },
        description:
          'the command whose page to print, as it is typed, or a noun for ' +
          'its verbs',
      },
      global: {
        type: 'boolean',
        description: 'the options every command takes',
      },
      check: {
        type: 'boolean',
        description:
          'read the files named instead, and list every `yak <x>` they show ' +
          'whose `<x>` is not a command; exits 1 when it found any',
      },
    },
  },
  positional: ['words...'],
  readOnly: true,
  run: async (args, c) => {
    let words = (args.words ?? []) as string[]
    if (args.global) {
      c.out(
        ['Global options:', ...optionLines({ inputSchema: GLOBALS })].join(
          '\n',
        ),
      )
      return 0
    }
    if (args.check) {
      if (!words.length) throw new Usage('help --check takes the files to read')
      // A text may show a command of either place: this line's own, and the
      // host's from the list already in hand.
      let all = [
        ...await c.all(),
        ...await opts.elsewhere?.(c).catch(() => undefined) ?? [],
      ]
      let found = (await Promise.all(words.map(async (file) =>
        unknownIn(await c.reads.file(file), all, GLOBALS.properties)
          .map((u) =>
            reported(u, file)
          )
      ))).flat()
      if (found.length) {
        c.out(found.join('\n'))
      }
      return found.length ? 1 : 0
    }
    if (!words.length) {
      c.out(await c.page())
      return 0
    }
    let found = commandFor(await c.all(), words)
    if (found) {
      c.out(await helpFor(found.verb, opts, c, opts.env ?? own))
      return 0
    }
    // A word this place lacks may be the host's, as `yak <word> --help`
    // finds: its list already in hand answers, so no request is made for it.
    let there = await opts.elsewhere?.(c).catch(() => undefined) ?? []
    let theirs = commandFor(there, words)
    if (theirs) {
      let verb = { ...theirs.verb, place: c.host }
      c.out(await helpFor(verb, opts, c, opts.env ?? own))
      return 0
    }
    // `yak help graph` is the same question `yak graph` asks: the verbs that
    // word holds.
    let all = await c.all()
    let groups = (await c.nouns?.()) ?? {}
    let under = (list: Command[]) =>
      nounUsage(list, words[0], {
        columns: c.tty?.columns,
        name: opts.name,
        nouns: groups,
      })
    let list = under(all) ? all : there
    let page = under(list)
    if (!page) throw new Usage(noCommand(words[0], all, opts.name))
    if (words.length > 1) {
      throw new Usage(noVerb(words[0], words[1], list, page))
    }
    c.out(page)
    return 0
  },
})
