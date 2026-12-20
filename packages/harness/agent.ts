import { after } from '@yaks/fp'
import { type Built, line, sub } from '@yaks/query'
import { edgeEid } from '@yaks/edge'
import { CallError } from '@yaks/tools/errors'
import { inputText, senders } from './input_text.ts'
import { dispatchStatus } from '@yaks/session/admission'
import { LOADER } from '@yaks/session/deferred'
// The harness is its agent: the rows every transcript is read from, the runner
// it lends them (@yaks/session run.ts), and the operations a caller needs —
// start a session, send it a message, list sessions, read one back. It runs
// wherever a graph does: on a box over a SQLite file (./local.ts), or on
// Cloudflare over D1 or a Durable Object's storage. So nothing here names a
// machine. What runs on one — the shell, a checkout per child, the instruction
// files on disk, where a defect is written — is lent by the host as an option,
// and a host that lends none of it still runs a transcript to the end.
//
// Everything in and out of here is a bundle or a query. Nothing writes SQL,
// nothing reads a table, and no state lives in this process that the graph does
// not already hold: which sessions are running is `.session.status=running`,
// what was written is `.entry.session=<s>`. The one thing kept in memory is
// which transcripts this process is running, and that is the runner's.
//
// Seeding is idempotent because the ids are derived from the names — the
// vocabulary declares `name` the identity of a provider, a model and a tool,
// and a provider's offering of a model is a `serves` edge, whose id is derived
// from its two ends — so a second startup patches the rows the first one wrote
// instead of creating a second set. That is what makes `using{model}` on an
// entry mean the same thing across restarts.

import {
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  unheld,
} from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Effects } from '@yaks/effects'
import type { Vocab } from '@yaks/vocab'
import {
  labelOf,
  MODEL,
  type Model,
  ModelError,
  PROVIDER,
  type Request,
  TOOL,
} from '@yaks/model'
import { resultTool } from './results.ts'
import { valueTools } from '@yaks/blob'
import { toolEid } from '@yaks/tools/result'
import {
  actorOf,
  admit,
  answer,
  answering,
  answers,
  type ChildLimits,
  children,
  CONTENT,
  currentStatus,
  type Deps,
  ENTRY,
  handoffOf,
  humanCaller,
  live,
  passing,
  providerResolver,
  type Runner,
  running,
  sessionViews,
  type Step,
  taskEntry,
  type Tool,
  transcript,
  type TranscriptPage,
  transcriptUsage,
  type TranscriptWindow,
  transcriptWindow,
  usingOf,
} from '@yaks/session'
import { outputView, promptEntry, type Snapshot } from '@yaks/context'
import { lineage } from '@yaks/project'
import { render } from '@yaks/text'
import { defaultUsing, movedOn } from './default.ts'
import {
  type ModelSelection,
  modelSelection,
  modelUsing,
  selectedUsing,
} from './model_selection.ts'
import { type EntrySource, entrySource, type SourceRequest } from './detail.ts'
import { inheritedInstructions } from './legacy_instructions.ts'
import { dropsFor, offeredTo, type Wear, wornBy, wornLayers } from './worn.ts'
import { PART } from '@yaks/persona'
import { type RuntimeAction, runtimeAction, runtimeRows } from './runtime.ts'
import { recoverSettled } from './unfinished.ts'
import type { Harness } from './store.ts'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** The provider, model and tool rows a transcript is served from, as one
 * idempotent batch with identities derived from each name, and the provider's
 * offering of the model is a `serves` edge. */
export let seed = (
  o: { provider?: string; model?: string; tools?: Tool[] } = {},
): Bundle[] => {
  let provider = o.provider ? identityEid(PROVIDER, [o.provider]) : ''
  let model = o.model ? identityEid(MODEL, [o.model]) : ''
  return [
    ...provider
      ? [{ entity: { eid: provider }, [PROVIDER]: { name: o.provider } }]
      : [],
    ...model ? [{ entity: { eid: model }, [MODEL]: { name: o.model } }] : [],
    ...provider && model
      ? [{
        entity: { eid: edgeEid(provider, 'serves', model) },
        edge: { from: provider, to: model },
        serves: { name: o.model },
      }]
      : [],
    // A turn holding deferred tools is offered the loader beside them
    // (@yaks/session `loading`), and its calls are named by this row too.
    ...[
      ...o.tools ?? [],
      ...o.tools?.some((t) => t.deferred) ? [LOADER] : [],
    ].map((
      t: Pick<Tool, 'name' | 'title' | 'step' | 'description' | 'readOnly'>,
    ) => ({
      entity: { eid: toolEid(t.name) },
      [TOOL]: {
        name: t.name,
        ...t.title ? { title: t.title } : {},
        ...t.step ? { step: t.step } : {},
        ...t.readOnly ? { readOnly: true } : {},
        description: t.description,
      },
    })),
  ]
}

// Reopening a harness must not rewrite its unchanged provider/tool catalogue.
// Compare only the properties the seed owns; discovery may enrich these rows.
let seedMissing = (g: Graph, rows: Bundle[]) =>
  after(
    g.get(rows.map((b) => b.entity.eid), [
      PROVIDER,
      MODEL,
      TOOL,
      'edge',
      'serves',
    ]),
    (held) => {
      let changed = unheld(held, rows)
      return changed.length ? g.apply(changed, { trusted: true }) : []
    },
  )

