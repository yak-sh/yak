/** Short, isolated code executions over a caller's scoped registry. The host
 * supplies an evaluator and reads a script's TypeScript as JavaScript; this
 * package owns discovery, limits and the bridge. */
import { argsOf, type Bundle, mint, type Tool, who } from '@yaks/graph'
import { toolName } from '@yaks/graph/call'
import { system } from '@yaks/fp'
import {
  answerOf,
  CallError,
  faulted,
  heard,
  type Opts,
  type Provider,
  refusalOf,
  type Registry,
  type Runner,
  structured,
  texts,
  toolEid,
  valueIn,
} from '@yaks/tools'
import { catalog, declarations } from './types.ts'
import { described } from './repl.ts'
import { commandMs, ENDED, source, STOPPED, timedOut, TOO } from './source.ts'
import {
  browserDeclarations,
  FILE_BYTES,
  fileDeclarations,
  type FileScope,
  type Mounted,
} from './files.ts'
export { catalog, declarations, type Entry } from './types.ts'
export { ENDED, TOO } from './source.ts'
export { FILE_BYTES } from './files.ts'

export let LIMITS = {
  wallMs: 30_000,
  cpuMs: 100,
  memoryMiB: 128,
  calls: 16,
  systemBytes: 33_554_432,
  scriptBytes: 65_536,
}
export let HOSTED_LIMITS = {
  ...LIMITS,
  wallMs: 120_000,
  cpuMs: 30_000,
  calls: 64,
}
/** On a person's own computer, where a script may wait on slow work. */
export let LOCAL_LIMITS = {
  ...LIMITS,
  wallMs: 600_000,
  cpuMs: 600_000,
  calls: 256,
}
export type Result = {
  content: { type: 'text'; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}
/** One nested call as the answer reports it: the script holds its result,
 * and only a failure's words come back, so the model reads what the script
 * returns rather than every row a read handed the sandbox. */
export type Receipt = {
  id: string
  path: [string, string]
  isError?: boolean
  error?: string
  pending?: boolean
  /** the tool or `Options.hears` marked the answer `heard` */
  heard?: true
}
export type Diagnostics = {
  step?: string
  checkpoint?: unknown
  logs?: string[]
  pages?: { url: string; waiting: string[]; requests: string[] }[]
}
export type Answer = {
  value: unknown
  calls: Receipt[]
  diagnostics?: Diagnostics
  error?: string
  /** the REPL the cell ran in */
  repl?: string
  /** the cell's top-level names whose values could not be kept */
  dropped?: string[]
}
/** A nested call as an execution's `timed` hears it: its id, its tool, and
 * when its tool's run began and how long it took, on the execution's clock. */
export type Called = { id: string; name: string; at: number; ms: number }
/** Hears where an execution's time went. */
export type Timed = {
  /** A stage of the execution, in milliseconds: `compile` (its script read
   * into modules), `reach` (finding the runner each nested call reaches),
   * `ready` (standing up each nested call's tool and recording its possible
   * effects before it runs), `calls` (the time at least one nested call
   * was running), `hear` (asking `Options.hears` of the nested answers, given
   * one), `script_prepare` (the host's work before the script runs, through the
   * bridge's `prepare`), `read` (a kept result the script reads back, from
   * the store), `settle` (waiting for nested calls the script left
   * running when it returned), and the rest of its run, the script's own
   * code: `command`, or `browser` for a script given `browser`, which drives
   * the pages it opens. `reach`, `ready`, `calls`, `hear`, `read` and `settle` are
   * each the span their parallel parts cover. */
  stage(name: string, ms: number): void
  /** Each nested call that reached its tool, once its run ends. */
  call(call: Called): void
}
/** The host admits reads of results kept by its model-facing harness. */
export type Kept = {
  keep(value: unknown, source: Bundle): Promise<unknown>
  read(id: string): Promise<unknown>
}
export type Evaluate = (
  modules: Record<string, string>,
  bridge: {
    call(set: string, name: string, args: string): Promise<Result>
    read(id: string): Promise<unknown>
    /** Resolves at the host's execution deadline, not a fresh limit in the Worker. */
    until?(): Promise<string>
    file?(app: string, args: string): Promise<Result>
    /** where paths under one /apps/<app> lead, for a script given `fs` */
    mount?(app: string, paths: string[]): Promise<Mounted[]>
    /** The host's own work before the script runs (its space for a bill, a
     * retry's reservation). It is timed as `script_prepare`, not as the script's
     * `command`. */
    prepare<T>(work: () => Promise<T>): Promise<T>
    /** A REPL cell was given a browser after restoring its declarations. */
    browses?(): void
  },
  signal: AbortSignal,
) => Promise<string>
/** How the host reads a module's TypeScript as JavaScript, by its path.
 * Throws a SyntaxError where the source does not parse. */
export type Strip = (path: string, source: string) => string | Promise<string>
let bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length
let message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 1024)
let finished = (
  value: unknown,
  calls: Receipt[],
  error?: string,
  more: Pick<Answer, 'repl' | 'dropped' | 'diagnostics'> = {},
): Answer => {
  if (bytes(value) > LIMITS.systemBytes) {
    throw new CallError('limit', TOO.system)
  }
  let out: Answer = {
    value,
    calls: structuredClone(calls),
    ...(error ? { error } : {}),
    ...more,
  }
  return out
}
/** What an execution is given beside its script, tools and evaluator. A
 * runner's `clock`, `report` and `refused` mean here what they mean to it:
 * what the bridge refuses itself (a tool outside the scope, a limit,
 * arguments that are not an object, a call after the execution ended) is
 * heard by `refused` with the nested call it refused, as a runner hears its
 * own refusals. */
