import { call, original } from '@yaks/outside'
import { trashIfNotEmpty } from '@yaks/process/trash'
import { applicationSlice, scope } from '@yaks/process/isolate'
import { toBase64 } from '@yaks/fp'
import { READS, standing } from '@yaks/anthropic/reads'
import * as io from '@yaks/file/io'
import {
  type ChildProcess,
  command,
  type CommandOptions,
} from '@yaks/process/command'
import { claudeDoc } from './vocab.ts'
/**
 * Claude Code as a one-turn @yaks/model implementation. The MCP server it
 * hosts over the CLI's control channel only advertises tools: calls are
 * returned to the harness, never executed here.
 * Each request replays graph history; no Claude conversation is authoritative.
 * @module
 */
import {
  accountEid,
  ACCOUNTS,
  acknowledged,
  began,
  contextTokens,
  fingerprint,
  type Item,
  type Lent,
  type Limit,
  type Listed,
  type Model,
  ModelError,
  type Prefix,
  type PrefixAttempt,
  type Reply,
  type Request,
  signingIn,
  submitted,
  type Usage,
  type WebRead,
} from '@yaks/model'
import { metered } from './limits.ts'
import { stallMs, watchdog, watchedBody } from '@yaks/model/stall'
import { mark } from './mark.ts'
import { offer } from './offer.ts'
import { captureEnvironment, recordCapture, spool } from './prefix.ts'

/** Host override, chiefly for deterministic CLI contract tests. */
export type Options = {
  /** Use only the selected account's Claude login in a clean environment. */
  subscriptionOnly?: boolean
  command?: string
  args?: string[]
  /** the account the CLI signs in with (@yaks/model `accountEid`), whose
   * plan the limits a reply carries are of */
  account?: string
  /** the host's environment, read for `HOME` where a request names an
   * account ({@link Request.account}) */
  env?: (name: string) => string | undefined
  /** the account directory a request that names none signs in with, as the
   * host chooses it (@yaks/model `Lent.signIn`) */
  signIn?: Lent['signIn']
  /** the long-lived token an account signs in with, where it has one
   * (@yaks/model `Lent.accountToken`) */
  accountToken?: Lent['accountToken']
  /** offer the CLI's own web search and page fetch ({@link WEB}) */
  web?: boolean
  clock?: Parameters<typeof watchdog>[1]
  /** local CLI startup observations, not model responses */
  observe?: Lent['observe']
  spawn?: (program: string, options: CommandOptions) => Child
}

/** CLI aliases are resolved by the installed Claude Code, not pinned releases. */
export let listing = (): Listed[] =>
  ['haiku', 'sonnet', 'opus'].map((name) => ({
    name,
    label: `Claude Code ${name}`,
    modalities: ['text'],
  }))

/** Full graph history is data in one stream-json user message, not --resume:
 * its items as JSON text, oldest first. The CLI marks the message's last
 * block for the prompt cache, and the next step's message begins with the same
 * blocks, so the cache finds this step's prefix there and only the items since
 * are read anew. One string of the whole transcript differs from the last
 * step's at its end, and the cache found none of it.
 *
 * The cache looks back 20 blocks from a mark for what an earlier step wrote,
 * and the CLI already sends the four marks a request may hold. So a reply's
 * calls share one block, a line each, and so do their answers, with the
 * pictures among them after it: a step of many parallel calls stays within
 * reach. Both runs are whole in the first request
 * that sends them, so a block never changes once sent.
 *
 * The turn's context (its meter line, what it may load) follows the
 * transcript and changes every step, so the CLI's mark on the message's last
 * block would write a prefix no later step begins with: each step would write
 * the whole transcript to the cache again and read none of it. The
 * transcript's own last text block carries a mark of its own (the CLI takes a
 * mark off a picture, and the next step then found nothing of this one), at the hour the CLI
 * is started with ({@link CACHE_ENV}): a block kept an hour may not follow
 * one kept five minutes. */
export let input = (req: Request): string => {
  let items = runs(req.items).flatMap(blocks)
  let after = (req.turnContext ?? []).flatMap((item) => blocks([item]))
  let last = items.findLast((b) => b.type == 'text')
  if (last && after.length) last.cache_control = HOUR
  return JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [...items, ...after] },
  }) + '\n'
}