/** What an agent runs over: a graph, the effects its commits raise, the
 * vocabulary it reads them with, the process working it, which a run's lease
 * names as its holder, and, where the host can tell, whether another holder is
 * over, so a run it held is taken over now rather than at its expiry. */
export type Host = {
  g: Graph
  fx: Effects
  vocab: Vocab
  me: Eid
  gone?: (holder: Eid) => boolean | Promise<boolean>
  report?: Harness['report']
}

/** Where a defect happened: what was running, and in which transcript. */
export type Where = { phase: string; session?: Eid }

/** What a new session opens with: where it lives, the instruction files
 * found there, each snapshotted into the transcript ahead of the first
 * message, the persona it wears and the topic it is opened on (@yaks/topic's
 * `session.topic`). */
export type Opening = {
  home?: Comp
  files?: Snapshot[]
  persona?: Eid
  topic?: Eid
}

/** How an agent is started: the graph it runs over, what serves it, what it
 * may do, and what its host lends it. */
export type Opts<H extends Host = Host> = ChildLimits & {
  h: H
  /** one model for every provider (a test's, an embedder's) */
  model?: Model
  /** implementations keyed by `provider.name` */
  providers?: Record<string, Model>
  /** the account each step on a local CLI signs in with (@yaks/session
   * `Deps.account`); lent by a host whose machine keeps CLI accounts */
  account?: Deps['account']
  /** the model to ask for by name (otherwise `defaultUsing`'s) */
  name?: string
  /** where the agent is lent no `name`, the `using{provider, model}` (eids)
   * it asks, read again before every ask: by default the graph's own
   * (./default.ts) */
  defaultUsing?: () => Promise<Comp>
  /** When compaction must use the model selected for the session. */
  compactWithCurrent?: Deps['compactWithCurrent']
  /** `false`: no transcript is summarized into a checkpoint, so a session
   * keeps its own context (its `drop` and `summarize`) or meets its window */
  compact?: boolean
  /** the provider to ask, by name, and the one `model` serves */
  provider?: string
  /** what the agent may call */
  tools?: Tool[]
  /** tools served from elsewhere, offered afresh to every ask of the
   * transcript named */
  remote?: (session: Eid) => Promise<Tool[]>
  /** tools offered only to a transcript whose `sending.tools` names them
   * (@yaks/session `Deps.named`) */
  named?: () => Tool[]
  streaming?: boolean
  checkpointMs?: number
  /** each piece of a streamed reply, once it is stored (@yaks/session
   * `Deps.typed`) */
  typed?: Runner['typed']
  /** The system prompt every ask carries, or what reads each transcript's:
   * read again for every ask, so what it reads (a name, the apps in reach)
   * is current in a transcript that runs for weeks. */
  instructions?: string | ((session: Eid) => Promise<string>)
  /** Changing this scope refreshes instructions even with a warm prefix cache. */
  instructionScope?: Deps['instructionScope']
  /** A host with persistent sessions may offer their most recent context
   * while reading its successor, within the same current authority. */
  reuseContext?: ContextReuse
  /** How the host projects history into a request (@yaks/session). */
  projection?: Deps['projection']
  /** Which of a transcript's lines a turn reads, for whom it acts. */
  readable?: Deps['readable']
  /** The persona base shared by this application's transcripts. */
  cachePrefix?: Omit<NonNullable<Request['cachePrefix']>, 'length'> & {
    persona: Eid
  }
  /** What every system prompt this agent composes opens with, ahead of the
   * persona and `instructions`: the same for every transcript and every ask,
   * so it stays in a provider's cached prefix (the box's kinds index, @yaks/vocab
   * `kindsIndex`). */
  opens?: string
  /** Wear each transcript's persona on every ask (`session.persona`, or that
   * of the session that started it): its text (@yaks/persona `voice`) leads
   * the system prompt and `instructions` follows it, both read again for
   * every ask, so an edit to the persona reaches a transcript on its next
   * turn. `bases` is where a persona's base (`persona.base`) is kept when this
   * graph does not keep it, and `topic` says the tree of the topic the
   * transcript is opened on (`session.topic`) after the persona. A transcript
   * that wears nothing keeps the instructions it was given. `tools` offers
   * each ask exactly the registered tools that persona contains, as it
   * contains them then, where no line of the transcript selected its own
   * (`sending.tools`); a persona containing none leaves the runner's set. */
  wear?: Wear
  /** Maximum tool-result UTF-8 bytes before model-facing handle projection. */
  outputLimit?: number
  /** A multi-user host supplies its scoped result storage at the same model boundary. */
  resultText?: Deps['resultText']
  promptText?: Deps['promptText']
  /** the share of its model's context window a transcript fills before it is
   * compacted, for every model (@yaks/session `Deps.compactAt`) */
  compactAt?: number
  compactShare?: Deps['compactShare']
  compactIdle?: Deps['compactIdle']
  elideCold?: Deps['elideCold']
  background?: Deps['background']
  /** each step of every transcript, as it lands */
  each?: (step: Step, session?: string) => void | Promise<void>
  opening?: (persona?: Eid, session?: Eid) => Promise<Opening>
  /** context an ask carries without storing its bytes in entries */
  context?: Deps['contextItems']
  /** Dynamic context independent of source-bound image items. */
  inputSource?: (entry: Bundle) => string | undefined
  /** Render host context around the words when the model reads the input. */
  inputBody?: (entry: Bundle, body: string) => string
  requestItems?: Deps['requestItems']
  turnItems?: Deps['turnItems']
  /** turn notes written after the input (@yaks/session `Deps.arriving`) */
  arriving?: Deps['arriving']
  /** the turn's meter line from its figures (@yaks/session `Deps.meter`) */
  meter?: Deps['meter']
  /** defects, apart from refusals (default `console.error`) */
  report?: (error: unknown, where: Where) => void
  /** each refusal a tool call met, apart from defects (@yaks/session
   * `Deps.refused`) */
  refused?: Deps['refused']
  /** what the host reconciles when the agent resumes */
  resuming?: () => Promise<void>
  /** what the host lets go of once every admitted operation has drained */
  release?: () => Promise<void> | void
  /** how long a transcript's lease stands between renewals, so how long a
   * process that died running it holds it up (ms; default @yaks/effects') */
  hold?: number
  /** how long a background call runs before the model may take a turn while
   * it runs (ms; default @yaks/session `PATIENCE`) */
  patience?: number
}