export type Options = Pick<Opts, 'clock' | 'report' | 'refused'> & {
  /** The app mount's tool arguments, scoped by the host. */
  files?: FileScope
  /** where `/apps/<app>/<path>` leads, for a host that also takes
   * `/apps/<space>/<app>`: the app as `app_files` takes it, `<space>/<app>`
   * where the path named its space, and the rest of the path (default: the
   * first segment is the app) */
  mount?: (app: string, path: string) => Promise<Mounted>
  /** Puppeteer’s module, for a script (including restored declarations) that
   * names `browser`, which launches a browser on the evaluator’s `env.BROWSER`. */
  browser?: () => Promise<string>
  /** the REPL this execution is a cell of: its top-level values and its
   * `storage` last from cell to cell (./repl.ts) */
  repl?: string
  /** Execution limits advertised by this host. */
  limits?: typeof LIMITS
  /** the runner each nested call reaches, asked once for each file app and
   * again once `standing` moves (default: the execution's `run`) */
  current?: (fileApp?: string) => Promise<Pick<Runner, 'admit'>>
  /** where the caller's reach stands, given how many nested calls that may
   * write have ended: while it answers the same, the runners `current` found
   * still serve (default: that count, so any call that may write moves it) */
  standing?: (writes: number) => unknown
  /** Record a nested call's possible effects before dispatching it. */
  beforeCall?: (
    set: string,
    tool: Tool,
    args: Record<string, unknown>,
  ) => Promise<void> | undefined
  /** the results the host's harness kept, read by `results.read` */
  kept?: Kept
  /** whether the caller hears in a nested call's answer words it cannot
   * vouch for, by the rule its direct calls take, given the arguments the
   * call read with: its receipt says `heard`, and so does the execution's
   * answer, as a direct call's result would */
  hears?: (
    tool: Tool,
    answer: Bundle[],
    args: Record<string, unknown>,
  ) => Promise<boolean>
  /** ends the execution: no nested call starts after it aborts */
  signal?: AbortSignal
  /** hears where the execution's time went */
  timed?: Timed
}
let said = (r: Result) => r.content.map((c) => c.text).join('\n').slice(0, 1024)