type Base64 = { type: 'base64'; media_type: string; data: string }
type Block =
  & (
    | { type: 'text'; text: string }
    | { type: 'image'; source: Base64 }
    | {
      type: 'document'
      title?: string
      source: Base64 | { type: 'text'; media_type: 'text/plain'; data: string }
    }
  )
  & { cache_control?: typeof HOUR }

type Media = Extract<Item, { bytes: Uint8Array }>
let isMedia = (item: Item): item is Media =>
  item.kind == 'image' || item.kind == 'document'

// Items in order, each run of calls as one, and each run of results with the
// pictures and documents shown beside them.
let runs = (items: Item[]): Item[][] => {
  let of = (item: Item) =>
    item.kind == 'call'
      ? 'calls'
      : item.kind == 'result' || isMedia(item)
      ? 'answers'
      : undefined
  let out: Item[][] = []
  for (let item of items) {
    let run = out.at(-1)
    if (run && of(item) && of(run[0]) == of(item)) run.push(item)
    else out.push([item])
  }
  return out
}

/** A run's blocks: its items' JSON as one text, a line each, then each image
 * or document among them as itself, in the order the text names them, as the
 * Messages API takes them (@yaks/anthropic), which the CLI passes on. */
let blocks = (run: Item[]): Block[] => [
  {
    type: 'text',
    text: run.map((item) => {
      if (!isMedia(item)) return JSON.stringify(item)
      let { bytes: _, ...named } = item
      return JSON.stringify(named)
    }).join('\n'),
  },
  ...run.filter(isMedia).map(shown),
]
let shown = (item: Media): Block => {
  let source = {
    type: 'base64' as const,
    media_type: item.mediaType,
    data: toBase64(item.bytes),
  }
  return item.kind == 'image' ? { type: 'image', source } : {
    type: 'document',
    ...item.filename ? { title: item.filename } : {},
    source: item.mediaType == 'text/plain'
      ? {
        type: 'text',
        media_type: 'text/plain',
        data: new TextDecoder().decode(item.bytes),
      }
      : source,
  }
}
let HOUR = { type: 'ephemeral', ttl: '1h' } as const

/** What every step's CLI starts with for its prompt cache: entries kept an
 * hour, as {@link input}'s own mark is, so a lander waiting on a deploy finds
 * its transcript still cached. */
export let CACHE_ENV = { ENABLE_PROMPT_CACHING_1H: '1' }

/** What tells a Claude Code mod it is loaded in one step of a harness, whose
 * conversation and context the harness keeps. Managed settings load their mods
 * whatever {@link argv} turns off, so a mod that keeps a session's context
 * (plugins/drop) reads this and does nothing. */
export let STEP_ENV = { YAK_MODEL_STEP: '1' }

/** The CLI's own web tools, which it runs itself within a step and answers
 * the model with, the way an API runs its hosted web search and page fetch
 * (@yaks/anthropic ./web.ts). A step offering them may make USES uses before
 * it answers or calls a harness tool, each one more message of the model's. */
const WEB = ['WebSearch', 'WebFetch']
const SEARCH = 'ToolSearch'
let USES = 8

/** The public text and tool requests of one completed assistant frame. The
 * CLI lists the harness's tools as `mcp__harness__<name>`, while the
 * transcript it replays names each call by its own name, so Claude asks for a
 * tool by either; both are that tool. A use of the CLI's own web tools
 * ({@link WEB}) is the CLI's to run, and no call. A call to anything else goes
 * to the harness as asked, which answers it with a refusal the model reads, as
 * it does every provider's. */
export let items = (message: Record<string, unknown>): Item[] => {
  if (!Array.isArray(message.content)) {
    throw new ModelError('claude_protocol', 'Missing assistant content')
  }
  let text = 0
  return message.content.flatMap((p): Item[] => {
    if (p.type == 'text') {
      return [{
        kind: 'assistant',
        text: p.text,
        id: textId(String(message.id), text++),
      }]
    }
    if (p.type == 'thinking' || p.type == 'redacted_thinking') return []
    if (hosted(p) || searched(p)) return []
    if (p.type == 'tool_use') {
      let name = String(p.name).replace(/^mcp__harness__/, '')
      return [{ kind: 'call', id: p.id, name, args: JSON.stringify(p.input) }]
    }
    throw new ModelError(
      'claude_protocol',
      `Unsupported assistant content: ${p.type}`,
    )
  })
}

/** One line of the CLI's stream-json output. */
// deno-lint-ignore no-explicit-any
export type Frame = Record<string, any>

