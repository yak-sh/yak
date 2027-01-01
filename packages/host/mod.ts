import type { Correspondence } from './senders.ts'
// The portable contract a host lends every plugin. Concrete hosts own drivers,
// directories and resource lifetime; plugins see the graph and capabilities.
import type { AppRunner } from './app-runner.ts'
import type {
  Bundle,
  Eid,
  Graph,
  Lent,
  NamedTool,
  News,
  Storage,
} from '@yaks/graph'
import type { Search } from '@yaks/graph/tools'
import type { Vocab } from '@yaks/vocab'
import type {
  Derived,
  Row,
  Selection,
  Statements,
  Stmt,
  WriteLog,
} from '@yaks/sql'
import type {
  Filter,
  Handler,
  Identify,
  Offers,
  Passing,
  Told,
} from '@yaks/api'
import type { Anatomy, AnatomyObserver } from '@yaks/code/anatomy'
import type { Contributions } from '@yaks/ui/contributions'
import type { Blobs } from '@yaks/blob'
import type { TextTail } from '@yaks/file'
import type { Effects } from '@yaks/effects'
import type { Sources, Vault } from '@yaks/secrets'
import type { Finding, Registry, Reply, Runner } from '@yaks/tools'
import type { Stand } from '@yaks/tools/stand'
import type { Context } from './report.ts'
import type { Observe } from '@yaks/outside'
import type { Config, Options, Plug } from './config.ts'
import type { Matching, Meaning } from './facets.ts'
import type { Chatter, Sender, Texter } from './senders.ts'
import type { Children } from './children.ts'
import type { About, Workers } from './workers.ts'
import type { Keeper } from './keepers.ts'
import type { Remote } from './remotes.ts'
export type {
  Chat,
  Chatter,
  Message,
  Receipt,
  Sender,
  Text,
  Texter,
  TextReceipt,
} from './senders.ts'
export type { Config, Configured, Options, Plug } from './config.ts'
export type Role = string

/** One reader's sight of a host's graph ({@link Host.over}): the graph as
 * they read it, the search and meaning that rank only among what it admits,
 * and what a plugin's runs are lent over it beside its config's options,
 * by the plugin's name. */
export type View = {
  graph: Graph
  search?: Search
  meaning?: Meaning
  with?: Record<string, Options>
}
/** An embedder a plugin lends by name, made from what a config names: its
 * `model` and `dim`. The embedder's `model` names its vector space, and
 * making one loads nothing until its first embed, so asking for the space is
 * free. Null where the lender has none to give yet; it is asked again. */
export type Embedding = (
  said: { model: string; dim?: number; context?: number; count?: number },
) => {
  model: string
  embed: (text: string) => Float32Array | Promise<Float32Array>
} | null
export type Feed = (
  each: (news: News) => void | Promise<void>,
  /** the place to hear from (`News.seq`), rather than from now on; commits
   * after it that the store no longer keeps are told as `missed`. The first
   * news then comes even when it is empty: the consumer has caught up */
  from?: number,
) => () => void
/** Cooperative storage-change observation. The adapter owns any migration. */
export type MigrationMonitor = {
  read: () => {
    generation: number
    migration: string
    state: 'pending' | 'applied' | 'failed'
    announced: number
    notBefore: number
    finished: number | null
    error: string | null
  } | undefined
  ready: () => number
}
/** What every plugin factory is handed: the graph being assembled, the
 * vocabulary of components and tools it holds, the store under it, the
 * host capabilities and the configuration that named them. `storage`,
 * `graph`, `handler`, `runner` and `duties` are live from the moment each is
 * built — a factory may keep a reference and must not call it before it
 * returns, since an `extend` factory runs before there is a store to read and
 * a `runs` factory is asked for its tools before there is a runner to run
 * them. */