/** All nested calls use admitted registry implementations, the outer caller's
 * stamps and the ordinary runner. Arguments cannot select an actor or session. */
export let execute = async (
  script: string,
  registry: Registry,
  run: Runner,
  asked: Bundle,
  evaluate: Evaluate,
  strip: Strip,
  opts: Options = {},
): Promise<Answer> => {
  let {
    clock = system,
    current = () => Promise.resolve(run),
    kept,
    limits = LIMITS,
    files,
  } = opts
  let repl = opts.repl ? { repl: opts.repl } : {}
  let now = () => clock.now()
  // The time spent finding nested calls' runners, the time any nested call
  // was running, and the time any was underway at all: parallel calls
  // overlap, so each is the span they cover.
  let spanning = () => {
    let total = 0, busy = 0, since = 0
    return {
      enter: () => void (busy++ || (since = now())),
      leave: () => void (--busy || (total += now() - since)),
      total: () => total + (busy ? now() - since : 0),
    }
  }
  let reaching = spanning(), running = spanning(), bridged = spanning()
  // Standing up a nested call's tool and recording its possible effects,
  // before it runs. It is inside `bridged`, so the script's own run leaves
  // it out, and it is a stage of its own rather than unnamed time.
  let readying = spanning()
  let hearing = spanning()
  // The host's work before the script runs, through the bridge's `prepare`.
  let preparing = spanning()
  // The wait after the script returns, for nested calls it left running.
  let settling = spanning()
  // A kept result the script reads back: the store's read is the platform's
  // time, not the script's command.
  let reading = spanning()
  let hears = async (tool: Tool, answer: Bundle[], args: unknown) => {
    if (!opts.hears) return false
    hearing.enter()
    try {
      return await opts.hears(tool, answer, args as Record<string, unknown>)
    } finally {
      hearing.leave()
    }
  }
  // The runner by file app, kept until a call that may write ends.
  let runners = new Map<string | undefined, Promise<Pick<Runner, 'admit'>>>()
  let writes = 0, stood: unknown = 0
  let standing = opts.standing ?? ((n: number) => n)
  let runnerFor = (app?: string) => {
    let stands = standing(writes)
    if (stands !== stood) runners.clear(), stood = stands
    let live = runners.get(app)
    if (live) return live
    live = current(app)
    runners.set(app, live)
    live.catch(() => runners.get(app) == live && runners.delete(app))
    return live
  }
  let timedRun = async <T>(
    id: string,
    name: string,
    work: () => Promise<T>,
  ) => {
    let at = now()
    running.enter()
    try {
      return await work()
    } finally {
      running.leave()
      opts.timed?.call({ id, name, at, ms: now() - at })
    }
  }
  if (
    script.length > LIMITS.scriptBytes || bytes(script) > LIMITS.scriptBytes
  ) {
    throw new CallError('limit', TOO.script)
  }
  let entries = catalog(registry).filter((e) => e.name != 'code_mode')
  let allowed = new Map(entries.map((e) => [JSON.stringify(e.path), e]))
  let calls: Receipt[] = []
  let pending = new Set<Promise<unknown>>()
  let controller = new AbortController()
  let active = true
  let actor = who(asked)
  // A nested call as the runner records it. Its id is minted before the
  // bridge's first check, so whether the bridge refuses it or the runner
  // does, it is heard under the one id the call keeps throughout.
  let nested = (id: string, name?: string, args?: unknown): Bundle => ({
    entity: { eid: id },
    call: {
      ...(name ? { to: toolEid(name) } : {}),
      ...(args === undefined ? {} : { args }),
      source: asked.entity.eid,
    },
    ...(actor ? { $actor: actor } : {}),
  })
  let hear = async (e: unknown, call: Bundle, tool?: string) => {
    let refusal = refusalOf(e)
    if (refusal) await heard(opts, refusal, call, tool)
  }
  let read = async (id: string): Promise<unknown> => {
    try {
      if (!active) throw new CallError('expired', ENDED)
      if (typeof id != 'string' || !id || id.length > 256) {
        throw new CallError('args', 'results.read takes a result id')
      }
      if (!kept) throw new CallError('result', 'kept results are unavailable')
      let value: unknown
      reading.enter()
      try {
        value = await kept.read(id)
      } finally {
        reading.leave()
      }
      if (bytes(value) > LIMITS.systemBytes) {
        throw new CallError('limit', TOO.system)
      }
      if (!active) throw new CallError('expired', ENDED)
      return value
    } catch (e) {
      await hear(e, nested(mint()), 'results.read')
      throw e
    }
  }
  let call = async (
    set: string,
    name: string,
    args: string,
    app?: string,
  ): Promise<Result> => {
    let id = mint()
    let named = typeof name == 'string' ? name : undefined
    let input: unknown
    let receipt: Receipt | undefined
    let work: Promise<Result> | undefined
    try {
      if (!active) throw new CallError('expired', ENDED)
      if (
        typeof set != 'string' || typeof name != 'string' ||
        typeof args != 'string'
      ) throw new CallError('args', 'bridge takes JSON text')
      let most = app === undefined
        ? LIMITS.scriptBytes
        : Math.ceil(FILE_BYTES / 3) * 4 + LIMITS.scriptBytes
      if (args.length > most || new TextEncoder().encode(args).length > most) {
        throw new CallError(
          'limit',
          app === undefined
            ? TOO.args(new TextEncoder().encode(args).length, !!files)
            : 'app files are limited to 1 MiB per fs write',
        )
      }
      try {
        input = JSON.parse(args)
      } catch {
        throw new CallError('args', 'tool arguments must be JSON')
      }
      // A refusal names the tool the script asked for, as `tools[set][name]`
      // spells it, so its words say which call was refused.
      let path = `${set}.${name}`
      if (!allowed.has(JSON.stringify([set, name]))) {
        throw new CallError(
          'tool',
          `tool ${path} is outside this execution scope`,
        )
      }
      if (calls.length >= limits.calls) {
        throw new CallError('limit', TOO.calls(limits.calls))
      }
      if (!input || typeof input != 'object' || Array.isArray(input)) {
        throw new CallError('args', 'tool arguments must be an object')
      }
      if (app !== undefined) {
        let { op, path, paths, base64, encoding } = input as Record<
          string,
          unknown
        >
        input = {
          op,
          ...path === undefined ? {} : { path },
          ...paths === undefined ? {} : { paths },
          ...base64 === undefined ? {} : { base64 },
          ...encoding === undefined ? {} : { encoding },
          app,
          // An app named with its space says its own.
          ...files?.space && !app.includes('/') ? { space: files.space } : {},
          ...files?.app == app && files?.draft ? { draft: files.draft } : {},
        }
      }
      let made: Receipt = { id, path: [set, name], pending: true }
      receipt = made
      calls.push(made)
      bridged.enter()
      work = (async (): Promise<Result> => {
        reaching.enter()
        let live = await runnerFor(app).finally(reaching.leave)
        if (!active) throw new CallError('expired', ENDED)
        let admitted = live.admit(nested(id, name, input))
        if (!admitted || admitted.tool.name != name) {
          throw new CallError('tool', `tool ${path} is no longer available`)
        }
        readying.enter()
        try {
          await admitted.ensure()
          await opts.beforeCall?.(
            set,
            admitted.tool,
            input as Record<string, unknown>,
          )
        } finally {
          readying.leave()
        }
        if (!active) throw new CallError('expired', ENDED)
        let landed = await timedRun(id, name, () => admitted.call())
          .finally(() => admitted.tool.readOnly || writes++)
        let answer = answerOf(landed, id)
        let failed = faulted(landed, id)
        let result: Result = {
          content: texts(answer, Infinity).map((text) => ({
            type: 'text',
            text,
          })),
          ...(!failed || !admitted.tool.outputSchema
            ? {
              structuredContent: app !== undefined
                ? valueIn(answer)
                : structured(admitted.tool, answer),
            }
            : {}),
          ...(failed ? { isError: true } : {}),
        }
        if (bytes(result) > LIMITS.systemBytes) {
          throw new CallError('limit', TOO.system)
        }
        if (
          answer.some((b) => b.heard) ||
          !failed && await hears(admitted.tool, answer, input)
        ) {
          made.heard = true
        }
        if (failed) Object.assign(made, { isError: true, error: said(result) })
        return result
      })()
      pending.add(work)
      return await work
    } catch (e) {
      if (receipt) receipt.error = message(e)
      await hear(e, nested(id, named, input), named)
      throw e
    } finally {
      if (receipt) delete receipt.pending
      if (work) pending.delete(work), bridged.leave()
    }
  }
  let mount = async (app: string, paths: string[]): Promise<Mounted[]> => {
    if (!active) throw new CallError('expired', ENDED)
    let { mount } = opts
    if (!mount) return paths.map((path) => ({ app, path }))
    bridged.enter()
    reaching.enter()
    try {
      return await Promise.all(paths.map((path) => mount(app, path)))
    } finally {
      reaching.leave()
      bridged.leave()
    }
  }
  let deadline = Promise.withResolvers<string>()
  let cut = Promise.withResolvers<never>()
  let over: string | undefined
  let rescue = () => {}
  let end = (error: CallError) => {
    active = false
    controller.abort()
    cut.reject(error)
  }
  let stop = () => end(new CallError('stopped', STOPPED))
  let timer = clock.after(limits.wallMs, () => {
    active = false
    over = timedOut(limits.wallMs)
    deadline.resolve(over)
    let fail = () => end(new CallError('timeout', over!))
    // The deadline ends the work. Only delivery of its answer gets time
    // after it, so a stuck or disconnected evaluator cannot hold the caller.
    if (!done) {
      if (listening) rescue = clock.after(2000, fail)
      else fail()
    }
  })
  let done = false, listening = false
  opts.signal?.addEventListener('abort', stop, { once: true })
  if (opts.signal?.aborted) stop()
  let compiling = now()
  let browses = false, evaluated = 0, beside = 0
  let evaluating: number | undefined
  try {
    let text = await Promise.race([
      (async () =>
        source(script, entries, LIMITS.systemBytes, strip, {
          wallMs: limits.wallMs,
          files: !!files,
          browser: opts.browser && /\bbrowser\b/.test(script)
            ? await opts.browser()
            : undefined,
          browserInCell: !!(opts.repl && opts.browser),
          cell: !!opts.repl,
        }))()
        .then((modules) => opts.repl ? described(modules) : modules)
        .then((modules) => {
          opts.timed?.stage('compile', now() - compiling)
          controller.signal.throwIfAborted()
          if (over) throw new CallError('timeout', over)
          browses = 'puppeteer.js' in modules
          evaluating = now()
          return evaluate(modules, {
            call: (set, name, args) => call(set, name, args),
            read,
            until: () => {
              listening = true
              return deadline.promise
            },
            browses: () => {
              browses = true
            },
            prepare: async (work) => {
              preparing.enter()
              try {
                return await work()
              } finally {
                preparing.leave()
              }
            },
            ...files
              ? {
                file: (app, args) => call('yaks', 'app_files', args, app),
                mount,
              }
              : {},
          }, controller.signal).finally(() => {
            done = true
            evaluated = now()
            beside = bridged.total()
          })
        }),
      cut.promise,
    ])
    active = false
    settling.enter()
    try {
      if (!over) {
        await Promise.race([
          Promise.allSettled([...pending]),
          deadline.promise,
          cut.promise,
        ])
      }
    } finally {
      settling.leave()
    }
    if (
      typeof text != 'string' || text.length > LIMITS.systemBytes ||
      new TextEncoder().encode(text).length > LIMITS.systemBytes
    ) throw new CallError('limit', TOO.system)
    let answer = JSON.parse(text)
    let error = typeof answer.unkept == 'string'
      ? `the cell's values could not be kept: ${answer.unkept}`
      : over ?? answer.error
    return await finished(
      answer.value ?? null,
      calls,
      typeof error == 'string' ? error.slice(0, 1024) : undefined,
      {
        ...repl,
        ...answer.diagnostics ? { diagnostics: answer.diagnostics } : {},
        ...Array.isArray(answer.dropped) && answer.dropped.length
          ? { dropped: answer.dropped.map(String) }
          : {},
      },
    )
  } catch (e) {
    return await finished(null, calls, over ?? message(e), repl)
  } finally {
    active = false
    controller.abort()
    timer()
    rescue()
    deadline.resolve(STOPPED)
    opts.signal?.removeEventListener('abort', stop)
    opts.timed?.stage('reach', reaching.total())
    opts.timed?.stage('ready', readying.total())
    opts.timed?.stage('calls', running.total())
    if (opts.hears) opts.timed?.stage('hear', hearing.total())
    opts.timed?.stage('script_prepare', preparing.total())
    opts.timed?.stage('settle', settling.total())
    opts.timed?.stage('read', reading.total())
    if (evaluating != null) {
      // The script's own code: its run, beside the nested calls it waited on
      // and the host's work before it.
      let ran = (evaluated || now()) - evaluating -
        (evaluated ? beside : bridged.total()) - preparing.total() -
        reading.total()
      opts.timed?.stage(browses ? 'browser' : 'command', Math.max(0, ran))
    }
  }
}