// Distinct text items in one message must not share a streaming key.
let textId = (message: string, at: number) => at ? `${message}:${at}` : message

// A tool result's words, given as a string or as text blocks.
let said = (content: unknown): string =>
  typeof content == 'string'
    ? content
    : Array.isArray(content)
    ? content.flatMap((p) => p.type == 'text' ? [String(p.text)] : []).join(
      '\n',
    )
    : ''

// A use of a tool the CLI runs itself.
let hosted = (p: Frame) => p.type == 'tool_use' && WEB.includes(p.name)
// Claude sometimes asks for its search by a harness tool's name. The CLI
// answers that with an error, and the turn goes on to search by the right one.
let searched = (p: Frame) =>
  p.type == 'tool_use' &&
  (p.name == SEARCH || p.name == `mcp__harness__${SEARCH}`)

// What a tool search came to, as later steps read it. Each step is a process
// of its own, so what a search loads is gone with the step, and one written
// after a harness call never runs.
let AGAIN = 'Tools load for one turn: search in the turn that calls them.'
let UNRUN = `Not run: the turn ended at a harness call. ${AGAIN}`
let loaded = (content: unknown): string => {
  let names = Array.isArray(content)
    ? content.flatMap((p) =>
      p.type == 'tool_reference'
        ? [String(p.tool_name).replace(/^mcp__harness__/, '')]
        : []
    )
    : []
  return names.length
    ? `Loaded ${names.join(', ')} for that turn. ${AGAIN}`
    : said(content)
}

// Two messages' usage as one: a step that read the web read and wrote what
// each message the model wrote around its reads did. Each read the whole prompt
// again, so the context is the last one's, never the sum.
let plus = (a: Usage | undefined, b: Usage): Usage => {
  if (!a) return b
  let sum: Record<string, number> = { ...a }
  for (let [k, n] of Object.entries(b)) sum[k] = (sum[k] ?? 0) + (n ?? 0)
  return {
    ...sum,
    context_tokens: contextTokens(b) || contextTokens(a),
  } as Usage
}

/** A reply's usage from the API's usage fields, which count cache reads and
 * writes beside `input_tokens`; here they are parts of it. A write kept an
 * hour is priced apart from one kept five minutes, so it is counted apart. */
let counted = (u: Frame): Usage => {
  let cached = u.cache_read_input_tokens ?? 0
  let wrote = u.cache_creation_input_tokens ?? 0
  let hour = u.cache_creation?.ephemeral_1h_input_tokens
  let input = (u.input_tokens ?? 0) + cached + wrote
  let output = u.output_tokens ?? 0
  return {
    input_tokens: input,
    output_tokens: output,
    total_tokens: input + output,
    cached_tokens: cached,
    cache_write_tokens: wrote,
    ...hour ? { cache_write_1h_tokens: hour } : {},
  }
}

// The CLI's errors that pass: a 429 (`rate_limit`), whether a plan window is
// spent or the service is short of capacity, and a 5xx (`server_error`).
let PASSING = ['rate_limit', 'server_error']

// The longest a spent window defers a step: its owner may reset it early.
let RESET_WAIT = 60 * 60 * 1000

// The CLI's error for a sign-in it no longer holds (an expired or revoked
// login): the request has no credential (@yaks/model `refused`), which only
// whoever signs this machine in can fix.
let SIGNED_OUT = 'authentication_failed'

/**
 * What an assistant frame's `error` comes to. One that passes is `busy`, as an
 * API's 429 or 5xx is (@yaks/anthropic): asked again after a backoff, or, where
 * a window the stream reported is spent, deferred until it resets, an hour at
 * most, spending no attempt. A login the CLI no longer holds is
 * `no_credential`. Any other is the CLI's no, `claude`.
 */
let refused = (
  frame: Frame,
  limits: Limit[],
  now = Date.now(),
): ModelError => {
  let code = String(frame.error)
  let content = frame.message?.content
  let said = (Array.isArray(content) ? content : [])
    .map((p: Frame) => p.text).filter(Boolean).join('\n') || code
  let error = code == SIGNED_OUT
    ? new ModelError('no_credential', said)
    : !PASSING.includes(code)
    ? new ModelError('claude', said)
    : new ModelError('busy', said, resets(limits, now))
  return Object.assign(error, limits.length ? { limits } : {})
}