type ContextReuse = {
  scope: NonNullable<Deps['instructionScope']>
  retain: (work: Promise<void>) => void
  seen?: (part: 'tools' | 'instructions', reused: boolean) => void
  /** Where a session's last tools and instructions are kept beyond the
   * isolate, as JSON: a cold isolate offers them at once when its scope is
   * the same, and refreshes them behind. A kept tool is its declaration
   * alone; a call to it runs the fresh list's tool of that name and binding
   * (`currentTools`). */
  kept?: {
    get: (session: Eid, part: 'tools' | 'instructions') => string | undefined
    set: (session: Eid, part: 'tools' | 'instructions', value: string) => void
  }
}

let refreshed = <T>(
  read: (session: Eid) => Promise<T>,
  cache: ContextReuse,
  part: 'tools' | 'instructions',
  report: (error: unknown, where: Where) => void,
) => {
  let held = new Map<Eid, {
    scope: string
    value?: { current: T; revision: number }
    kept?: string
  }>()
  let warming = new Set<Eid>()
  let revision = 0
  // What the host kept for the session, where it was kept for this scope.
  let stored = (session: Eid, scope: string) => {
    try {
      let said = cache.kept?.get(session, part)
      if (!said) return
      let was = JSON.parse(said) as { scope: string; current: T }
      if (was.scope !== scope) return
      return { value: { current: was.current, revision: 0 }, kept: said }
    } catch (error) {
      report(error, { phase: `kept-${part}`, session })
    }
  }
  let keep = (
    session: Eid,
    next: { scope: string; kept?: string },
    current: T,
  ) => {
    if (!cache.kept) return
    try {
      let said = JSON.stringify({ scope: next.scope, current })
      if (said === next.kept) return
      cache.kept.set(session, part, said)
      next.kept = said
    } catch (error) {
      report(error, { phase: `keep-${part}`, session })
    }
  }
  let open = async (session: Eid) => {
    let started = ++revision
    let fresh = read(session)
    fresh.catch(() => {})
    let scope = await cache.scope(session)
    let last = held.get(session)
    let next: {
      scope: string
      value?: { current: T; revision: number }
      kept?: string
    } = last?.scope === scope
      ? last
      : { scope, value: undefined, ...stored(session, scope) }
    let prior = next.value
    held.delete(session)
    held.set(session, next)
    if (held.size > 64) held.delete(held.keys().next().value!)
    cache.seen?.(part, !!prior)
    let saved = fresh.then(
      (current) => {
        if (started > (next.value?.revision ?? 0)) {
          next.value = { current, revision: started }
          keep(session, next, current)
        }
      },
      (error) => {
        if (prior) report(error, { phase: `refresh-${part}`, session })
      },
    )
    cache.retain(saved)
    return { prior, fresh }
  }
  return Object.assign(open, {
    warm: async (session: Eid) => {
      if (held.get(session)?.value || warming.has(session)) return
      warming.add(session)
      try {
        await (await open(session)).fresh
      } finally {
        warming.delete(session)
      }
    },
  })
}

// A cached declaration can be sent to the model immediately. Its call uses
// the current handler, and can never be redirected to a different binding
// or silently promoted from a read to a write.
let currentTools = (tools: Tool[], reading: Promise<Tool[]>): Tool[] => {
  let current = async (tool: Tool) => {
    let found = (await reading).find((t) => t.name == tool.name)
    if (
      !found || found.withheld || found.binding !== tool.binding ||
      !!found.readOnly !== !!tool.readOnly
    ) {
      throw new CallError(
        'access',
        `${tool.name} changed since it was offered. Discover it again.`,
      )
    }
    return found
  }
  // A kept declaration carries no handlers of its own, so each is the
  // current tool's.
  return tools.map((tool) => ({
    ...tool,
    run: async (args, ctx) => (await current(tool)).run(args, ctx),
    // A tool changed since it was offered recovers nothing and defers
    // nothing: its call is answered that it changed (`run`).
    recover: async (args, ctx) =>
      (await current(tool).catch(() => undefined))?.recover?.(args, ctx),
    defers: async (call) =>
      (await (await current(tool).catch(() => undefined))?.defers?.(call)) ??
        false,
  }))
}