let pathsOf = (providers: readonly Provider[]): string => {
  let names = providers.filter(({ tools }) =>
    tools.some((t) => toolName(t) != 'code_mode')
  ).map(({ name }) => name)
  return names.length
    ? names.map((n) => `tools.${n}.<name>(args)`).join(' or ') +
      ' (the set each tool is in, never another name)'
    : 'tools[set][name](args)'
}

/** How a script names a tool, by the sets it will see. */
export let sets = (registry: Registry): string => pathsOf(registry.providers())

let fields = {
  name: 'code_mode',
  asks: [
    'Compare the two lists in place and return only unmatched names; don’t pull both complete lists into the conversation.',
  ],
  title: 'Run code',
  step: {
    doing: 'Working through several steps…',
    done: 'Worked through several steps',
    // A closed run of steps is never named by this one while another says
    // what was done (@yaks/platform operator-draw).
    icon: 'steps',
  },
  inputSchema: {
    type: 'object',
    properties: {
      script: {
        type: 'string',
        description:
          'async function body; omit to read TypeScript declarations',
      },
      search: {
        type: 'string',
        description: 'words to find tools by',
      },
      offset: {
        type: 'integer',
        minimum: 0,
        description: 'tools to skip',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 20,
        description: 'most tools to answer',
      },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      value: {},
      calls: { type: 'array', items: { type: 'object' } },
      error: { type: 'string' },
      diagnostics: { type: 'object' },
      declarations: { type: 'string' },
      tools: { type: 'array', items: { type: 'object' } },
      limits: { type: 'object' },
      next: { type: ['integer', 'null'] },
      result_handle: { type: 'string' },
    },
  },
  applied: true,
  destructive: true,
  openWorld: true,
}