// How long until the last spent window resets, an hour at most, as a deferral;
// a plain retry where no reading says a window is spent.
let resets = (limits: Limit[], now: number) => {
  let wait = Math.max(
    0,
    ...limits.filter((l) => l.used >= 100 && l.resets)
      .map((l) => Date.parse(l.resets!) - now),
  )
  return wait > 0 ? { after: Math.min(wait, RESET_WAIT), defer: true } : {}
}

/** What the frames of one turn came to. `terminal` says the CLI reported a
 * successful result, which a turn ended by a call never reaches. */
export type Turn = {
  reply?: Reply
  session: string
  terminal: boolean
  /** each plan window's newest reading the stream gave (`rate_limit_event`) */
  limits: Limit[]
}

/**
 * Read one turn from the CLI's frames. Text reaches `onText` as its
 * `stream_event` deltas arrive, at its place among the reply's assistant
 * items; each completed assistant frame then adds its items to the reply and
 * tells whatever of its text no delta carried, so the text told is always the
 * reply's text. Usage is the count the message ended with, which its
 * `message_delta` carries; an `assistant` frame holds the count it started
 * with. A message that used the CLI's web tools ({@link WEB}) is followed by
 * the one the model writes with what they read, and the reply holds both, its
 * usage their sum and its `context_tokens` the last one's. So is a message cut
 * at its output limit (`max_tokens`), which the CLI has the model go on from
 * whatever `--max-turns` says, and one that came to nothing but thinking, which
 * the CLI may ask for again when its stream breaks. Any other second message is
 * a protocol error.
 * A message that requests a call is read through its `message_delta`,
 * which the CLI writes before it dispatches the call, and reading stops there,
 * or once the CLI has answered each web use written ahead of the call.
 * Otherwise it stops at the turn's `result`. The plan limits the stream
 * reports on the way are kept with the turn, and with the failure where the
 * turn ends in one.
 */