export interface Host {
  /** Runs an installed app worker when this host serves apps. */
  appRunner?: AppRunner<never>
  /** HTTP transport owned by this host; portable callers use standard fetch. */
  fetch?: typeof fetch
  /** Working directory on a host that has one. */
  cwd?: () => string
  /** Bounded reads of local logs on a host that can read them. */
  tailText?: TextTail
  /** Find and keep one matching authored input from a session's unread log.
   * Absent where the session's words are written as said. */
  hear?: (
    session: Eid,
    input: { by: Eid; matches: (body: string) => boolean },
  ) => Promise<Bundle | undefined>
  /** News held outside the graph and owed beside a direct tool result. */
  notice?: (
    call: Bundle,
  ) => Promise<{ line: string; said?: () => void } | undefined>
  /** Already-observed composition metadata; never imports a lazy facet. */
  anatomy: () => Anatomy
  /** Already-loaded metadata only; never triggers an import or a factory. */
  observe?: AnatomyObserver
  config: Config
  /** Plugins for lazy factories, with the same options as assembled facets.
   * The raw configuration above keeps its references. */
  configuredPlugins?: () => readonly Plug[]
  /** One subpath of a plugin, or null where it exports none: how a plugin
   * reads what others offer it (@yaks/mail's `./mail`), found where this host
   * finds its facets. */
  load?: <M>(plugin: string, name: string) => Promise<M | null>
  /** the roles this process serves over the graph (the roles selected by composition): the
   * facets it imported, and so what else is wired in below */
  roles: readonly Role[]
  vocab: Vocab
  storage: Storage & {
    statements?: Statements
    /** the bytes this graph's database stores, on a machine that can say */
    size?: () => number
    /** the write log beside the graph (@yaks/sqlite `writes`) */
    writes?: WriteLog
    /** a filter line → a statement selecting the ids of the entities it
     * admits (@yaks/sqlite `screen`): what a search beside the graph is
     * narrowed by */
    screen?: (query: string) => Selection | null
    migrations?: MigrationMonitor
    checks?: {
      storage: (signal?: AbortSignal) => Promise<Finding[]>
      archetypes: (
        sample: number,
        signal?: AbortSignal,
      ) => Promise<Finding[]>
    }
  }
  /** where this graph's secrets are kept: the concrete host supplies private
   * files, memory or an encrypted store. @yaks/secrets seals into it and a
   * config's `{"secret": "NAME"}` is read from it. */
  vault: Vault
  /** A secret's value by name, answered at once, on a host whose vault can:
   * the vault's value, else what `sources` has (default the host's
   * environment). Read it at each use, so a key written, rotated or removed
   * while the process runs takes effect. */
  secret?: (name: string, sources?: Sources) => string | undefined
  /** where this graph keeps content-addressed text (@yaks/blob): a
   * table in its own database — what a `store: blob` property is written to,
   * and where @yaks/page keeps an archived page unless it names a directory */
  blobs: Blobs
  /** binary artifacts shared by the harness and the HTTP blob door */
  artifacts: Blobs
  /** Named mail senders this host lends, selected by @yaks/mail's
   * `sender: {via}`. The host owns credentials, metering and lifetime. */
  senders?: Readonly<Record<string, Sender>>
  /** Named in-process embedders this host lends, selected by
   * @yaks/embedding's `embedder: {provider}` (@yaks/model2vec lends one). */
  embedders?: Readonly<Record<string, Embedding>>
  /** Named texters this host lends, selected by @yaks/phone's
   * `sender: {via}`. The host owns credentials, metering and lifetime. */
  texters?: Readonly<Record<string, Texter>>
  /** Named keepers this host lends: where a key goes besides the vault, as
   * @yaks/connections' `connection.keep` names them (./keepers.ts). */
  keepers?: Readonly<Record<string, Keeper>>
  /** Named graphs rows can be sent to, by the host that keeps them
   * (./remotes.ts). */
  remotes?: Readonly<Record<string, Remote>>
  /** Remote correspondence readers, by the host lending them. */
  correspondence?: Readonly<Record<string, Correspondence>>
  /** The child stacks of this host's config, by the machine that runs them
   * (./children.ts): @yaks/process lends `process`. */
  children?: Readonly<Record<string, Children>>
  /** The bell of this stack's workers (config `workers`), by the machine that
   * runs them (./workers.ts). */
  workers?: Readonly<Record<string, Workers>>
  /** Which child of its parent this stack is, as the parent reaches it
   * (./children.ts). Absent for a stack with no parent. `about` is what it
   * tells each worker it rings of itself, read as it rings. */
  stack?: { kind: string; name: string; about?: () => About }
  /** The command that serves one child stack of this host's config on a Unix
   * socket, for the plugin that runs children as processes. Absent where the
   * config came from no file. */
  serves?: (kind: string, name: string, socket: string) => Promise<{
    command: string
    args?: string[]
    env?: Record<string, string>
  }>
  /** The command that runs one of this config's workers, told of ready runs on
   * a Unix socket, for the plugin that runs workers as processes. It runs as
   * the entity `eid`, and reaches the store through this host's door. One
   * started `beside` others that are full ends once idle, `realtime` or not.
   * Absent where the config came from no file. */
  works?: (
    worker: string,
    start: { eid: Eid; socket: string; beside?: boolean },
  ) => Promise<{
    command: string
    args?: string[]
    env?: Record<string, string>
  }>
  /** Have the run being worked wait for `work` before it is answered: what a
   * handler leaves going past its return and still writes for. Only a worker
   * lends it (./hired.ts), where a write needs its run's claim; elsewhere such
   * work goes on alone. */
  keep?: (work: Promise<unknown>) => void
  /** Whether this host's machine has room to start one more process, which it
   * then holds for it. */
  room?: () => Promise<boolean>
  /** Named chatters this host lends, one per chat platform, selected by
   * @yaks/chat's `chat_post` by the platform's name. The host owns which
   * bot's credential each connection posts with. */
  chatters?: Readonly<Record<string, Chatter>>
  /** Resolve a named chatter on demand if none was lent at assembly. */
  chatter?: (via: string) => Chatter | undefined | Promise<Chatter | undefined>
  /** Explicit workspace execution bindings; never an implicit local default. */
  workspaces?: import('@yaks/machine/targets').Workspaces
  /** Default sandbox intentions; provisioning is the sandbox effect's work. */
  sandboxes?: {
    request: (
      id: string,
      request?: {
        provider?: string
        from?: string
        branch?: string
        image?: string
      },
    ) => Promise<string>
    /** Where they get their code, when the config names an origin. */
    source?: import('./sandboxes.ts').SandboxSource
  }
  /** Host preparation of the checkout a native session works in where its
   * home names none: a fixer's, that of a session holding a task, and, given
   * its `parent`'s home, that of a session another one started. */
  resolveHome?: (
    session: string,
    parent?: import('@yaks/graph').Comp,
  ) => Promise<import('@yaks/graph').Comp | undefined>
  /** every property the store reads through an expression rather than as
   * stored, keyed `comp.prop` — a @yaks/blob body resolves its address to its
   * text — so a plugin reading SQL directly reads what the store reads */
  derived: Derived
  graph: Graph
  /** A web role answers what only reads its store beside its HTTP thread:
   * `graph`'s reads, `search` and `meaning` go through it, the reads once it
   * is `answering` (@yaks/graph `Lent`). */
  reader?: Lent & {
    /** Committed SQL reads on the reader's connection, when it offers SQL;
     * one asked `first` goes ahead of the reads waiting that were not. */
    statements?: {
      query: (
        statement: Stmt,
        opts?: { first?: boolean },
      ) => Row[] | Promise<Row[]>
    }
    /** What each thread is reading and how many reads wait. `brief` omits
     * the detailed account of each thread's time and statements. */
    doing?: (opts?: { brief?: boolean }) => string
    /** Run an admitted read-only tool on the reader's graph. */
    tool?: (name: string, call: Bundle) => Promise<Bundle[]>
    /** Draw a large reply's prose using the reader's graph. */
    readable?: (answer: Bundle[]) => Promise<Bundle[]>
    search?: Search
    meaning?: Meaning
  }
  /** Warm a web host, once however often it is called, and settle when it is
   * warm: what its routes make {@link early} is made, its reads answer as fast
   * as the next, its main thread is watched, and its duty roles are covered.
   * A server taking over a port warms before it listens; any other listens
   * first (@yaks/api `serve`). It rejects with what kept the host from
   * warming. Absent where there is nothing to warm. */
  warm?: () => Promise<void>
  /** Hand the host a make a route does ahead of its first request (a page
   * and the script it loads): started first as the host warms, and not
   * before the server listens. The rest of warming waits until each has
   * settled, so the first page a person opens competes with none of it. */
  early?: (make: () => Promise<unknown>) => void
  /** Told by a stopping server once every request it admitted has ended, so
   * nothing this host still writes is owed to a caller (@yaks/api `serve`). */
  served?: () => void
  /** the post-commit registry: what a commit owes, written down by every
   * process (@yaks/effects), and the observers a plugin registers while one of
   * its tools runs */
  fx: Effects
  /** every route of this host as one request handler — built by the listed
   * plugin that hosts routes ({@link RoutesFacet.handler}, @yaks/api) in a
   * process serving `web`, and absent anywhere else. Whether any process
   * listens with it is the `serve` tool's business (@yaks/api). */
  handler?: Handler
  /** every HTTP route the listed plugins contributed, in the order the config
   * names them. Gathered only by a process serving `web` where a plugin
   * hosts them: nothing else here answers a request. */
  ui: Contributions
  routes: Passing[]
  /** every filter the listed plugins put in front of those routes
   * ({@link RoutesFacet.filter}), gathered where the routes are. */
  filters: Filter[]
  /** every tool declared across the plugins, joined to the code behind it,
   * with this graph's own generic tier (@yaks/graph `tier`) first. One list: a
   * command line runs it, and a transport that lists tools lists it. Built on
   * first access, including an anatomy read that describes the tools. */
  tools: NamedTool[]
  /** Runtime provider catalogs shared by discovery and the runner. */
  registry: Registry
  /** The generic tier and the plugins' tools of {@link registry}, made again
   * to run over `view`: one reader's sight of this graph, such as a person's
   * screened reads. Each plugin's runs are handed a host whose graph, search
   * and meaning are the view's and nothing of this graph's own, so none reads
   * or ranks past it: a view that lends no search has no `search` tool, and
   * one that lends no meaning ranks nothing by it. The concrete host's own
   * operations are its process's, and are not among them. A caller still
   * runs each tool on `view.graph`. */
  over: (view: View) => Registry
  /** Calls to another graph, supplied by a host with accounts. Mixed auth
   * also admits tools the remote host offers signed out. */
  remote?: (
    name: string,
    args: Record<string, unknown>,
    options?: { as?: string; via?: string; url?: string; mixedAuth?: boolean },
  ) => Promise<Bundle[]>
  /** Read authenticated JSON from another origin without exposing credentials. */
  readJson?: (
    url: string | URL,
    options?: { via?: string },
  ) => Promise<unknown>
  /** ranked text search over this graph, where its vocabulary marks a property
   * `search: true` and @yaks/fts indexed it — what the tier's `search` tool
   * answers with, and what a transport restating the tier asks for. */
  search?: Search
  /** Read into memory what the plugins' reads would otherwise read from disk
   * each time ({@link GraphFacet.preload}). A process that answers many reads
   * (a read worker) runs it before its first and again every minute, so it
   * brings what is already held current; a command that reads once never
   * does. Absent where no plugin preloads. */
  preload?: () => Promise<void>
  /** words matched against this graph's indexed text, where it has some
   * ({@link Search} says those hits as lines). Absent where nothing is
   * indexed. */
  matches?: Matching
  /** words ranked by meaning over this graph's vectors, where it keeps them:
   * the index a plugin's graph facet offers (@yaks/embedding), or the one a
   * concrete host lends. Absent where nothing embeds this graph's text. */
  meaning?: Meaning
  /** what a direct tool call is owed beside its answer, from every plugin
   * that offers some : what {@link runner} adds, and
   * what a runner of another's tools over this graph adds too (@yaks/harness).
   * Absent where no plugin offers any. */
  reply?: Reply
  /** the one tool runner over this graph: what writes a `call` row, runs the
   * function and writes the result back for recorded work. Direct read-only
   * requests validate and answer without recording bookkeeping. Built on first
   * access, or during assembly when the effects role needs its handlers. */
  runner: Runner
  /** Writes the row of a tool its store registers, lent to a worker, which
   * runs no tools (@yaks/tools/stand). A host with a {@link runner} asks that. */
  stand?: Stand
  /** Render a tool answer as plain text with this host's configured views.
   * The answering tool's declaration decides how: a writing one (not
   * `readOnly`) reads its answer back as it now stands, and a `page` one has
   * a lone entity drawn whole; every other answer is a line per entity.
   * `on` reads it back as the call read: on its `branch`, where it named one. */
  text?: (
    answer: Bundle[],
    tool?: { readOnly?: boolean; page?: boolean },
    on?: { branch?: number },
  ) => Promise<string>
  /** A tool answer as its reader reads it, sent as data, printed or drawn:
   * each eid in its prose drawn as the entity's id, where the answer or the
   * small series this host holds in memory has it, else as its short handle
   * (@yaks/tools/readable, @yaks/id/graph `held`). Absent, an answer is read
   * as the tool gave it. */
  readable?: (answer: Bundle[]) => Promise<Bundle[]>
  /** The work this process does that nobody asked for: the effect pool where
   * it serves `effects` (@yaks/effects `work` — any number of processes work
   * it at once), and each plugin's `./service` where it serves that plugin.
   * A service is taken under a lease named for its package (@yaks/effects
   * `holding`), so of all the processes over one graph exactly one is running
   * each — a second long-running process waits, and takes over when a killed
   * holder's lease expires.
   *
   * The duty roles this host handed to a worker run there, under the
   * same signal.
   *
   * Runs until `signal` aborts; left out, that signal is this host's own, so
   * it stops with host shutdown. Pass an already-aborted signal for one
   * pass each and no waiting. A command passing through never starts duties;
   * a host that stays up calls the live form. `only` narrows a pass to the
   * named duty roles. */
  duties: (signal?: AbortSignal, only?: readonly Role[]) => Promise<void>
  /** What host shutdown would have written for a process or a thread
   * that will not write it itself: its calls ended as interrupted, saying
   * `why`, its leases released, its `exit` stamped with no code. What this
   * process writes for a thread of its own that it ended where it stood, or
   * that failed (@yaks/threads), and a thread for itself when it is about to be
   * ended so (@yaks/harness), so nobody waits out what it held. */
  end: (holder: Eid, why: string) => Promise<void>
  /** {@link Host.end} for each process on this machine that ended without
   * closing (@yaks/process `vanished`). What a process about to stay up does
   * before it reconciles (@yaks/api `serve`), so a crash leaves nothing held
   * by the dead. Then it looks once more at every workspace process with no
   * `exit` (@yaks/machine `overdue`), so one whose waiter stopped looking has
   * its ending recorded. The worker does both on start and every hour.
   * Answers the processes it closed. */
  bury: () => Promise<Bundle[]>
  /** Whether a lease's holder is over (@yaks/process `gone`): a process on
   * this machine whose pid is gone, or one whose row records its `exit`, as a
   * thread its process ended does. What a take asks before waiting out a
   * holder's expiry (@yaks/effects `HoldOpts.gone`). */
  gone: (holder: Eid) => Promise<boolean>

