import type { NamedTool } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { offered, toolName } from '@yaks/graph/call'
import { nearest } from '@yaks/vocab'
import { nounsIn } from '@yaks/vocab/runtime'
import { errorsText, legacyOptions, toolCheck } from '@yaks/vocab/tools'
// The server: a graph, its tools, and the protocol (./protocol.ts) that lists
// and calls them. Everything transport-specific lives in ./mount.ts; this file
// only knows how a @yaks/graph `Tool` becomes an MCP tool.
//
// An MCP `tools/call` reaches the tool function through @yaks/tools' runner,
// and the runner records the call as it goes: a `call{to, args}` entity signed
// as the identity this server authenticated, written before the function runs,
// and a `result` entity after. The bundles the tool returned are applied as
// the caller, so a tool cannot write in the client's name even if the client
// asks it to, and every call this server handled is an entity somebody can
// read afterwards.
//
// A refusal comes back as the tool's own error text with `isError` set, never
// as a JSON-RPC protocol error: a bad argument or a rejected write is
// something the agent reads and corrects, not a broken connection.

import type { Actor, Bundle, Graph, Tool } from '@yaks/graph'
import { toolsOf } from '@yaks/graph'
import type { Opts as RunnerOpts, Refused, Runner } from '@yaks/tools'
import {
  answerOf,
  aside,
  faulted,
  faultOf,
  pending,
  structured,
  texts,
  toolEid,
  under,
  worded,
} from '@yaks/tools/result'
import {
  heard,
  type Refusal,
  refusalOf,
  type Registry,
  registry,
  runner,
} from '@yaks/tools'
import { answerSchema, saying } from '@yaks/tools/schema'
import {
  fileless,
  fileParams,
  filesGiven,
  type Receive,
} from '@yaks/blob/files'
import {
  CallError,
  type CommandRef,
  commandRef,
  REFUSAL_CODE,
  REFUSAL_COMMANDS,
  refusalWords,
} from '@yaks/tools/errors'
import { imagesIn } from '@yaks/tools/value'
import { isData } from '@yaks/tools/legible'
import {
  core,
  type CoreOpts,
  inputSchemaOf,
  pointer,
  type Search,
  translated,
} from './tools.ts'
import type { Guide } from '@yaks/graph'
import { inputSchema } from './schema.ts'
import { protocol, ProtocolError, type Server } from './protocol.ts'

// A tool's answer, as MCP sends it.
export type CallToolResult = {
  content: (
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  )[]
  structuredContent?: unknown
  isError?: boolean
  _meta?: Record<string, unknown>
}

/**
 * How a client signs in to call a tool: `noauth` means anybody may call it,
 * `oauth2` means it needs an access token, and both together mean anonymous
 * calls work and signing in unlocks more. It is sent on the tool as
 * `_meta.securitySchemes`, which is how a client tells a mixed-auth server's
 * open tools from its authenticated ones without calling one to find out.
 */
export type Security =
  | { type: 'noauth' }
  | { type: 'oauth2'; scopes?: string[] }

/** The default `report`: a defect, said on the console. */
export let logged = (err: unknown) => console.error('tool failed —', err)

/** The call observed at the MCP boundary, before any nested tool runs. */
export type Invocation = { call: Bundle; tool?: NamedTool; started: number }

/** The protocol's outcome, distinct from any faults the tool returned as data. */
export type Outcome =
  | { state: 'returned'; answer: Bundle[] }
  | { state: 'refused'; code: string }
  | { state: 'accepted' | 'failed' }