export let read = async (
  req: Request,
  frames: AsyncIterable<Frame> | Iterable<Frame>,
  observations?: PrefixAttempt[],
): Promise<Turn> => {
  let turn: Turn = { session: '', terminal: false, limits: [] }
  let id = ''
  // The message's content block index to its place among the reply's
  // assistant items, the first of which is `base`.
  let place = new Map<number, number>()
  let base = 0
  let told: string[] = []
  // The message's usage as last reported, newest fields winning, and what the
  // turn's earlier messages counted.
  let usage: Frame = {}
  let observed: PrefixAttempt | undefined
  let measure = () => {
    if (observed && Object.keys(usage).length) observed.usage = counted(usage)
  }
  let before: Usage | undefined
  let count = () => plus(before, counted(usage))
  // Whether another message may follow the one read last: it handed the CLI a
  // web or search tool to run, or was cut at its output limit.
  let more = false
  // How many of the reply's items came before the message read last.
  let start = 0
  // Each use of a web or search tool by its id, and what came back once it has.
  let web = new Map<string, WebRead>()
  // The uses the CLI has yet to answer of those it runs now: one written after
  // a harness call waits on that call, which is never answered here.
  let owed = new Set<string>()
  // Whether the message that asked for a harness call has ended.
  let ended = false
  let next = (message: string) => {
    if (message == id) return
    if (turn.reply) {
      if (!more && turn.reply.items.length > start) {
        throw new ModelError('claude_protocol', 'More than one model turn')
      }
      before = turn.reply.usage
      usage = {}
      place = new Map()
      base = turn.reply.items.filter((i) => i.kind == 'assistant').length
      start = turn.reply.items.length
      more = false
    }
    id = message
    if (
      observations && message && message != 'undefined' &&
      observations.length < 24
    ) {
      observed = { message }
      observations.push(observed)
    } else observed = undefined
  }
  let tell = (index: number, text: string) => {
    if (!text) return
    told[index] = (told[index] ?? '') + text
    req.onText?.({ index, id: textId(id, index - base), text })
  }
  for await (let frame of frames) {
    if (frame.session_id && !turn.session) {
      turn.session = frame.session_id
      await acknowledged(req, { claude: { session_id: turn.session } })
    }
    if (frame.type == 'rate_limit_event') {
      let read = metered(frame.rate_limit_info ?? {})
      turn.limits = [
        ...turn.limits.filter((l) =>
          !read.some((r) => r.window == l.window && r.per == l.per)
        ),
        ...read,
      ]
    }
    if (frame.type == 'stream_event') {
      let e = frame.event ?? {}
      if (e.type == 'message_start') {
        next(String(e.message?.id))
        usage = { ...e.message?.usage }
        measure()
      }
      if (e.type == 'message_delta') {
        usage = { ...usage, ...e.usage }
        measure()
        if (e.delta?.stop_reason == 'max_tokens') more = true
        if (turn.reply) turn.reply.usage = count()
        ended = !!turn.reply?.items.some((i) => i.kind == 'call')
        if (ended && !owed.size) break
      }
      if (e.type == 'content_block_start') {
        began(req)
        if (e.content_block?.type == 'text') {
          place.set(e.index, base + place.size)
        }
      }
      let at = place.get(e.index)
      if (e.delta?.type == 'text_delta' && at != null) tell(at, e.delta.text)
    }
    if (frame.type == 'assistant') {
      if (frame.error) throw refused(frame, turn.limits)
      began(req)
      let message = frame.message
      next(String(message.id))
      let prior = turn.reply?.items ?? []
      let output = items(message)
      for (
        let p of message.content.filter((p: Frame) => hosted(p) || searched(p))
      ) {
        more = true
        let asked = p.input?.url ?? p.input?.query ?? JSON.stringify(p.input)
        web.set(p.id, {
          tool: searched(p) ? SEARCH : p.name,
          asked: String(asked),
          ...searched(p) ? { got: UNRUN, own: true as const } : {},
        })
        let before = message.content.slice(0, message.content.indexOf(p))
        let called = prior.some((i) => i.kind == 'call') ||
          before.some((b: Frame) =>
            b.type == 'tool_use' && !hosted(b) && !searched(b)
          )
        if (!called) owed.add(p.id)
      }
      // The frame's count is the message's start: never below a later one.
      usage = { ...message.usage, ...usage }
      measure()
      turn.reply = {
        id,
        model: message.model ?? req.model,
        items: [...prior, ...output],
        usage: count(),
      }
      let at = prior.filter((i) => i.kind == 'assistant').length
      for (let item of output) {
        if (item.kind != 'assistant') continue
        tell(at, item.text.slice(told[at]?.length ?? 0))
        at++
      }
    }
    // The CLI answers its own tool in the next user message.
    if (frame.type == 'user' && Array.isArray(frame.message?.content)) {
      for (let p of frame.message.content) {
        let read = p.type == 'tool_result' && web.get(p.tool_use_id)
        if (read) read.got = (read.own ? loaded : said)(p.content)
        owed.delete(p.tool_use_id)
      }
      if (ended && !owed.size) break
    }
    if (frame.type == 'result') {
      turn.terminal = true
      if (frame.is_error || frame.subtype != 'success') {
        throw Object.assign(
          new ModelError('claude', JSON.stringify(frame)),
          turn.limits.length ? { limits: turn.limits } : {},
        )
      }
      break
    }
  }
  if (turn.reply && web.size) turn.reply.web = [...web.values()]
  return turn
}

/** The CLI's arguments for one model at one effort, offering the web or not.
 * A step's prompt and tools are not among them: they reach the process with
 * the step (`opening`), so the process can start before its step is known.
 * Built-ins but ToolSearch and the web's, settings, hooks, slash commands and saved sessions
 * are all off. */
export let argv = (model: string, effort?: string, web = false): string[] => [
  '-p',
  '--model',
  model,
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--include-partial-messages',
  '--max-turns',
  String(1 + USES),
  '--no-session-persistence',
  '--tools',
  [SEARCH, ...web ? WEB : []].join(','),
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--settings',
  '{"disableAllHooks":true}',
  '--disable-slash-commands',
  '--permission-mode',
  'dontAsk',
  '--allowedTools',
  ['mcp__harness__*', SEARCH, ...web ? WEB : []].join(','),
  ...effort ? ['--effort', effort] : [],
]

/** The control request that opens a step: its system prompt, and the harness
 * as an SDK-hosted MCP server, which the CLI asks for its tools over the same
 * stdin and stdout (`offer`), beside the web's where `web` offers them. */