  /** This process, as an entity (@yaks/process `started`): the row it wrote on
   * the way in, what everything it writes is attributed to, and what a
   * start-up effect compares against to tell its own creation from a child
   * process's. */
  me: Eid
  /** who is calling — the answer every door over this graph gets, a command
   * line and @yaks/api's endpoints alike, so what a caller writes is
   * attributed to it (`signed` in @yaks/api) instead of to nobody. A request
   * that came through a plugin's link (a tunnel) is whoever that link says
   * ({@link RoutesFacet.arrived}), whatever run the request names. For every
   * other request at most one plugin answers; where it names nobody, the
   * answer is this host process itself (its writer). */
  who: Identify
  /** the tools this request is offered, by name, where the link it came
   * through narrows them ({@link RoutesFacet.offers}); nothing for a request
   * offered every tool. A door that lists or runs tools asks it (@yaks/mcp). */
  offers?: Offers
  /** what this request is told before a door's own instructions, where the
   * link it came through says so ({@link RoutesFacet.told}): the text of the
   * persona a tunnel's caller writes as. A door that instructs its callers
   * asks it (@yaks/mcp). It never fails: a link that cannot say is reported
   * ({@link report}) and tells nothing. */
  told?: Told
  /** Every commit another host makes to this store, as the patches it applied
   * (@yaks/graph `News`): what a subscription registry or a cache over
   * {@link graph} is fed so it sees the writes its graph's `effect` phase
   * never ran for, and reads again what it holds when it missed some. Absent
   * when no plugin offers one. */
  feed?: Feed
  /** This host shutting down, as one fact: aborted by host shutdown
   * before the last transaction and before the database is closed. A plugin
   * that arms a timer — a settle, a retry, a poll — hangs it off this signal,
   * or its callback fires into a closed store and the process is held open by
   * a timer nobody owns. The duties run under it too, so one abort
   * stops everything this process was doing on its own. */
  /** Report a failure through this host's telemetry, outside the graph.
   * Context identifies the failing work; the host owns its sinks and lifetime. */
  report?: (error: unknown, context?: Partial<Context>) => void | Promise<void>
  /** Hears how the outside services this host calls fare: what a plugin passes
   * @yaks/outside's `call` as its `observe`. */
  observed?: Observe
  stopping: AbortSignal
  /** how long a session step in flight may go on once `stopping` aborts (ms);
   * the session runner's own default where absent (@yaks/session `Runner`) */
  grace?: number
  /** Release a plugin's resources after admitted work has drained, while the
   * graph and reporter are still open. The concrete host awaits assembly.close. */
  defer: (release: () => void | Promise<void>) => void
}

export type {
  Duty,
  EffectsFacet,
  FacetName,
  Facets,
  GraphFacet,
  Load,
  Matching,
  Meaning,
  MeaningHit,
  RoutesFacet,
  ServiceFacet,
  ToolsFacet,
  VocabFacet,
} from './facets.ts'
export {
  assemble,
  type Assembly,
  assembly,
  type AssemblyOpts,
  type Binding,
  prepare,
  type Prepared,
} from './assembly.ts'
export { every, ROLES } from './roles.ts'