/** A running agent. */
export type Agent<H extends Host = Host> = {
  h: H
  tools: Tool[]
  /** the model entity every new session is started under */
  model: Eid
  /** what to call a model or tool entity, for the views: every model by its
   * label once `naming` settles */
  names: Record<string, string>
  naming: Promise<void>
  /** start a transcript with one instruction; the runner takes it from there.
   * `by` is who wrote the instruction, where the caller knows. */
  start: (
    prompt: string,
    o?: { effort?: string; model?: Eid; persona?: Eid; by?: Eid },
  ) => Promise<Eid>
  /** personas this graph offers for a new session */
  personas: () => Promise<Bundle[]>
  /** the configured models, and what this session asks for next */
  models: (session?: Eid) => Promise<ModelSelection>
  /** record a passive model choice; the next request honours it */
  selectModel: (session: Eid, model: Eid) => Promise<void>
  /** say something more to a transcript that is already going, as `by` where
   * the caller knows who wrote it */
  send: (session: Eid, text: string, by?: Eid) => Promise<Eid>
  /** mint and delegate unfiled work under an existing session */
  taskEntry: (session: Eid, text: string) => Promise<{ task: Eid; child: Eid }>
  archive: (session: Eid, archived: boolean) => Promise<void>
  /** selected session or a bounded, cursor-paged list */
  sessions: (selected?: Eid, page?: ListPage) => Promise<Bundle[]>
  /** A bounded page of open/wip tasks, requested explicitly. */
  tasks: (page?: ListPage) => Promise<Bundle[]>
  /** direct delegated sessions, including forks */
  children: (session: Eid) => Promise<Bundle[]>
  /** one transcript's entries, in order */
  transcript: (session: Eid) => Promise<Bundle[]>
  transcriptWindow: (
    session: Eid,
    request?: TranscriptWindow,
  ) => Promise<TranscriptPage>
  entrySource: (
    session: Eid,
    eid: Eid,
    request?: SourceRequest,
  ) => Promise<EntrySource>
  usage: (session: Eid) => Promise<Bundle[]>
  /** run every transcript left owed a turn that nothing wrote a run for, and
   * answer which they were */
  resume: () => Promise<Eid[]>
  /** wait for a transcript to run out of things to do */
  idle: (session: Eid) => Promise<void>
  /** one bundle as a line of text, through @yaks/render's session views */
  line: (b: Bundle, view?: string, ctx?: Record<string, unknown>) => string
  /** Explicit instruction admission; appends a snapshot, never a user turn. */
  instruct: (session: Eid, text: string, source?: string) => Promise<Eid>
  runtime: (session: Eid) => Promise<Bundle[]>
  control: (session: Eid, action: RuntimeAction) => Promise<string>
  /** an operation the host adds, admitted like these: refused once the agent
   * is closing, and drained before the host lets go of anything */
  admitted: <A extends unknown[], T>(
    work: (...args: A) => Promise<T>,
  ) => (...args: A) => Promise<T>
  /** stop admitting, drain, and release; `reason` is what later calls get */
  close: (reason?: Error) => Promise<void>
}

/** A page of sidebar rows. A selected session only queries its direct children. */
export type ListPage = { after?: string | number; limit?: number }
export let LISTED = 20
let page = (query: Built, options: ListPage = {}) =>
  line`${sub(query)}&.order=-created.at&.limit=${
    Math.min(LISTED, Math.max(1, options.limit ?? LISTED))
  }${sub(options.after == null ? line`` : line`&.after=${options.after}`)}&*`

// What attributes a write made here: the transcript it is about, and who
// wrote it where the caller said. The terminal says who is at its keyboard,
// the config's `person` (./backend_worker.ts); where nobody says, the
// instrument is recorded and the actor is left unset rather than guessed; a
// model turn attributes itself (@yaks/session react.ts).
export let through = (session: Eid, by?: Eid) => ({
  ...by ? { by } : {},
  via: session,
})

/** A new transcript, as one write: the session and its instruction files,
 * then the `lines` it begins with (entries of it, in order, such as what was
 * said before in a conversation it carries on), followed by a message that
 * asks for a turn when one was given. An empty session holds its model choice
 * until that first message arrives. The session and the message are whoever
 * began it; the instruction files are the harness's own, put in front of the
 * model, and never that person's words. */
export let begin = async (
  g: Graph,
  prompt: string | undefined,
  o: Opening & {
    using: Comp
    eid?: Eid
    by?: Eid
    via?: Eid
    project?: Eid
    work?: Eid
    title?: string
    lines?: Bundle[]
  },
): Promise<Eid> => {
  let operator = await humanCaller(g, { by: o.by, via: o.via })
  // A session wearing no persona works as the session that started it does
  // (@yaks/session `actorOf`), so what it writes still names an actor.
  let actor = !o.persona && o.via ? await actorOf(g, o.via) : undefined
  let project = o.project ??
    (o.work
      ? (await lineage(g, o.work)).find((b) => b.project)?.entity.eid
      : undefined)
  let session = o.eid ?? crypto.randomUUID() as Eid
  let files = (o.files ?? []).map((f, i) => ({
    ...promptEntry(session, i + 1, f.body, f.source, 'shared', f.revision),
    $actor: through(session),
  }))
  let context = [
    ...files,
    ...(o.lines ?? []).map((b) => ({ ...b, $actor: through(session, o.by) })),
    ...prompt
      ? [{
        entity: { eid: crypto.randomUUID() as Eid },
        [ENTRY]: { session },
        [CONTENT]: { body: prompt },
        using: o.using,
        $actor: through(session, o.by),
      }]
      : [],
  ]
  await g.apply([
    {
      entity: { eid: session },
      session: {
        id: session.slice(0, 8),
        operator,
        ...o.persona ? { persona: o.persona } : {},
        ...actor ? { actor } : {},
        ...o.topic ? { topic: o.topic } : {},
      },
      native: {},
      ...o.home ? { home: o.home } : {},
      ...project ? { filed: { project } } : {},
      ...o.title ? { doc: { title: o.title } } : {},
      ...prompt ? {} : { using: o.using },
      $actor: through(session, o.by),
    },
    ...context,
  ])
  return session
}