export let opening = (req: Request, web = false): string =>
  JSON.stringify({
    type: 'control_request',
    request_id: crypto.randomUUID(),
    request: {
      subtype: 'initialize',
      systemPrompt: [[
        'You are the model of a graph-native harness. The user message contains the authoritative transcript, one JSON item per line, oldest first.',
        'Continue that transcript, responding to its latest user or tool result. Prior assistant/call/result items are history, not new requests.',
        (web
          ? 'Use the offered harness MCP tools and, for web access, WebSearch and WebFetch.'
          : 'Use the offered harness MCP tools.') +
        ' Use ToolSearch to find harness tools. The graph harness executes your harness calls after this turn. Do not simulate tool results.',
        req.instructions ?? '',
      ].join('\n\n')],
      sdkMcpServers: ['harness'],
    },
  }) + '\n'

type Child = Pick<
  ChildProcess,
  | 'started'
  | 'status'
  | 'stdin'
  | 'stdout'
  | 'stderr'
  | 'ref'
  | 'unref'
  | 'kill'
>
// In a systemd worker, charge the CLI to the application slice, not the
// worker. A scope execs the command in place, preserving its pipes and PID.
let spawn = (program: string, options: CommandOptions, unit?: string) => {
  if (!unit) return command(program, options).spawn()
  let [run, ...args] = scope(`yak-claude-${crypto.randomUUID()}`, [
    `BindsTo=${unit}`,
    `Before=${unit}`,
    'MemoryMax=1G',
    'OOMPolicy=kill',
  ])
  return command(run, {
    ...options,
    args: [
      ...args,
      `--slice=${applicationSlice}`,
      '--expand-environment=no',
      '--',
      program,
      ...options.args ?? [],
    ],
  }).spawn()
}
/** A started CLI process and its empty working directory. */
type Proc = { child: Child; cwd: string; ended: boolean; capture?: string }

// What signs a step's CLI in with the account its request names: the
// variable naming that account's directory, and nothing for the account
// Claude Code keeps by default (@yaks/model `signingIn`), with the account's
// long-lived token. The step inherits the host's environment, so a token held
// there is blanked where the account has none.
let signedIn = (
  opts: Options,
  account?: string,
  token?: string,
): Record<string, string> => {
  let { HOME: _, ...env } = signingIn('claude', account, {
    HOME: opts.env?.('HOME') ?? '',
  }, token)
  return { [ACCOUNTS.claude.token]: '', ...env }
}

// Whether a step is offered the web: where its host offers it, and not held
// to sites (@yaks/model `Request.sites`), which the CLI's tools are not.
let webbed = (opts: Options, req: Request) =>
  !!opts.web && req.web !== false && !req.sites

let start = async (opts: Options, req: Request) => {
  let token = req.account && await opts.accountToken?.(req.account)
  let cwd = await io.makeTempDir({ prefix: 'yak-claude-' })
  let capture = req.onPrefix ? await spool() : undefined
  try {
    let options: CommandOptions = {
      args: [
        ...opts.args ?? [],
        ...argv(
          req.model,
          req.effort ?? standing(req.model),
          webbed(opts, req),
        ),
      ],
      cwd,
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'piped',
      // Its own process group: a signal to the host's group leaves the step in
      // flight to the host, which drains.
      detached: true,
      clearEnv: opts.subscriptionOnly,
      env: {
        ...opts.subscriptionOnly
          ? {
            HOME: opts.env?.('HOME') ?? '',
            PATH: opts.env?.('PATH') ?? '/usr/bin:/bin',
            ...opts.env?.('YAK_CLAUDE_SCOPE_OWNER') && {
              XDG_RUNTIME_DIR: opts.env('XDG_RUNTIME_DIR') ?? '',
              DBUS_SESSION_BUS_ADDRESS: opts.env('DBUS_SESSION_BUS_ADDRESS') ??
                '',
            },
            CLAUDE_CONFIG_DIR: req.account!,
            ...token ? { [ACCOUNTS.claude.token]: token } : {},
          }
          : signedIn(opts, req.account, token),
        ...captureEnvironment(capture),
        ...CACHE_ENV,
        ...STEP_ENV,
        ENABLE_TOOL_SEARCH: 'true',
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      },
    }
    return await call({
      service: 'claude-code',
      name: 'start model process',
      replay: { kind: 'never' },
    }, async () => {
      let program = opts.command ?? 'claude'
      let child = opts.spawn
        ? opts.spawn(program, options)
        : spawn(program, options, opts.env?.('YAK_CLAUDE_SCOPE_OWNER'))
      let proc: Proc = { child, cwd, ended: false, capture }
      let ended = () => {
        proc.ended = true
      }
      child.status.then(ended, ended)
      await child.started
      // A spare cannot hold its host open while waiting for a turn.
      child.unref()
      return proc
    }, { clock: opts.clock, observe: opts.observe })
  } catch (error) {
    await recordCapture(req, capture, undefined, [])
    await trashIfNotEmpty(cwd)
    throw original(error)
  }
}