type Definition = Omit<Tool, 'run' | 'inputSchema'> & {
  inputSchema: NonNullable<Tool['inputSchema']> & {
    properties: Record<string, unknown>
  }
}

/** The code tool's public declaration from its providers, without building
 * their registry or publishing any of the nested tools' schemas. */
export let definition = (
  providers: readonly Provider[],
  opts: Pick<Options, 'files' | 'limits' | 'browser'> = {},
): Definition => ({
  ...fields,
  description:
    (opts.files
      ? 'Run JavaScript or TypeScript here. Use fs for temporary files under /tmp and app draft files under /apps/<app> or /apps/<space>/<app>. Use fetch for HTTP requests. ' +
        (opts.browser
          ? "Use await browser.launch() for a puppeteer Browser on Cloudflare's headless Chrome; it closes when the run ends, and a DevTools command it leaves unanswered for " +
            `${
              commandMs((opts.limits ?? LIMITS).wallMs) / 1000
            }s throws, naming the command; uncaught, the error also names each page's open requests. A walkthrough timeout includes page addresses and pending commands and requests. Use browser.checkpoint(step, value) and browser.log(...values) to include your own progress. For WebGL, use browser.launch({lab: true}), which draws it on the CPU. `
          : '')
      : 'Use this for bulk reads, imports, reconciles and writes: keep source data and whole tool results inside a short JS/TS function body with return and await. ') +
    pathsOf(providers) +
    ' calls the same scoped tools, returning MCP content and structuredContent. Check isError before using a result. The answer is your return value plus a receipt per call; each receipt id names its call, not a kept result. Large return values and tool results are kept in the graph; the answer gives their id, size, shape and preview, and await results.read(id) loads one. ' +
    `${(opts.limits ?? LIMITS).wallMs / 1000}s wall, ${
      (opts.limits ?? LIMITS).cpuMs
    }ms CPU, 128MiB isolate, ${(opts.limits ?? LIMITS).calls} tool calls a run${
      opts.files
        ? ' (fs.readFile calls under /apps started together, as in Promise.all, share one; every other fs call there is one; app_files takes many files in one)'
        : ''
    }, 64KiB script and tool arguments. ` +
    'Started writes may complete after a script fails or times out; pending receipts mean the outcome is still unknown.',
})