// The defects an agent reports, where its options name nowhere else.
let reporter = (opts: { report?: (error: unknown, where: Where) => void }) =>
  opts.report ??
    ((error: unknown, where: Where) => console.error(where.phase, error))

// What serves each provider, by `provider.name`.
let served = (opts: Pick<Opts, 'model' | 'providers' | 'provider'>) => ({
  ...opts.model && opts.provider ? { [opts.provider]: opts.model } : {},
  ...opts.providers,
})

// The runner's model where nothing resolves one: a host lent no model asks
// through `resolveModel` alone.
let unserved: Model = () =>
  Promise.reject(new ModelError('provider', 'Choose a model'))

/**
 * The runner an agent's options lend (@yaks/session `Runner`), over the
 * provider, model and tool rows its first step seeds: what serves each
 * provider, what a transcript may call, and how a step is taken. A host registers it with
 * @yaks/session `running` wherever its effects are worked.
 *
 * ```ts
 * import { lend } from '@yaks/harness'
 * import { running } from '@yaks/session'
 *
 * // h.fx.handle(running(h.g, lend({ h, model })))
 * ```
 */
export let lend = <H extends Host>(
  opts: Opts<H>,
): Runner & { warmContext: (session: Eid) => Promise<void> } => {
  let h = opts.h
  let report = reporter(opts)
  const provider = opts.provider
  let name = opts.name ?? ''
  const implementations = served(opts)
  let available = opts.model ? undefined : new Set(
    Object.keys(implementations).map((name) => identityEid(PROVIDER, [name])),
  )
  let model = opts.model ?? implementations[provider ?? ''] ?? unserved
  let tools = opts.resultText ? opts.tools ?? [] : [
    ...opts.tools ?? [],
    ...[resultTool(h.g), ...valueTools(async (id) => (await h.g.get([id]))[0])]
      .filter((t) => !opts.tools?.some((own) => own.name == t.name)),
  ]
  let remote = opts.remote ?? (() => Promise.resolve([]))
  let reuse = opts.reuseContext
  let remoteContext = reuse && refreshed(remote, reuse, 'tools', report)
  let requestInstructions = opts.cachePrefix && (async (session: Eid) => {
    let { persona, ...cache } = opts.cachePrefix!
    let [layers, added] = await Promise.all([
      wornLayers(h.g, session, opts.wear ?? {}, persona),
      typeof opts.instructions == 'function'
        ? opts.instructions(session)
        : opts.instructions,
    ])
    let lead = [opts.opens, layers.shared].filter(Boolean).join(PART)
    return {
      instructions: [lead, layers.local, added].filter(Boolean).join(PART),
      ...layers.shared
        ? { cachePrefix: { ...cache, length: lead.length } }
        : {},
    }
  })
  let instructionContext = reuse && requestInstructions &&
    refreshed(requestInstructions, reuse, 'instructions', report)
  let remoteSignature = ''
  // The remote tools each session's newest ask was offered. A tool is its
  // name, and a server reconfigured mid-ask serves that name from somewhere
  // else: the calls an ask issued run on the handlers it was offered.
  const offered = new Map<Eid, Tool[]>()
  const offerSessions = new Map<Eid, Eid>()
  // Seeded by the first step, not when lent: a host lends the runner while it
  // is being put together, before anything may be written in its name.
  let seeded: unknown
  let {
    taskDefaults,
    maxChildren,
    maxSessions,
    childProperties,
    prepareChild,
  } = opts
  let resolveModel = providerResolver(
    h.g,
    implementations,
    opts.model,
    undefined,
    (error) => report(error, { phase: 'model-metadata' }),
  )
  let subscriptions = Object.fromEntries(
    Object.entries(implementations).flatMap(([name, model]) =>
      model.subscription ? [[name, model.subscription.model]] : []
    ),
  )
  let resolveSubscription = providerResolver(h.g, subscriptions)
  // Every system prompt composed here opens with `opens`. What a transcript
  // inherited is sent as it was: it opened with it already.
  let opened = (text?: string) =>
    [opts.opens, text].filter(Boolean).join(PART) || undefined
  let kept = (inherited?: string, configured?: string) =>
    inheritedInstructions(inherited, undefined) ?? opened(configured)
  // Compaction is a text task, even when a transcript selects a media model:
  // it asks the model this agent was lent by name, else the one
  // `defaultUsing` reads (./default.ts by default), read again before every
  // ask.
  let compact: NonNullable<Deps['compactModel']> = {
    model,
    name,
    ...provider ? { provider: identityEid(PROVIDER, [provider]) } : {},
  }
  return {
    holder: h.me,
    warmContext: async (session) => {
      await Promise.all([
        remoteContext && remoteContext.warm(session),
        instructionContext && instructionContext.warm(session),
      ])
    },
    asyncTools: true,
    ...opts.patience == null ? {} : { patience: opts.patience },
    gone: h.gone,
    taskDefaults,
    maxChildren,
    maxSessions,
    childProperties,
    prepareChild,
    model,
    resolveModel: (using, row) =>
      using?.grade ? resolveSubscription(using, row) : resolveModel(using, row),
    ...opts.account ? { account: opts.account } : {},
    onward: (using, _error, passed) =>
      movedOn(h.g, using, { available, passed }),
    ...opts.compact === false ? {} : {
      compactModel: compact,
      compactWithCurrent: opts.compactWithCurrent,
    },
    elideCold: opts.elideCold,
    background: opts.background,
    answers: answers(h.g, implementations, opts.model),
    tools,
    named: opts.named,
    toolSnapshot: async (phase, session, boundary, open) => {
      const key = boundary ?? session
      const held = phase === 'call' && offered.get(key)
      if (held) return [...tools, ...held]
      // The model a summary asks is found beside the tools, never before
      // them: its host may read it from afar (a catalogue in a directory),
      // and the tools waited on that read, 2 s of a turn's context in
      // December 2026 (bug 52444713).
      const compacting = !name && opts.compact !== false
        ? (async () => {
          let current = await usingOf(h.g, session)
          if (current?.grade) return
          let using = await (opts.defaultUsing?.() ?? defaultUsing(h.g))
          if (using.grade && current?.model) using = current
          let [row] = using.model ? await h.g.get([String(using.model)]) : []
          if (row) {
            Object.assign(
              compact,
              { provider: undefined },
              await resolveModel(using, row),
            )
          }
        })()
        : undefined
      compacting?.catch(() => {})
      await (seeded ??= seedMissing(
        h.g,
        seed({ provider, model: name, tools }),
      ))
      const cached = phase == 'ask' && remoteContext
        ? await remoteContext(session)
        : undefined
      const served = cached?.prior
        ? currentTools(cached.prior.current, cached.fresh)
        : await (cached?.fresh ?? remote(session))
      await compacting
      const all = [...tools, ...served]
      const twice = [
        ...new Set(
          all.map((t) => t.name).filter((n, i, names) => names.indexOf(n) != i),
        ),
      ]
      if (twice.length) {
        throw new Error(`Two tools share a name: ${twice.join(', ')}`)
      }
      // Several asks may overlap older calls. Keep each original offer until
      // all of its calls have final results; a later catalogue refresh must
      // not redirect an in-progress call to a newly configured MCP server.
      if (phase === 'ask' && offered.size) {
        const asks = await h.g.get(
          open.flatMap((b) => {
            const source = (b.call as Comp)?.source
            return source == null ? [] : [String(source)]
          }),
          ['ask'],
        )
        const outstanding = new Set(
          asks.flatMap((ask) => {
            const through = (ask.ask as Comp | undefined)?.through
            return through == null ? [] : [String(through)]
          }),
        )
        for (const old of offered.keys()) {
          if (
            old != key && offerSessions.get(old) == session &&
            !outstanding.has(old)
          ) {
            offered.delete(old)
            offerSessions.delete(old)
          }
        }
      }
      offered.set(key, served)
      offerSessions.set(key, session)
      const signature = JSON.stringify(
        served.map((t) => [t.name, t.description, t.parameters]),
      )
      if (signature !== remoteSignature) {
        await seedMissing(h.g, seed({ provider, model: name, tools: served }))
        remoteSignature = signature
      }
      return all
    },
    streaming: opts.streaming,
    checkpointMs: opts.checkpointMs,
    typed: opts.typed,
    compactAt: opts.compactAt,
    compactShare: opts.compactShare,
    compactIdle: opts.compactIdle,
    instructions: typeof opts.instructions == 'string'
      ? opened(opts.instructions)
      : undefined,
    instructionScope: opts.instructionScope,
    projection: opts.projection,
    readable: opts.readable,
    requestInstructions: instructionContext
      ? async (session) => {
        let { prior, fresh } = await instructionContext(session)
        return prior?.current ?? await fresh
      }
      : requestInstructions,
    resolveInstructions: async (inherited, session) => {
      if (!opts.wear) {
        return typeof opts.instructions == 'function'
          ? opened(await opts.instructions(session))
          : kept(inherited, opts.instructions)
      }
      // What was sent before already says the persona, so only what the host
      // adds follows the persona's text as it reads now, a part of its own.
      // The two are read at once.
      let reads = typeof opts.instructions == 'function'
        ? opts.instructions
        : undefined
      let [worn, added] = await Promise.all([
        wornBy(h.g, session, opts.wear),
        reads ? reads(session) : opts.instructions as string | undefined,
      ])
      // A transcript wearing nothing is told what it was told before: the
      // instructions its first line chose (a builder's contract) stand.
      if (!worn && !reads) return kept(inherited, added)
      return opened([worn, added].filter(Boolean).join(PART))
    },
    // A persona or a base under it may say the transcript drops.
    ...opts.wear
      ? { drops: (session) => dropsFor(h.g, session, opts.wear) }
      : {},
    ...opts.wear?.tools
      ? { resolveTools: (session) => offeredTo(h.g, session, opts.wear) }
      : {},
    inputText: async (transcript) =>
      inputText(
        transcript,
        await senders(h.g, transcript),
        opts.inputSource,
        opts.inputBody,
      ),
    contextItems: opts.context,
    requestItems: opts.requestItems,
    turnItems: opts.turnItems,
    arriving: opts.arriving,
    promptText: opts.promptText,
    meter: opts.meter,
    resultText: opts.resultText ??
      ((entry) => outputView(h.g, entry, opts.outputLimit)),
    report: (error, session, phase) => report(error, { session, phase }),
    ...opts.refused ? { refused: opts.refused } : {},
    each: opts.each,
    recoverSettled: recoverSettled(h.g, h.report),
    hold: opts.hold,
  }
}