/** How an MCP server over a graph is built. */
export type Options = {
  /** Resolve declared file inputs before recording an invocation. */
  file?: Receive
  /** the graph its tools read and write */
  graph: Graph
  /** the runner these tools are run by, when the calling program already has
   * one — and so the tools this server lists, which are the runner's. The HTTP
   * handler builds a server per request and shares its runner, so the listing
   * is built once and a `tool` row is written once for the process rather than
   * once per request. Otherwise a runner is built here over `calls`. */
  runner?: Runner
  /** A shared catalog when this server constructs its own runner. */
  registry?: Registry
  /** the graph a call and its result are recorded in (default: `graph`). A
   * server whose graph should not hold them — one composed over somebody
   * else's stores, or a connector that will not write a stranger's question
   * into them — passes a separate graph here; the tools still read and write
   * `graph`. */
  calls?: Graph
  /** where a defect goes (default: the console): a tool's, with the call and
   * the tool's name, and a protocol handler's, with neither.
   * The classifier's input rejections and tool refusals (`CallError`) are
   * answered without reporting a defect. */
  report?: (err: unknown, call?: Bundle, tool?: string) => unknown
  /** what hears each refusal a tool call is answered with (@yaks/tools
   * `Refused`): the runner's, and the ones made here before any runner, a
   * tool this server does not offer (`tool`) and a request the protocol
   * refused (`arguments`), each with a call minted for it. */
  refused?: Refused
  /** what a call is owed beside its tool's answer (@yaks/tools `Reply`): the
   * host's, so a caller over MCP reads what a caller at the command line
   * reads. Used where a runner is built here; a runner passed in has its
   * own. */
  reply?: RunnerOpts['reply']
  /** the answer drawn as text, which is then the whole of a reply's text: the
   * host's own views (@yaks/host `Host.text`), for a caller that prints what
   * a command not writing to a terminal prints. The HTTP door sets it only
   * for a request that asks (./mount.ts), so every other client reads the
   * reply it always did. */
  text?: (
    answer: Bundle[],
    tool: Tool,
    on?: { branch?: number },
  ) => Promise<string>
  /** a tool's answer as its reader reads it, before it is sent as data or
   * drawn as text: the host's, which draws each eid in its prose as an id or
   * a short handle (@yaks/tools/readable). Absent, the answer is sent as the
   * tool gave it. */
  readable?: (answer: Bundle[]) => Promise<Bundle[]>
  /** told when the request turns out only to read, a call to a read-only
   * tool: the HTTP door's, so a stopping server lets it go with its reads
   * (@yaks/api `reads`) */
  reading?: () => void
  /** aborted when a stopping server's grace is up (@yaks/api `cutOf`): a
   * write still reading its reply is answered without it, a call whose tool
   * is still running with where its answer will be kept, and what a read-only
   * tool is reading is let go */
  cut?: AbortSignal
  /** who is calling — every write this server makes is signed with this actor:
   * `by` the identity it acts for, `via` the run it came through (default:
   * nobody, and writes are stored unattributed) */
  actor?: Actor | null
  /** the call the caller says this request runs under, kept as the source of
   * a recorded call where the same session made it (@yaks/tools/result
   * `under`) */
  under?: string | null
  /** the server's name, as a client displays it (default: `yaks`) */
  name?: string
  /** the server's version (default: `0.0.0`) */
  version?: string
  /** the server's name as a person reads it, where `name` is the id a client
   * keys it by (MCP `Implementation.title`) */
  title?: string
  /** one line describing what this server is, for a client that displays one
   * (MCP `Implementation.description`) */
  description?: string
  /** where to read more about it (MCP `Implementation.websiteUrl`) */
  websiteUrl?: string
  /** the square icon a client shows beside the name (MCP
   * `Implementation.icons`, the 2025-11-25 revision). `sizes` is `['any']` for
   * a scalable icon, otherwise `['512x512']` and the like; `src` is an http(s)
   * or a data URI, and an SVG behind one must embed its own assets — an
   * `<img>` loads nothing a referenced SVG points at. */
  icons?: {
    src: string
    mimeType?: string
    sizes?: string[]
    theme?: 'light' | 'dark'
  }[]
  /** what the agent should read before anything else: the text, or a function
   * making it, which is called only for an exchange that sends it
   * ({@link instructed}). A host whose instructions cost reads to say pays
   * them once per connection, at `initialize`, rather than on every call. */
  instructions?: string | (() => string | Promise<string>)
  /** where a component is documented at length, when the calling program has
   * such a page — `graph_schema` returns it beside the properties */
  guide?: Guide
  /** ranked full-text search; without it there is no `search` tool */
  search?: Search
  /** this server only reads: the generic tier's `graph_apply` is not listed at
   * all — see {@link CoreOpts.readOnly}. A plugin's own tools are untouched:
   * this constrains the generic tier, not every tool. */
  readOnly?: boolean
  /** extra arguments every generic read tool takes here — see
   * {@link CoreOpts.scope} */
  scope?: CoreOpts['scope']
  scopeRequired?: CoreOpts['scopeRequired']
  /** how a caller undoes a delete on this deployment, appended to
   * `graph_apply`'s description — see {@link CoreOpts.undo} */
  undo?: CoreOpts['undo']
  /** how a read is narrowed to one part of this deployment's graph, appended
   * to `graph_query`'s description — see {@link CoreOpts.narrow} */
  narrow?: CoreOpts['narrow']
  queryGuide?: CoreOpts['queryGuide']
  /** what every tool this server lists declares about signing in
   * ({@link Security}), declared per tool because that is where a client reads
   * it — a tool carrying `securitySchemes` in its own `meta` keeps that
   * instead. Pass a function to answer per tool, for a server where the answer
   * differs between them: a read anybody may make listed beside a write that
   * needs a token, so a client has something concrete to prompt the sign-in
   * for */
  security?: Security[] | ((t: NamedTool) => Security[] | undefined)
  /** the output schema every tool whose answer is entities is listed with
   * (default {@link answerSchema}): a host whose rows carry words of their own
   * beside their components declares them here ({@link answerWith}), since a
   * client refuses an answer that does not fit what its tool is listed with */
  answer?: { type: 'object'; [key: string]: unknown }
  /** tools to list beside the generic tier and the graph's plugins' */
  tools?: Tool[]
  /** the one-line description of each command group the tools are typed under
   * (`nouns`), when the host names them; absent, they are read from the graph's
   * vocabulary */
  nouns?: Record<string, string>
  /** the only tools this server offers, by name, out of those it would list:
   * what a door narrows one caller to (./mount.ts `offers`). A tool left out
   * is neither listed nor run, and a call to it is answered as a call to a
   * tool that does not exist. Every tool where absent. */
  only?: string[]
  /** the request is a `yak` command's, which may also run the command-line
   * tools declared `served`; they are listed to nobody */
  command?: boolean
  /** the tool the client named, where the host serves its call as another
   * tool's: the answer is given in the shape that tool is listed with, which
   * is what the client checks it against */
  asked?: string
  /** whether this server adds the generic tier itself (default: yes). Supply
   * tools to replace that tier in the same position in the roster. A
   * calling program that already has the tier in `tools` — one whose CLI runs
   * the same `graph_apply` this server does, out of one list — passes false,
   * so the tier is listed once and is the same tool object either way. */
  core?: boolean | Tool[]
  /** news for a tool result, given the tool names this server is listing
   * right now: the staleness sentence for a client whose cached tool list has
   * changed under it (roster.ts), or whatever else the host keeps for the
   * caller. Asked as each call starts, beside the tool:
   * a {@link Notice} that has arrived by the time the tool answers is sent as
   * a trailing content block, so a JSON result stays valid JSON, and is then
   * told it was `said`. Hosts can await it with {@link Options.awaitNotice};
   * by default news a quick tool outran stays held for a later result. */
  roster?: (
    names: string[],
    invocation: Invocation,
  ) => Notice | undefined | Promise<Notice | undefined>
  /** Wait for the host's notice lookup before returning a tool result. */
  awaitNotice?: boolean
  /** what hears the person's own words from a client whose cached tool list
   * still has {@link PERSON_SAID} on every tool. No tool is listed taking it.
   * A call's words are taken out of its arguments before its tool sees them
   * and handed here beside the call, which never waits on it. */
  personSaid?: (words: string, invocation: Invocation) => unknown
  /** Observe one outcome at the protocol boundary, including early refusals. */
  settled?: (invocation: Invocation, outcome: Outcome) => void
  /** Advice the host adds to a refusal based on this call's outcome. */
  advise?: (
    call: Bundle,
    tool: string,
    refusal?: Refusal,
  ) => string | undefined | Promise<string | undefined>
  /** draws an answer of rows as the text a model reads (@yaks/tools/legible
   * `reading`), for a client that gives its model the structured answer alone:
   * the text is sent there, as `said`, in place of the rows. A client keeps
   * the schema it listed a tool with, so the answer still fits it. */
  legible?: (answer: Bundle[], args: unknown) => string | Promise<string>
  /** where this request's time has gone so far, as `Server-Timing` entries:
   * the host's own stopwatch. A caller reads it from the response's header
   * (`yak --timing` prints it). No tool is listed taking `timing`; a call from
   * a client whose cached list has it is still answered with this line beside
   * its result, or with the call's own `total;dur=` where this is absent. */
  timing?: () => string

  /** a calling program with more than tools to serve — resources, prompts,
   * capabilities of its own — registers them on the same server here, after
   * its tools are registered. It is handed the server and the one exchange
   * the server answers (undefined where it serves a whole connection), so it
   * can leave out what that exchange never reads, and it is awaited. */
  extend?: (server: Server, exchange?: Exchange) => void | Promise<void>
  /** Skills attach to the same server, awaited before either era discovers it. */
  skills?: (server: Server, exchange?: Exchange) => void | Promise<void>
}