/** One connector tool: omit script to discover generated declarations; supply
 * a JS/TS function body to execute it with the same tool objects. */
export let tool = (
  registry: Registry,
  run: Runner,
  evaluate: Evaluate,
  strip: Strip,
  opts: Options = {},
): Tool => ({
  ...definition(registry.providers(), opts),
  run: async (asked, _graph, signal) => {
    let { script, search, offset = 0, limit = 20 } = argsOf(asked)
    let listed = () => {
      // A search lists what it finds the most fitting first. A script's run
      // builds its own catalog (`execute`), so only a listing builds this one.
      let all = catalog(registry).filter((e) => e.name != 'code_mode')
      return search
        ? registry.search(String(search)).flatMap((t) =>
          all.filter((e) => e.name == t.name)
        )
        : all
    }
    let start = Number(offset), end = start + Number(limit)
    let matches = script === undefined ? listed() : []
    let value = script === undefined
      ? {
        declarations: declarations(matches.slice(start, end)) +
          '\ndeclare const results: { read(id: string): Promise<any> }' +
          (opts.files ? fileDeclarations : '') +
          (opts.browser ? browserDeclarations : ''),
        tools: matches.slice(start, end).map((
          { path, description, inputSchema, outputSchema },
        ) => ({ path, description, inputSchema, outputSchema })),
        next: end < matches.length ? end : null,
        limits: opts.limits ?? LIMITS,
      }
      : await execute(
        String(script),
        registry,
        run,
        asked,
        evaluate,
        strip,
        signal ? { ...opts, signal } : opts,
      )
    if (bytes(value) > LIMITS.systemBytes) {
      throw new CallError('limit', TOO.system)
    }
    let heard = 'calls' in value && value.calls.some((c) => c.heard)
    return [{
      entity: { eid: mint() },
      output: { source: asked.entity.eid, value },
      ...heard ? { heard: {} } : {},
    }]
  },
})