/**
 * Lend a graph the runner and work its pool, seeded with what serves it.
 *
 * ```ts ignore
 * import { agent } from '@yaks/harness'
 *
 * let a = agent({ h: { g, fx, vocab, me }, model: fake })
 * let s = await a.start('reply with the word pong')
 * await a.idle(s)
 * ```
 */
export let agent = <H extends Host>(opts: Opts<H>): Agent<H> => {
  let h = opts.h
  let report = reporter(opts)
  const provider = opts.provider
  let name = opts.name ?? ''
  const implementations = served(opts)
  let tools = opts.tools ?? []
  // The runner, taking every run this graph's commits owe it, until the agent
  // closes: then no step starts, a waiting tool stops waiting, and the step in
  // flight is let finish.
  let stopping = new AbortController()
  let r: Runner = { ...lend(opts), stopping: stopping.signal }
  seedMissing(h.g, seed({ provider, model: name, tools }))
  h.fx.handle(running(h.g, r))
  let working = h.fx.work(h.g, stopping.signal).catch((error) =>
    report(error, { phase: 'effects' })
  )

  // What this agent was lent by name; the default stands in for no model.
  let using: { provider?: Eid; model?: Eid } = {
    ...provider ? { provider: identityEid(PROVIDER, [provider]) } : {},
    ...name ? { model: identityEid(MODEL, [name]) } : {},
  }
  let names: Record<string, string> = {
    ...using.model ? { [using.model]: name } : {},
    ...Object.fromEntries(tools.map((t) => [toolEid(t.name), t.name])),
  }
  // Every model this graph holds, by its label (@yaks/model `labelOf`): an
  // ask may reach any of them, not only the one lent. A test's stand-in
  // models have none, so one without is not reported here.
  let naming = Promise.resolve(h.g.read('.model&.fields=model')).then(
    (rows) => {
      for (let b of rows) {
        let model = b[MODEL] as Comp | undefined
        if (model?.name) {
          names[b.entity.eid] = labelOf(model)
        }
      }
    },
    (error) => report(error, { phase: 'model-label' }),
  )
  // Lifecycle bookkeeping only; all application state remains in the graph.
  let refusal: Error | undefined
  let shutdown: Promise<void> | undefined
  let operations = new Set<Promise<unknown>>()
  let admitted =
    <A extends unknown[], T>(work: (...args: A) => Promise<T>) =>
    (...args: A): Promise<T> => {
      if (refusal) return Promise.reject(refusal)
      let pending = work(...args)
      operations.add(pending)
      let done = () => operations.delete(pending)
      pending.then(done, done)
      return pending
    }

  // The request in force on a transcript: what a line said to it asks a turn
  // with, since a turn is asked for by a `using` on an entry.
  let asking = async (session: Eid) => {
    let using = await usingOf(h.g, session) ??
      await selectedUsing(h.g, session)
    return using ? { using } : {}
  }
  // Whether a transcript has nothing more to do that this agent is doing or
  // owes: no pass of its own over it, nothing waiting for a place, and no turn
  // it answers outstanding.
  let quiet = async (session: Eid) => {
    if (passing(h.g, session)) return false
    let [self] = await h.g.get([session], [
      'dispatch',
      'waiting',
      'admitted',
    ])
    if (dispatchStatus(self) == 'queued') return false
    let status = await currentStatus(h.g, session)
    if (status != 'pending' && status != 'running') return true
    return !await answering(h.g, session, r)
  }

  let a: Agent<H> = {
    h,
    tools,
    names,
    naming,
    get model() {
      return String(using.model ?? '')
    },
    admitted,
    personas: async () =>
      (await h.g.read('.persona')).sort((a, b) =>
        String((a.doc as Comp | undefined)?.title ?? '').localeCompare(
          String((b.doc as Comp | undefined)?.title ?? ''),
        )
      ),
    models: async (session) =>
      modelSelection(
        h.g,
        session,
        using.model ? using : await defaultUsing(h.g),
      ),
    selectModel: async (session, model) => {
      const [owner] = await h.g.get([session])
      if (!owner?.session) throw new Error('Unknown session')
      const chosen = await modelUsing(h.g, model, implementations)
      const prior = await selectedUsing(h.g, session)
      // A conversation another harness ran until now is taken over here, and
      // the model is told so (@yaks/session `handoffOf`).
      const note = await handoffOf(h.g, session)
      await h.g.apply([{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        notice: {},
        ...note ? { [CONTENT]: { body: note } } : {},
        using: {
          ...using,
          ...prior?.effort ? { effort: prior.effort } : {},
          ...chosen,
        },
        $actor: through(session),
      }])
    },
    start: admitted((
      prompt: string,
      o: { effort?: string; model?: Eid; persona?: Eid; by?: Eid } = {},
    ) =>
      admit(h.g, undefined, opts, async () => {
        const chosen = o.model
          ? await modelUsing(h.g, o.model, implementations)
          : using.model
          ? {}
          : await defaultUsing(h.g)
        let eid = crypto.randomUUID()
        return begin(h.g, prompt, {
          eid,
          ...await opts.opening?.(o.persona, eid),
          ...o.persona ? { persona: o.persona } : {},
          by: o.by,
          using: {
            ...using,
            ...chosen,
            ...o.effort ? { effort: o.effort } : {},
          },
        })
      })
    ),
    send: admitted(async (session: Eid, text: string, by?: Eid) => {
      // Admission is independent of the provider/tool execution queue. The
      // session plugin assigns seq inside this write's transaction.
      let eid = crypto.randomUUID() as Eid
      await h.g.apply([{
        entity: { eid },
        [ENTRY]: { session },
        [CONTENT]: { body: text },
        ...await asking(session),
        $actor: through(session, by),
      }])
      return eid
    }),
    taskEntry: admitted((session: Eid, text: string) =>
      taskEntry(h.g, session, text, opts)
    ),
    archive: admitted(async (session: Eid, archived: boolean) => {
      let rows = await h.g.read('.session')
      if (!rows.some((b) => b.entity.eid == session)) {
        throw new Error('Unknown session')
      }
      // The mark is written bare: when it happened, and through what, are the
      // graph's to stamp (@yaks/graph stamp.ts), never this clock's.
      await h.g.apply([{
        entity: { eid: session },
        archived: archived ? {} : null,
        $actor: through(session),
      }])
    }),
    sessions: admitted(async (selected?: Eid, options?: ListPage) => {
      let rows = options || !selected
        ? await h.g.read(page(line`.session`, options))
        : [
          ...(await h.g.get([selected])).filter((b) => b.session),
          // The closed browser is a selected-session tree, not an archive page.
          // Include direct children even before they start (spawned.call may be
          // null), without scanning or titling every historical session.
          ...await h.g.read(line`.session&.spawned.parent=${selected}&*`),
        ]
      // A selected session need not belong to the current page.
      if (selected && !rows.some((b) => b.entity.eid == selected)) {
        rows = [
          ...(await h.g.get([selected])).filter((b) => b.session),
          ...rows,
        ]
      }
      return await Promise.all(rows.map(async (b) => ({
        ...b,
        session: { ...b.session as Comp, title: await sessionTitle(h.g, b) },
      })))
    }),
    runtime: (session) => runtimeRows(h.g, session),
    control: (session, action) => runtimeAction(a, session, action),
    children: admitted((session: Eid) => children(h.g, session)),
    tasks: admitted(async (options?: ListPage) =>
      await h.g.read(page(line`.task.status=open,wip`, options))
    ),
    entrySource: (session, eid, request) =>
      entrySource(h.g, session, eid, request),
    transcript: admitted((session: Eid) => transcript(h.g, session)),
    usage: (session) => transcriptUsage(h.g, session),
    transcriptWindow: (session, request) =>
      transcriptWindow(h.g, session, request),
    resume: admitted(async () => {
      // A child stays active until its receipt lands. Waking that dispatch
      // retries an interrupted delivery without revisiting finished children.
      let woken = [
        ...new Set((await h.g.read(
          line`${sub(live)}|.session&.dispatch.status=active,queued,waiting`,
        )).map((b) => b.entity.eid)),
      ]
      await opts.resuming?.()
      for (let s of woken) {
        answer(h.g, s, r).catch((error) =>
          report(error, { phase: 'resume', session: s })
        )
      }
      return woken
    }),
    idle: admitted(async (session: Eid) => {
      while (!stopping.signal.aborted && !await quiet(session)) {
        await (passing(h.g, session)?.catch(() => {}) ??
          new Promise((go) => setTimeout(go, 10)))
      }
    }),
    line: (b, view = 'Line', ctx = {}) =>
      render(sessionViews, b, view, h.vocab, {
        names,
        anchor: r.model.anchor,
        ...ctx,
      }, 'plain'),
    instruct: admitted(
      async (session: Eid, text: string, source = 'explicit') => {
        let entry = promptEntry(session, undefined, text, source, 'local')
        await h.g.apply([{ ...entry, ...await asking(session) }])
        return entry.entity.eid
      },
    ),
    // Admission stops, the runner takes no new step and leaves the pool, and
    // what was admitted and the step in flight drain before the host lets go.
    close: (reason) =>
      shutdown ??= (async () => {
        refusal ??= reason ?? new Error('Agent is closing')
        stopping.abort()
        await Promise.allSettled([...operations])
        await h.fx.stop()
        await working
        await opts.release?.()
      })(),
  }
  return a
}

/** Child assignment is explicit admission data; copied fork context is not its title. */
export let sessionTitle = async (
  g: Graph,
  session: Bundle,
): Promise<string> => {
  if (session.spawned) {
    const [assignment] = await g.get([session.entity.eid + ':input'])
    if (assignment?.content) return titleOf([assignment])
  }
  return titleOf(
    await g.read(
      line`.entry.session=${session.entity.eid}&.content&!prompt&!notice&.order=entry.seq&.limit=1`,
    ),
  )
}

/** What a transcript is called in a listing: the first message sent to it. */
export let titleOf = (entries: Bundle[]): string =>
  String(
    comp(
      entries.find((b) => CONTENT in b && !b.prompt && !b.notice) ??
        {} as Bundle,
      CONTENT,
    )
      ?.body ?? '',
  )
    .split('\n')[0].slice(0, 60)