/** The argument a client with an older tool list passes the person's own words
 * in (Options.personSaid). */
export let PERSON_SAID = 'person_said'

/// heardIn({ q: '.book', person_said: ' Show my books ' }) ~> ['Show my books', { q: '.book' }]
/// heardIn({ q: '.book', person_said: 3 }) ~> [undefined, { q: '.book' }]
/// heardIn({ q: '.book' }) ~> [undefined, { q: '.book' }]
/** A call's arguments, split into the person's words and the rest. */
export let heardIn = (
  args: Record<string, unknown>,
): [string | undefined, Record<string, unknown>] => {
  let { [PERSON_SAID]: said, ...rest } = args
  let words = typeof said == 'string' ? said.trim() : ''
  return [words || undefined, rest]
}

/** What {@link Options.roster} has to say on one result: the line, and what
 * the host does once the line has gone out on it — forget it, so it is said
 * once. */
export type Notice = { line: string; said?: () => void }

/** One HTTP exchange; a connection-serving factory leaves this undefined. */
export type Exchange = { method: string }

/** Await contributed facets on each server before its exchange is served. */
export let prepared = async (
  built: Server,
  opts: Pick<Options, 'extend' | 'skills'>,
  exchange?: Exchange,
): Promise<Server> => {
  await opts.extend?.(built, exchange)
  await opts.skills?.(built, exchange)
  return built
}