let end = async (proc: Proc, record?: () => Promise<void>) => {
  // Its exit is waited for, so it holds the host open until then.
  proc.child.ref()
  proc.child.kill('SIGKILL')
  await proc.child.status.catch(() => {})
  if (record) await record()
  else if (proc.capture) {
    await recordCapture({} as Request, proc.capture, undefined, [])
  }
  await trashIfNotEmpty(proc.cwd)
}

// Whole lines only: one the process's end cut short is no frame.
let lines = (stream: ReadableStream<Uint8Array<ArrayBuffer>>) => {
  let buffer = ''
  return stream.pipeThrough(new TextDecoderStream()).pipeThrough(
    new TransformStream<string, string>({
      transform(chunk, controller) {
        buffer += chunk
        let lines = buffer.split('\n')
        buffer = lines.pop()!
        for (let line of lines) if (line.trim()) controller.enqueue(line)
      },
    }),
  )
}

/**
 * Claude Code answering model requests, one CLI process per step. Requires a
 * signed-in local CLI. Each step takes a process started before it, for its
 * model and effort, and starts the next step's while it waits on the model,
 * so a step doesn't wait for the CLI to start. A process answers one step and
 * is ended: nothing one step sends reaches another's reply.
 */
export let claude = (opts: Options = {}): Model & AsyncDisposable => {
  // The process the next step of each model, effort and account takes.
  let spares = new Map<string, Promise<Proc | undefined>>()
  let key = (req: Request) =>
    JSON.stringify([
      req.model,
      req.effort ?? null,
      req.account ?? null,
      webbed(opts, req),
      !!req.onPrefix,
    ])
  let spare = (req: Request) => {
    if (spares.has(key(req))) return
    spares.set(key(req), start(opts, req).catch(() => undefined))
  }
  // The limits a reply carries are of the account its step signed in with.
  let accounted = (limits: Limit[], req: Request): Limit[] => {
    let account = req.account ? accountEid(req.account) : opts.account
    return account ? limits.map((l) => ({ ...l, account })) : limits
  }
  let take = async (req: Request) => {
    let held = spares.get(key(req))
    spares.delete(key(req))
    let proc = await held
    if (proc && !proc.ended) return proc
    if (proc) await end(proc)
    return await start(opts, req)
  }
  return Object.assign(async (req: Request): Promise<Reply> => {
    if (opts.subscriptionOnly && !req.account) {
      throw new ModelError(
        'no_credential',
        'Choose a Claude subscription account',
      )
    }
    if (!req.account && opts.signIn) {
      let account = await opts.signIn('claude')
      if (account) req = { ...req, account }
    }
    if (req.questions) {
      throw new ModelError(
        'questions',
        'Claude Code answers no typed questions',
      )
    }
    if (req.input || req.modalities?.some((m) => m != 'text')) {
      throw new ModelError(
        'claude_input',
        'Claude Code provider writes text and harness tool calls only',
      )
    }
    req.signal?.throwIfAborted()
    let tools = offer(req.tools)
    let proc: Proc | undefined
    let observations: PrefixAttempt[] = []
    let fallback: (() => Promise<Prefix | undefined>) | undefined
    let account = req.account ? accountEid(req.account) : opts.account
    let kill = () => proc?.child.kill('SIGKILL')
    let dog = watchdog(stallMs(req), opts.clock, req.signal)
    let signal = dog.signal
    let stderr: Promise<string> | undefined
    try {
      await submitted(req)
      signal?.throwIfAborted()
      proc = await take(req)
      let child = proc.child
      child.ref()
      signal?.addEventListener('abort', kill, { once: true })
      signal?.throwIfAborted()
      // Drain stderr concurrently to avoid a full pipe blocking stdout.
      stderr = new Response(watchedBody(child.stderr, 0, undefined, signal))
        .text().then((s) => s.slice(-8192))
      stderr.catch(() => {})
      let writer = child.stdin.getWriter()
      // A process that ended takes no more input; the end of its stdout says so.
      let send = (line: string) =>
        writer.write(new TextEncoder().encode(line)).catch(() => {})
      let init = opening(req, webbed(opts, req)), data = input(req)
      if (req.onPrefix) {
        fallback = async () => {
          let { request } = JSON.parse(init)
          let { message } = JSON.parse(data)
          let listed = tools({ method: 'tools/list', id: 0 })?.result as {
            tools: unknown[]
          }
          return await fingerprint(
            JSON.stringify({
              model: req.model,
              system: request.systemPrompt,
              messages: [message],
              tools: listed.tools,
            }),
            'claude-input',
            'messages',
            account,
          ).catch(() => undefined)
        }
      }
      await send(init + data)
      spare(req)
      let reader = lines(watchedBody(child.stdout, 0, undefined, signal))
        .getReader()
      // The turn's frames; the control channel is answered here.
      let frames = async function* (): AsyncGenerator<Frame> {
        try {
          while (true) {
            dog.kick()
            let { value, done } = await reader.read()
            if (done) return
            let frame: Frame = JSON.parse(value!)
            if (frame.type == 'control_response') {
              if (frame.response?.subtype == 'error') {
                throw new ModelError('claude_protocol', frame.response.error)
              }
              continue
            }
            if (frame.type != 'control_request') {
              dog.rest()
              yield frame
              continue
            }
            let r = frame.request ?? {}
            let mcp = r.subtype == 'mcp_message' && r.server_name == 'harness'
              ? tools(r.message ?? {})
              : undefined
            // A call is never answered: the harness runs it.
            if (mcp == undefined && r.message?.method == 'tools/call') continue
            await send(
              JSON.stringify({
                type: 'control_response',
                response: mcp
                  ? {
                    subtype: 'success',
                    request_id: frame.request_id,
                    response: { mcp_response: mcp },
                  }
                  : {
                    subtype: 'error',
                    request_id: frame.request_id,
                    error: `Unsupported control request: ${r.subtype}`,
                  },
              }) + '\n',
            )
          }
        } finally {
          void reader.cancel().catch(() => {})
          reader.releaseLock()
        }
      }
      let { reply, session, terminal, limits } = await read(
        req,
        frames(),
        req.onPrefix ? observations : undefined,
      )
      kill()
      dog.kick()
      signal?.throwIfAborted()
      if (!reply || (!terminal && !reply.items.some((i) => i.kind == 'call'))) {
        // The CLI was ended from outside or crashed; the model refused
        // nothing, so the step may be asked again, from whatever text it had
        // told: the harness runs the calls, so none ran unseen.
        let { code, signal: by } = await child.status
        throw new ModelError(
          'claude_exit',
          await stderr ||
            `Claude ended without a completed turn (${by ?? `exit ${code}`})`,
          { continues: true },
        )
      }
      return Object.assign(reply, {
        claudeSession: session,
        ...limits.length ? { limits: accounted(limits, req) } : {},
      })
    } catch (error) {
      kill()
      if (dog.stalled()) {
        throw new ModelError(
          'stalled',
          `Claude Code stalled — ${signal?.reason}`,
          {},
        )
      }
      signal?.throwIfAborted()
      if (error instanceof ModelError && error.limits) {
        error.limits = accounted(error.limits, req)
      }
      let failed = await proc?.child.status.then(() => {}, (e) => e)
      if (io.isNotFound(error) || io.isNotFound(failed)) {
        throw new ModelError(
          'claude_missing',
          'Install and sign in to Claude Code on the harness host',
        )
      }
      throw error
    } finally {
      try {
        dog.kick()
        if (proc) {
          await end(
            proc,
            () =>
              recordCapture(
                req,
                proc?.capture,
                account,
                observations,
                fallback,
              ),
          )
        }
        await stderr?.catch(() => {})
      } finally {
        signal?.removeEventListener('abort', kill)
        dog.close()
      }
    }
  }, {
    list: () => Promise.resolve(listing()),
    info: (name: string) =>
      Promise.resolve(listing().find((m) => m.name == name)),
    mark,
    vocab: claudeDoc,
    reads: READS,
    toolSearch: true as const,
    /** Ends the processes waiting for steps. */
    [Symbol.asyncDispose]: async () => {
      let held = [...spares.values()]
      spares.clear()
      for (let proc of await Promise.all(held)) if (proc) await end(proc)
    },
  })
}