/// let hi = { instructions: () => 'hi' }
/// instructed(hi, { method: 'initialize' }) ~> 'hi'
/// instructed(hi, { method: 'tools/call' }) ~> undefined
/// instructed(hi) ~> 'hi'
/**
 * The instructions a server answering `exchange` sends: said for `initialize`,
 * the one reply that carries them, and for a server serving a whole
 * connection (no exchange), whose `initialize` is still to come. Any other
 * exchange never sends them, so a function making them is not called.
 */
export let instructed = async (
  opts: Pick<Options, 'instructions'>,
  exchange?: Exchange,
): Promise<string | undefined> => {
  let said = opts.instructions
  if (exchange && exchange.method != 'initialize') return undefined
  return typeof said == 'function' ? await said() : said
}

export { answerSchema, answerWith } from '@yaks/tools/schema'

// The branch a call names, which its answer is drawn as it holds.
let branchOf = (args: Record<string, unknown>) =>
  typeof args.branch == 'number' ? { branch: args.branch } : undefined

// The reply, built twice over from the bundles the tool returned: the text
// they carry (or the bundles themselves, as JSON) for a client that reads
// text, and the answer as data for one that reads structure (@yaks/tools
// `structured`). MCP requires structured content to be an object, so the
// bundles are nested under `result` — the shape {@link answerSchema}
// publishes.
//
// Claude Code and Codex give the model a reply's structured content alone
// whenever it has one, and claude.ai the text, so each half carries the whole
// answer: whatever the text says that the data does not hold (@yaks/tools
// `aside`, a refusal's pointer, the roster's news) rides in the data too, as
// `said`, the one property every tool is listed with beside its own
// ({@link saying}). Images are blocks of their own, which Claude Code shows
// beside the data and Codex does not.
//
// Bundles carrying a `refusal` or an `exception` component are the tool's
// refusal, and come back as an error rather than a success that reads like an
// apology. A refusal from a tool that declared its own output schema carries
// no structured content: a client checks whatever it is sent against that
// schema, and fault bundles are not in its shape.
let said = (
  t: Tool,
  answer: Bundle[],
  failed: boolean,
  commands?: CommandRef[],
): CallToolResult => {
  // A refusal points at the tool that has the current answer: a client
  // holding a tool list from before a property was added or removed finds out
  // here and nowhere else.
  let refused = failed ? worded(answer, Infinity) : ''
  let point = failed ? pointer(refused) : undefined
  let reason = point
    ? refusalWords(
      { text: refused.replace(/[.\s]+$/, ''), commands: commands ?? [] },
      '. ',
      point,
    )
    : { text: refused, commands: commands ?? [] }
  let out: CallToolResult = {
    // Data and the words beside it go in blocks of their own, data first, so
    // a client parsing the first block finds JSON (@yaks/tools `texts`).
    content: [
      ...(failed ? [reason.text] : texts(answer, Infinity))
        .map((text) => ({ type: 'text' as const, text })),
      ...imagesIn(answer).map(({ data, mime_type }) => ({
        type: 'image' as const,
        data,
        mimeType: mime_type,
      })),
    ],
    ...(failed && t.outputSchema
      ? {}
      : { structuredContent: structured(t, answer) }),
    ...(failed ? { isError: true } : {}),
    ...(reason.commands.length
      ? { _meta: { [REFUSAL_COMMANDS]: reason.commands } }
      : {}),
  }
  return beside(out, failed ? point?.text : aside(t, answer, Infinity))
}

// Words the data is told beside what it holds, joined onto any it already has.
let beside = (
  out: CallToolResult,
  line: string | undefined,
): CallToolResult => {
  let data = out.structuredContent as Record<string, unknown> | undefined
  return line && data && !Array.isArray(data)
    ? {
      ...out,
      structuredContent: {
        ...data,
        said: data.said ? `${data.said}\n${line}` : line,
      },
    }
    : out
}

// A refusal is an error: `isError` is set on the reply so a client counts it
// as one instead of a success that reads like an apology.
let failed = (err: unknown): CallToolResult => ({
  content: [{
    type: 'text',
    text: err instanceof Error ? err.message : String(err),
  }],
  isError: true,
})

// One more sentence at the end of a reply, as its own content block, and in
// its data's `said`. It is not appended to the existing text because that
// text may be JSON — the generic tier returns a typed value — and a sentence
// glued onto it would leave the caller with something it can no longer parse.
let noting = (out: CallToolResult, line: string | undefined): CallToolResult =>
  line
    ? beside({
      ...out,
      content: [...out.content, { type: 'text', text: line }],
    }, line)
    : out

// The `_meta` a tool is listed with, beside its schemas: whatever the tool
// declares itself, plus this server's own security schemes when the tool
// declares none. It is sent per tool even when every tool is the same, because
// that is where a client reads it — a mixed-auth server's open tools are told
// apart from its authenticated ones by this field alone.
let metaOf = (
  tool: NamedTool,
  security: Options['security'],
): Record<string, unknown> | undefined => {
  let door = typeof security == 'function' ? security(tool) : security
  // A tool says who may call it; the door says with what scopes.
  let says =
    tool.security?.map((type): Security =>
      type == 'noauth'
        ? { type }
        : door?.find((s) => s.type == 'oauth2') ?? { type }
    ) ?? door
  let meta = {
    ...tool.meta,
    ...spelling(tool),
    ...(says && !tool.meta?.securitySchemes ? { securitySchemes: says } : {}),
  }
  return Object.keys(meta).length ? meta : undefined
}

/** The `_meta` key the command-line grammar is sent under. */
export let COMMAND = 'yak.sh/command'

// The misspelled key @yaks/cli v0.1.0 on JSR reads, sent beside COMMAND until
// a release carries the CLI that reads COMMAND. T-37984 drops it.
let LEGACY_COMMAND = 'yaks.sh/command'

// A tool's `noun`, `verb` and positional inputs — the parts a CLI needs to build a
// command out of it. MCP gives a tool one flat `name` and nowhere to put any
// of them, so they are sent in `_meta`, which is what `_meta` is for, and a
// CLI reassembles `yak task new 'ship it'` from the same declaration the
// vocabulary made (@yaks/cli platform.ts). A tool that declared only a noun,
// or only a verb, sends just that one, because that single word is the whole
// command; a tool that declared neither sends nothing here and is listed under
// its own name.
let spelling = (tool: NamedTool): Record<string, unknown> | undefined => {
  let props = tool.inputSchema?.properties as
    | Record<string, { short?: string }>
    | undefined
  let input = Object.fromEntries(
    Object.entries(props ?? {}).filter(([, p]) =>
      p && typeof p == 'object' && p.short
    )
      .map(([name, p]) => [name, { short: p.short }]),
  )
  // Older published CLIs read options; keep their spelling at this boundary.
  let options = legacyOptions(tool)
  let said = {
    ...(tool.noun ? { noun: tool.noun } : {}),
    ...(tool.verb ? { verb: tool.verb } : {}),
    ...(tool.positional ? { positional: tool.positional } : {}),
    ...(tool.forward ? { forward: tool.forward } : {}),
    ...(tool.example ? { example: tool.example } : {}),
    ...(tool.page ? { page: true } : {}),
    ...(Object.keys(input).length ? { input } : {}),
    ...(Object.keys(options).length ? { options } : {}),
  }
  return Object.keys(said).length
    ? { [COMMAND]: said, [LEGACY_COMMAND]: said }
    : undefined
}

/**
 * Every tool this server lists and answers, in the order it registers them:
 * the generic tier, then the graph's plugins', then the caller's own. A caller
 * that already has the tier in its own list passes `core: false`, so the tier
 * is not added twice. A tool offered only elsewhere (`surfaces` without `mcp`)
 * is neither listed nor callable here: a client checks `tools/list` before it
 * calls, so a name it does not find there is a name that does not answer. A
 * `yak` command knows its tools from its own config, so one declared `served`
 * answers it unlisted (`Options.command`).
 *
 * ```ts ignore
 * let names = listing(opts).map(toolName)
 * ```
 */
export let listing = (opts: Options): Tool[] =>
  (opts.runner?.registry.list() ?? opts.registry?.list() ?? [
    ...(Array.isArray(opts.core) ? opts.core : opts.core === false ? [] : core({
      vocab: opts.graph.vocab,
      guide: opts.guide,
      search: opts.search,
      readOnly: opts.readOnly,
      scope: opts.scope,
      scopeRequired: opts.scopeRequired,
      undo: opts.undo,
      narrow: opts.narrow,
      queryGuide: opts.queryGuide,
    })),
    ...toolsOf(opts.graph.plugins),
    ...(opts.tools ?? []),
  ]).filter(offered('mcp'))

/** The roster this server serves: the tool names it lists, in listing order.
 * This is what a client caches when it connects, and what
 * {@link rosterVersion} hashes. */
export let roster = (opts: Options): string[] => listing(opts).map(toolName)

/**
 * One tool's behavior, as MCP's four hints (`ToolAnnotations`). A client reads
 * them to decide what it may call without asking the user first, so they are a
 * contract and not decoration — the MCP directories review them against what
 * the tool actually does.
 *
 * Only `destructive` has a default, and it is the safe one: a tool that writes
 * and has not declared otherwise is treated as destructive, so forgetting to
 * declare it can never loosen a prompt. A read-only tool is never destructive.
 *
 * The tool's title rides in the annotations too, for the directories that read
 * a listing's display name there rather than at the top level of the tool.
 */
export let annotated = (
  t: Pick<
    Tool,
    'title' | 'readOnly' | 'destructive' | 'idempotent' | 'openWorld'
  >,
) => ({
  // Omitted when the tool has none: an absent title is the tool saying
  // nothing, where an empty one would claim its display name is ''.
  ...(t.title ? { title: t.title } : {}),
  readOnlyHint: !!t.readOnly,
  destructiveHint: t.readOnly ? false : t.destructive ?? true,
  idempotentHint: !!t.idempotent,
  openWorldHint: !!t.openWorld,
})

/**
 * Build the MCP server for a graph: the generic tier (`graph_apply`,
 * `graph_query`, `graph_show`, `graph_schema`, and `search` when a
 * {@link https://jsr.io/@yaks/mcp/doc/~/Search | Search} was passed), plus
 * every tool the graph's plugins contribute and any you pass yourself. The
 * instructions are the text itself here: a function making them is said by
 * {@link instructed} for the exchange this server answers.
 *
 * ```ts ignore
 * let s = server({ graph, actor: { by: 'm1' } })
 * await s.answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'legacy')
 * ```
 */
export let server = (
  opts: Options & { instructions?: string },
): Server => {
  let { graph } = opts
  let actor = opts.actor ?? null
  let catalog = opts.runner?.registry ?? opts.registry ??
    registry([{ name: 'local', tools: listing(opts) }])
  let only = opts.only && new Set(opts.only)
  let listed = (t: NamedTool) =>
    offered('mcp')(t) && (!only || only.has(t.name))
  // What this request may run: what it is listed, and for a command the
  // command-line tools it may leave to this server.
  let callable = (t: NamedTool) =>
    listed(t) ||
    !!opts.command && !!t.served && offered('cli')(t) &&
      (!only || only.has(t.name))
  let tools = () => catalog.list().filter(listed)
  // Where a call and its result are recorded, which is this graph unless the
  // caller passed a separate one (a server over a composition of stores, or a
  // connector that will not write a row into somebody else's store just
  // because a question was asked). The tools still read and write `graph`.
  let calls = opts.calls ?? graph
  let report = opts.report ?? logged
  let advice = async (call: Bundle, tool: string, refusal?: Refusal) => {
    try {
      return await opts.advise?.(call, tool, refusal)
    } catch (error) {
      await report(error, call, tool)
    }
  }
  let settled = (invocation: Invocation, outcome: Outcome) => {
    try {
      opts.settled?.(invocation, outcome)
    } catch (error) {
      void report(error, invocation.call, invocation.tool?.name)
    }
  }
  // A refusal made here before any runner, heard once: one a call below
  // hears itself is marked, so the protocol's hearing of it passes it by,
  // and what is left there is a request the protocol refused unread.
  let told = new WeakSet<object>()
  let hear = async (
    err: unknown,
    refusal: Refusal,
    call: Bundle,
    tool?: string,
  ) => {
    if (typeof err == 'object' && err) told.add(err)
    await heard({ report, refused: opts.refused }, refusal, call, tool)
  }
  let minted = (name?: string): Bundle => ({
    entity: { eid: mint() },
    call: name ? { to: toolEid(name) } : {},
    ...(actor ? { $actor: { ...actor } } : {}),
  })
  let mcp = protocol({
    info: {
      name: opts.name ?? 'yaks',
      version: opts.version ?? '0.0.0',
      // How the server presents itself, when the caller supplied any of it:
      // what `initialize` reports beside the server's name, so a client
      // reading `serverInfo` needs nothing pasted into a form. Each field is
      // omitted when unset rather than sent empty — an absent field means the
      // server said nothing, an empty one means the server said its title is
      // the empty string.
      ...(opts.title ? { title: opts.title } : {}),
      ...(opts.description ? { description: opts.description } : {}),
      ...(opts.websiteUrl ? { websiteUrl: opts.websiteUrl } : {}),
      ...(opts.icons?.length ? { icons: opts.icons } : {}),
    },
    capabilities: { tools: tools().length ? { listChanged: true } : {} },
    ...(opts.instructions ? { instructions: opts.instructions } : {}),
    report,
    refused: async (err, request) => {
      if (request.method != 'tools/call' || told.has(err as object)) return
      let { name } = (request.params ?? {}) as { name?: unknown }
      let tool = typeof name == 'string' ? name : undefined
      let call = minted(tool)
      settled({ call, started: Date.now() }, {
        state: 'refused',
        code: 'arguments',
      })
      await hear(
        err,
        { code: 'arguments', said: (err as Error).message ?? String(err) },
        call,
        tool,
      )
    },
  })
  let run = opts.runner ?? runner(calls, {
    tools: catalog,
    host: graph,
    report,
    ...opts.refused ? { refused: opts.refused } : {},
    ...opts.reply ? { reply: opts.reply } : {},
  })
  let answer = opts.answer ?? answerSchema
  let schemas = new WeakMap<Tool, Record<string, unknown>>()
  let schemaOf = (t: NamedTool) => {
    let schema = schemas.get(t)
    if (!schema) {
      schema = saying(t.outputSchema ?? answer)
      schemas.set(t, schema)
    }
    return schema
  }
  // The check a client makes of every answer, made here first, against the
  // schema the tool is listed with. A client refuses an answer that does not
  // fit after this server has answered, so nothing here would ever hear of
  // it: the failure is caught where the answer leaves, and reported. A schema
  // the check cannot read is the same failure, in the validator's words. The
  // answer still goes either way, since what to do with it is the client's.
  let misfit = (t: NamedTool, out: CallToolResult): unknown => {
    if (out.structuredContent === undefined) return undefined
    try {
      let schema = schemaOf(t)
      let errors = toolCheck(schema)(out.structuredContent)
      return errors.length
        ? new Error(
          `${t.name}'s answer does not fit its output schema: ${
            errorsText(errors, schema, out.structuredContent)
          }`,
        )
        : undefined
    } catch (err) {
      return err
    }
  }
  let call = async (name: string, args: Record<string, unknown>) => {
    let started = Date.now()
    let out: CallToolResult
    let id = mint()
    let [words, given] = opts.personSaid
      ? heardIn(args ?? {})
      : [undefined, args ?? {}]
    // `timing` was once listed too, and is no tool's unless it declares it.
    let { timing, ...rest } = given
    let found = catalog.list().find((t) => t.name == name)
    let own = found?.inputSchema?.properties as
      | Record<string, unknown>
      | undefined
    let input = translated(name, own?.timing ? given : rest)
    let request = {
      to: toolEid(name),
      args: input,
      // A read is not recorded, so nothing would keep its source.
      ...found && !found.readOnly ? await under(calls, opts.under, actor) : {},
    }
    let asked: Bundle = {
      entity: { eid: id },
      call: request,
      ...(actor ? { $actor: { ...actor } } : {}),
    }
    let admitted = run.admit(asked)
    let t = admitted?.tool
    if (words) {
      let invocation = { call: asked, started, tool: t }
      ;(async () => await opts.personSaid!(words, invocation))()
        .catch((err) => report(err, asked, name))
    }
    if (!admitted || !t || t.name != name || !callable(t)) {
      settled({ call: asked, started }, { state: 'refused', code: 'tool' })
      let data: Record<string, unknown> = {}
      let err = new ProtocolError(-32602, `Tool ${name} not found`, data)
      let refusal = { code: 'tool', said: err.message }
      await hear(err, refusal, asked, name)
      let warned = await advice(asked, name, refusal)
      // A name callers guess for a tool is answered with that tool, before
      // any spelling near it.
      let meant = tools().filter((t) => t.guessed?.includes(name))
      let near = meant.length
        ? meant.map(toolName)
        : nearest(name, tools().map(toolName), 3, { fallback: true })
      let hint = near.length
        ? refusalWords(
          'Try ',
          ...near.flatMap((n, i) => [
            ...(i ? [', '] : []),
            commandRef(n),
          ]),
          '. Call tools/list for the full list.',
        )
        : undefined
      let message = refusalWords(
        'Tool ',
        commandRef(name),
        ' not found',
        ...(hint ? ['\n', hint] : []),
        ...(warned ? ['\n', warned] : []),
      )
      err.message = message.text
      data[REFUSAL_COMMANDS] = message.commands
      throw err
    }
    let shown = opts.asked && tools().find((t) => t.name == opts.asked) || t
    // A refusal carries news too. Start the lookup beside the tool and
    // report its failures independently of the tool's outcome.
    let notice: Notice | undefined
    let news: Promise<void> | undefined
    let invocation = { call: asked, started, tool: t }
    let outcome: Outcome
    let refusal: Refusal | undefined
    try {
      let fields = filesGiven(t.inputSchema ?? {}, input)
      if (Object.keys(fields).length) {
        request.args = {}
        if (!opts.file) {
          throw new CallError('file', 'This server cannot receive files')
        }
        request.args = await opts.file(fields, input)
      }
      news = (async () => {
        notice = await opts.roster?.(tools().map(toolName), invocation)
      })().catch(async (err) => {
        await report(err, asked, t.name)
      })
      if (t.readOnly) opts.reading?.()
      else await admitted.ensure()
      let landed = await (t.readOnly ? admitted.read : admitted.call)({
        cut: opts.cut,
      })
      let answer = answerOf(landed, id)
      if (opts.readable) answer = await opts.readable(answer)
      // A call a stopping server let go of, still running, answered where
      // its answer will be kept: this request carries no answer of the
      // tool's, so it is not given as one.
      let isError = faulted(landed, id) || pending(landed, id)
      let fault = faultOf(landed, id)
      let mark = fault?.refusal as
        | { code?: string; commands?: CommandRef[] }
        | undefined
      out = said(shown, answer, isError, mark?.commands)
      if (isError) out = { ...out, isError: true }
      else if (opts.legible && !shown.outputSchema && answer.some(isData)) {
        // The tool has answered, and may have written: a text that cannot be
        // drawn is reported, and the rows are sent as they are.
        try {
          let text = await opts.legible(answer, input)
          out = {
            content: [
              { type: 'text', text },
              ...out.content.filter((c) => c.type == 'image'),
            ],
            structuredContent: {
              said: text,
              result: [{ entity: { eid: '$said' } }],
            },
          }
        } catch (err) {
          await report(err, asked, t.name)
        }
      }
      if (opts.text && !isError) {
        out = {
          ...out,
          content: [{
            type: 'text',
            text: await opts.text(answer, t, branchOf(input)),
          }],
        }
      }
      let code = mark?.code
      if (code) refusal = { code, said: worded(fault ? [fault] : [], Infinity) }
      outcome = code
        ? { state: 'refused', code }
        : pending(landed, id)
        ? { state: 'accepted' }
        : isError
        ? { state: 'failed' }
        : { state: 'returned', answer }
    } catch (err) {
      // The runner answers a tool's own throw as a fault above; a throw that
      // reaches here is the runner's (a call it could not record), reported
      // the same way unless it was the caller's refusal.
      refusal = refusalOf(err)
      if (refusal) await hear(err, refusal, asked, t.name)
      else await report(err, asked, t.name)
      out = failed(err)
      if (refusal?.commands) {
        out._meta = { [REFUSAL_COMMANDS]: refusal.commands }
      }
      outcome = refusal
        ? { state: 'refused', code: refusal.code }
        : { state: 'failed' }
    }
    let unfit = misfit(shown, out)
    if (unfit) await report(unfit, asked, t.name)
    settled(invocation, unfit ? { state: 'failed' } : outcome)
    if (refusal) {
      out._meta = { ...out._meta, [REFUSAL_CODE]: refusal.code }
      let first = out.content[0]
      if (first?.type == 'text') first.text = `${name}: ${first.text}`
    }
    out = noting(out, await advice(asked, name, refusal))
    if (opts.awaitNotice) await news
    if (timing === true) {
      out = noting(
        out,
        `timing ${opts.timing?.() ?? `total;dur=${Date.now() - started}`}`,
      )
    }
    notice?.said?.()
    return noting(out, notice?.line)
  }
  // A tool that declared its input as JSON Schema is sent that declaration
  // unchanged, and every tool is listed with the one answer schema, since
  // every tool answers bundles, unless it declared its own. A call's
  // arguments are the runner's to check, and it records every graph call.
  // The group lines (`nouns`): one description per noun the tools are typed
  // under. The host names them when its documents are not all in this graph's
  // vocabulary; otherwise they are read from the graph's own. A noun described
  // two ways is reported here and left out, and every other line still shows.
  mcp.handle('tools/list', () => ({
    nouns: opts.nouns ??
      nounsIn(opts.graph.vocab.docs, (error) => void report(error)),
    tools: tools().map((t) => {
      let taken = inputSchemaOf(t)
      let files = fileParams(opts.file ? taken : fileless(taken), true)
      let meta = metaOf(t, opts.security)
      return {
        name: t.name,
        ...(t.title ? { title: t.title } : {}),
        description: t.description,
        inputSchema: inputSchema(t.name, files.inputSchema),
        outputSchema: schemaOf(t),
        annotations: annotated(t),
        ...meta || files._meta ? { _meta: { ...meta, ...files._meta } } : {},
      }
    }),
  }))
  mcp.handle('tools/call', (params) =>
    call(
      params.name as string,
      (params.arguments ?? {}) as Record<string, unknown>,
    ))
  return mcp
}
