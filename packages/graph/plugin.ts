// The pluggable half of `apply()`. A batch runs through a fixed, ordered list
// of phases; a plugin registers a hook against a named one. The order matters
// — a precondition has to read before the batch writes, a cascade has to
// decide which rows go before they go, an effect must not fire until the
// transaction commits — so "register code anywhere in apply()" would be a way
// to write bugs, not a feature.
//
// A hook takes the list of bundles and returns the list the next phase sees.
// That one signature covers everything a hook does: rewriting a bundle, adding
// one, removing one, and refusing the whole batch (by throwing). Hooks
// communicate with each other, and with the core, through the bundles: a
// component is just data on an entity, and a component that never reaches a
// table is a perfectly good way for one phase to tell a later one what it
// decided.

import type { Bundle, Eid } from './bundle.ts'
import type { Query as Ast } from '@yaks/query'
import type { ReadOpts, ReadTx, Row, Tx, Visibility } from './storage.ts'
import type { Ask } from './gather.ts'
import type { Resource, Rule } from './rules.ts'
import type { Declared } from './declared.ts'
import type { Derive } from './alias.ts'
import type { Graph } from './graph.ts'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import type { ToolDefinition } from '@yaks/vocab/tools'

/**
 * The phases of `apply()`, in order:
 * Explicit stamped input is checked before normalization so a rewrite cannot
 * hide a caller's attempt to write a server-owned property.
 *
 * - `normalize` — canonicalize what arrived. Pure, before the transaction.
 * - `admit` — refuse undeclared components and properties or server-owned properties,
 *   drop computed properties, validate each value against the vocabulary.
 * - `mint` — give every `$alias` in the batch a real id (a fresh one, or one
 *   derived from the content) and rewrite the references to it.
 * - `prepare` — finish idempotent external work before taking the transaction's
 *   write lock. Graph checks still run against current data inside it; prepared
 *   external content may remain unreferenced after a refusal or dry run.
 * - `precondition` — the `$was` check, and any other "may this batch be
 *   applied" check that has to read first (a lease, a quota). The transaction
 *   is open by now.
 * - `rules` — the declarative half: a rule is a query, and at this point the
 *   pending batch is readable as if it were already in the tables (storage
 *   provides an overlay), so a rule is evaluated against the graph with this
 *   batch already applied, and the `+` half of the rule joins the batch as
 *   patches. This runs before anything is persisted on purpose — a component
 *   that is never stored (`sync: peers`) is visible to a rule, and can be
 *   produced by one, only while the batch is still in memory.
 * - `mutate` — the patches are written.
 * - `cascade` — a delete takes its dependents with it, and references marked
 *   `detach` are cleared. The entities it deleted are added to the batch.
 * - `stamp` — `created` when the entity is new, `updated` when it is touched.
 * - `journal` — record the batch as applied. (The journal is a plugin.)
 * - `commit` — the last thing inside the transaction; it returns and the
 *   transaction commits.
 * - `effect` — post-commit observers. Each is isolated: a failing effect is
 *   reported, never a failed transaction.
 * - `audit` — after a ROLLBACK, to record what was refused.
 */
export type Phase =
  | 'normalize'
  | 'admit'
  | 'mint'
  | 'prepare'
  | 'precondition'
  | 'rules'
  | 'mutate'
  | 'cascade'
  | 'stamp'
  | 'journal'
  | 'commit'
  | 'effect'
  | 'audit'

/** The phases in the order `apply()` runs them. */
export let PHASES: Phase[] = [
  'normalize',
  'admit',
  'mint',
  'prepare',
  'precondition',
  'rules',
  'mutate',
  'cascade',
  'stamp',
  'journal',
  'commit',
  'effect',
  'audit',
]

/** The phases that run inside the batch's transaction. */
export let INSIDE: Phase[] = [
  'precondition',
  'rules',
  'mutate',
  'cascade',
  'stamp',
  'journal',
  'commit',
]

/**
 * A hook: the bundles in, the bundles the next phase sees out. Throwing
 * refuses the whole batch (and, from inside the transaction, rolls it back).
 * In the phases outside the transaction the `tx` is a detached one — each call
 * is its own unit of work. The `audit` phase, and only it, also passes the
 * error that rolled the transaction back.
 */
/** The hook's graph and operation; the third argument remains the audit error.
 * An observed operation also carries its current activity parent. */
export type HookContext = {
  /** One storage transaction attempt, stable across rewritten bundles and
   * shared with its effect or rollback hooks. Absent before it opens. */
  transaction?: object
  graph: object
  /** The apply's moment, ISO-8601: the one its stamps and `#Now` carry, so
   * what a hook records of the write is dated as the write is. */
  now?: () => string
  /** An internal server capability, never accepted from incoming bundles. */
  trusted?: boolean
  /** False where the batch is written as it is (`ApplyOpts.stamp`): a hook
   * that stamps values of its own keeps the ones the rows carry. */
  stamp?: boolean
  /** The batch removes expired values (`ApplyOpts.expiring`): a plugin
   * holding a copy of a removed value lets it go. */
  expiring?: boolean
  /** The signed batch whose operation the hook observes. */
  bundles?: Bundle[]
  /** This graph’s verified archive source for a signed restore patch. */
  restoreSource?: (patch: Bundle) => Bundle | undefined
  parent?: string
  /** Checking a value without retaining it; ordinary writes and dry runs are
   * false. A host may supply the same authoritative standing without writing
   * its bookkeeping rows in this case. */
  admission?: boolean
}

export type Hook =
  & ((
    bundles: Bundle[],
    tx: Tx,
    err?: unknown,
    context?: HookContext,
  ) => Bundle[] | Promise<Bundle[]>)
  & {
    /** The bundle keys that can give this hook work. Presence includes null
     * removals. Omitted keys leave the hook eligible for every batch. */
    keys?: readonly string[]
  }

/** Declare which bundle keys give a hook work. Each hook sees the current
 * batch, including earlier rewrites and cascades, before it is called or
 * traced. Include `$delete` and `tombstone` when deletion itself matters. */
export let hook = (keys: readonly string[], run: Hook): Hook =>
  Object.assign(
    (bundles: Bundle[], tx: Tx, err?: unknown, context?: HookContext) =>
      run(bundles, tx, err, context),
    { keys: [...keys] },
  )

/**
 * An ordered write hook may certify that this batch's checks and writes are
 * independent of each other: checking every operation and then mutating and
 * cascading them together produces exactly the same result as checking and
 * writing them one at a time. That covers the hook's rewrites and any
 * cascades, not just its reads. The default is one operation at a time; the
 * operations are combined only when every `beforeWrite` hook certifies the
 * batch.
 */
export type WriteHook = Hook & { independent?: boolean }

/**
 * A JSON Schema for one of a tool's arguments. The core leaves it opaque
 * rather than depending on a validation library; @yaks/tools checks it.
 */
export type Schema = object

/** Where a tool can be offered: `cli`, the `yak` command line; `mcp`, an MCP
 * server's listing. */
export type Surface = 'cli' | 'mcp'

/**
 * A tool: one named operation an agent can ask a graph to perform,
 * contributed the same way a plugin contributes components and hooks. A
 * transport (@yaks/mcp) lists it and calls it; this package only carries the
 * declaration.
 *
 * A tool is a function from the call to bundles: `run(call, graph)`. The call
 * is one bundle, the call entity, and it carries everything the tool is told
 * about the request (@yaks/tools builds it):
 *
 * - `call{to, args, source}`, the arguments already checked against the tool's
 *   schema ({@link argsOf});
 * - call authority ({@link who}), who decided the request and what it came
 *   through — the caller's, never the runner's, so what a tool writes is written in the
 *   name of whoever asked, and authorization is decided about them;
 * - `process{pid, command, cwd}`, the program on this machine running it: a
 *   tool that acts on the machine rather than the graph reads its working
 *   directory there. A graph in a browser tab or a Worker has none.
 *
 * The graph is the other argument, because a tool without one makes no sense.
 * A tool returns the bundles that are the result — entities it found,
 * entities it wants created, text as `content{body}` — and the runner applies
 * them, signed as the caller, beside the `result{call}` entity in one
 * transaction. A host boundary that commits the answer itself declares
 * `applied`, so the runner records the call without applying the answer again.
 */
export type Tool<R = Bundle[]> = {
  /** The older flat tool name. A tool declaring `noun`/`verb` derives it from
   * those instead. */
  name?: string
  /** The thing the tool acts on, independent of CLI argument order or graph
   * component names. */
  noun?: string
  /** The operation performed on the noun. Must be supplied together with a
   * noun. */
  verb?: string
  /** JSON Schema object for the complete argument object. */
  inputSchema?: Record<string, unknown>
  /** Optional CLI presentation; ordinary long options use the property names
   * from the schema. */
  positional?: ToolDefinition['positional']
  forward?: ToolDefinition['forward']
  example?: ToolDefinition['example']
  /** Plain requests used to measure recall, omitted from transport listings. */
  asks?: ToolDefinition['asks']
  scope?: ToolDefinition['scope']
  /** a short human-readable title */
  title?: string
  /** how a call reads to a person, while it runs and once it answered, the
   * word for what it did (`icon`), and by argument then its value ('' when
   * left out) for each thing the arguments choose: @yaks/tools `Steps` */
  step?: {
    doing: string
    done: string
    icon?: string
    by?: Record<
      string,
      Record<string, { doing: string; done: string; icon?: string }>
    >
  }
  /** what it does and when to use it — the agent reads this */
  description: string
  /** names callers reach for this tool under, which no tool has: a call to
   * one is told this tool's name (`api_call` for `command`) */
  guessed?: string[]
  /** Implementation revision included in a builder's input key. */
  revision?: string
  /** this tool only reads — a client may call it without asking the user
   * first */
  readOnly?: boolean
  /** It may wait on remote work; its completion time is not short-command latency. */
  longRunning?: boolean
  /** its answer reaches a model whole, never cut for its length: it is
   * instructions to follow, such as a skill's, or a list whose missing part
   * would go unnoticed */
  whole?: boolean
  /** A host boundary returns bundles already applied by the tool or its host.
   * The runner records the call and result, but neither signs nor applies its
   * successful answer. This is independent of `readOnly`: an applied writer
   * still writes. Its host also handles `check: true`, and the runner leaves
   * that rehearsal's answer unapplied. */
  applied?: boolean
  /** this tool can delete or otherwise irreversibly change what it touches, so
   * a client should ask before every call. Creating is not destructive: it
   * only adds, and undoing a create is a delete, which is. Left undeclared, a
   * writing tool is treated as destructive — the safe reading of silence. */
  destructive?: boolean
  /** calling it twice with the same arguments leaves the same state as calling
   * it once — a setter that converges on a value, not something that
   * appends. */
  idempotent?: boolean
  /** it reaches outside this graph: mail to a stranger, a page anyone on the
   * web can then read, a record at another company. A tool that only touches
   * what is stored here is closed-world, whatever it writes. */
  openWorld?: boolean
  /** its answer is one entity to read whole (`graph show`, `mail show`), so a
   * person is shown a lone one as its page; any other answer reads a line per
   * entity, a list of one included */
  page?: boolean
  /** what the transport should send about this tool beside its schemas, handed
   * to the client verbatim — an MCP `_meta`, say, naming the page the client
   * should render the result in. Opaque here, like {@link Schema}. */
  meta?: Record<string, unknown>
  /** where the tool is offered: `cli`, the `yak` command line; `mcp`, an MCP
   * server's listing. A tool that names none is offered on every one. A tool
   * that keeps the process — a server, a stream that never returns — is
   * offered only where a person holds that process: `["cli"]`. */
  surfaces?: readonly Surface[]
  /** a command line may have the server running over its graph run it, though
   * no agent is offered it there: it needs nothing of the process it was typed
   * in (its terminal, directory or credentials) */
  served?: boolean
  /** the roles the process running it serves (@yaks/cli `ROLES`), where it
   * needs more than the graph every tool runs over: `serve` answers HTTP, so
   * its process serves `web`. */
  roles?: readonly ('graph' | 'web' | 'effects')[]
  /** the query whose rows are its answer, for a reading tool that answers
   * one, its `%{name}` holes filled from the arguments (@yaks/tools
   * `watched`): a subscription to the tool watches it live */
  watch?: readonly (string | readonly string[])[]
  /** who may call it, where that is not what its door asks of every tool
   * ({@link ToolDefinition}) */
  security?: ToolDefinition['security']
  /** it may take longer than a client waits, and how its run is joined */
  outlasts?: ToolDefinition['outlasts']
  /** the least a caller must hold where it acts */
  role?: ToolDefinition['role']
  /** it acts on the caller's whole account rather than in one space */
  account?: ToolDefinition['account']
  /** what the tool answers as data, as JSON Schema, when its answer is not
   * entities: it answers text for a person in `content{body}` and the value
   * in this shape in `output{value}` (@yaks/tools `structured`). A tool that
   * declares none answers its bundles. */
  outputSchema?: Record<string, unknown>
  /** the implementation: the call in, the result's bundles out. `signal`
   * aborts when the caller withdraws the call: a tool that does several things
   * in turn starts no more of them. */
  run: (call: Bundle, graph: Graph, signal?: AbortSignal) => R | Promise<R>
  /** Read the outcome of this invocation after its runner disappeared.
   * Empty means its outcome is unknown. `signal` aborts as `run`'s does. */
  recover?: (
    call: Bundle,
    graph: Graph,
    signal?: AbortSignal,
  ) => R | Promise<R>
}

/** A read hook's caller options and committed storage, outside a transaction.
 * `screened`: the bundles' entities have already passed `opts.visibility`,
 * including every scope, in storage or when reading retained snapshots. A
 * subscription's coverage comes screened with the rows it covers, naming
 * components rather than holding them, so a hook still drops what its scope
 * keeps from this reader. */
export type ReadContext = {
  opts: ReadOpts
  tx: ReadTx
  vocab?: Vocab
  screened?: boolean
}

/** A caller's vocabulary over canonical candidates. The graph addresses
 * `original` before asking for the view, reads whole candidates with `query`,
 * and selects and projects `answer` with `original` and `vocab`. Transports
 * may overlay their held canonical values before calling `answer`. */
export type ReadView = {
  /** The addressed query in the caller's vocabulary. */
  original: Ast
  /** A canonical candidate query, before final ordering and windowing. */
  query: Ast
  /** The caller's schema, including components absent from storage. */
  vocab: Vocab
  /** Canonical components whose changes can affect this answer, including
   * dependencies on entities outside the selected candidate set. */
  dependencies?: readonly string[]
  /** Expand unmoved source snapshots into canonical values before peer overlay. */
  expand?: (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>
  /** A durable old component keeps saved values as its baseline while peers overlay. */
  saved?: boolean
  /** Reconstruct the caller's whole bundles before its query selects them. */
  answer: (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>
}

/**
 * A plugin: a self-contained contribution to a graph. It brings a component
 * vocabulary (its domain) and hooks on the phases it cares about. This is the
 * same shape an application uses to add its own components — nothing in this
 * family gets privileged access; it is all plugins.
 */
export type Restored = { bundles: Bundle[]; notices?: string[] }

export type Plugin = {
  /** A line `graph_show` says beside an entity it answers, where this plugin
   * has something to tell about it that its components do not read as: where
   * it went, for one that moved. A `tool` refused the entity because it is
   * not of the kind it takes is told the same, and how to call it instead. */
  remark?: (
    bundle: Bundle,
    tool?: { noun?: string; verb?: string },
  ) => string | undefined
  /** The package that owns the facet, where its diagnostic name differs. */
  namespace?: import('@yaks/vocab').Namespace | null
  /** Erase this plugin's history only for a person's confirmed purge or a
   * deliberate security redaction, returning the removed logical values. */
  purge?: (
    graph: Graph,
    eids: Eid[],
  ) => Bundle[] | void | Promise<Bundle[] | void>
  /** Empty these fields in this plugin's history of these entities, for values
   * whose life ended, answering what it held there. The record that they were
   * written stays. */
  erase?: (
    graph: Graph,
    eids: Eid[],
    fields: { comp: string; prop: string }[],
  ) => unknown[]
  /** Which of these strings this plugin's history holds as a whole value, of
   * every entity or of those with these spine ids, leaving out those with the
   * ids in `but`. */
  naming?: (
    graph: Graph,
    values: string[],
    ids?: number[],
    but?: number[],
  ) => string[]
  /** Begin a look: what this returns answers as `naming` does, but only from
   * values this plugin's history gained after now. */
  namingSince?: (
    graph: Graph,
  ) => (values: string[], ids?: number[]) => string[]
  /** Candidate strings still referenced by this plugin's surviving history. */
  retained?: (graph: Graph, values: string[]) => string[] | Promise<string[]>
  /** Release orphaned content after an explicit purge removed its references. */
  purged?: (graph: Graph, removed: Bundle[]) => void | Promise<void>
  /** Prepare retained snapshots for restoration, for example allocating names
   * another entity took while these snapshots were in the trash. */
  restore?: (
    graph: Graph,
    bundles: Bundle[],
  ) => Restored | Promise<Restored>
  /** Constrain storage's visible relations, including native reads. */
  scope?: (ctx: ReadContext) => Visibility | undefined
  /** Certify that this batch's admission can run without lasting state. Its
   * hooks, rules and tracker through stamping must have no external side
   * effects; journal and commit work must add no admission refusal.
   * Ordered checks may read preceding patches through `tx.get`; a query that
   * needs those temporary writes falls back to an ordinary dry run. Without
   * certification, a plugin with work beyond normalization, admission or
   * minting keeps the ordinary `apply(check)` path. */
  admission?: (bundles: Bundle[]) => boolean
  /** Whether this caller needs the read hooks; false keeps the ordinary read path. */
  reads?: (opts: ReadOpts) => boolean
  /** Supply a complete caller view; the first non-null view in plugin order
   * owns this query. Native reads bypass views and ordinary read hooks;
   * answer hooks with a scope still enforce their policy. */
  view?: (
    ctx: ReadContext,
    query: Ast,
  ) => ReadView | null | Promise<ReadView | null>
  /** Rewrite a parsed query after core addressing and before storage. */
  ask?: (ctx: ReadContext, query: Ast) => Ast | Promise<Ast>
  /** Rewrite outgoing bundles after storage and projection. A scope's own
   * policy already holds for bundles its context calls `screened`. */
  answer?: (ctx: ReadContext, bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>

  /** Rewrite scalar projections and reductions after storage and caller views. */
  answerRows?: (
    ctx: ReadContext,
    query: Ast,
    rows: Row[],
  ) => Row[] | Promise<Row[]>

  /** Transaction-local write tracking. Receives a lookup for the gathered
   * pre-write state (undefined means it was not gathered, null means the
   * entity does not exist). It wraps every phase's writes; `flush` runs before
   * the journal hooks and again after the commit hooks, inside the same
   * transaction. Use it for derived storage metadata, never for external
   * effects. */
  track?: (
    tx: Tx,
    found: (eid: Eid) => Bundle | null | undefined,
    context?: HookContext,
  ) => Tracker
  /** Its tracker classifies every write the transaction makes, other
   * trackers' derived writes included. The graph wraps storage with it first,
   * beneath every other tracker whatever the plugin order, so each of their
   * flushes writes through it, and it flushes after them. */
  classifies?: boolean
  /** Ordered write policy. The factory sees the storage-ready bundles once;
   * the hook it returns checks or rewrites each live operation against the
   * operations already written before it. Opting in makes mutate and cascade
   * run one operation at a time, in the same transaction. `$was` still checks
   * against the pre-write state. No external side effects: any later refusal
   * rolls back everything written before it. Return undefined when this batch
   * needs no check from this plugin. */
  beforeWrite?: (bundles: Bundle[]) => WriteHook | undefined
  /** Authorize a signed batch before compare-and-set can disclose held values.
   * Runs inside the transaction, before the precondition's core and hooks. */
  authorize?: Hook
  /** the plugin's name, for diagnostics */
  name: string
  /** the components this plugin contributes, as @yaks/vocab documents */
  vocab?: VocabDoc[]
  /** the `$` keys on a bundle this plugin answers — `['$num']` for the
   * allocator behind @yaks/id's numbers. A request no plugin declares is
   * refused at admission (./request.ts), so asking a graph for something it
   * cannot do is an error rather than silence. */
  requests?: string[]
  /** How it stores a value in another form than its writer sent, a text as the
   * address of its bytes, for rows written after the precondition phase, whose
   * hooks do this for the batch. `pack` turns values to what a row stores and
   * `unpack` turns them back, both inside the transaction (`apply`'s
   * `receipt`). */
  packing?: { pack: Hook; unpack: Hook }
  /** the phases it hooks, at most one hook each */
  hooks?: Partial<Record<Phase, Hook>>
  /** the rules it registers in code: a query over one bundle in the batch,
   * plus what the rule produces (see {@link Rule}). The phase runs every rule
   * registered on it, in plugin order, before its hooks. */
  rules?: Rule[]
  /** joined queries with write clauses or a pure mapper (see
   * {@link Declared}). They run in the `rules` phase, over storage's overlay
   * of the pending batch, until they reach a fixpoint, and what they produce
   * joins the batch. A declared rule needs no code at all: an app ships one
   * in its vocabulary. */
  declared?: Declared[]
  /** the resources it provides: a singleton built from the current phase's
   * context, which any rule may then bind by `#Name` (see {@link Resource}).
   * The graph provides `#Vocab`, `#Now` and `#Actor` itself; the calling
   * program adds its own — an `#Env`, a `#Request` — as one entry each. A
   * resource name is capitalized, which is what distinguishes it from a
   * component name in the bundle they share; a lowercase name is refused. */
  resources?: Record<string, Resource>
  /** what its hooks are going to read, given the batch. `apply()` merges
   * every plugin's asks with its own and satisfies them all in one read before
   * any hook runs (see {@link Ask} and ./gather.ts), so a hook's `tx.get` and
   * `about()` are answered from memory instead of costing a round trip each.
   * Declaring nothing is safe — the reads still work, they just cost what they
   * used to. */
  wants?: (bundles: Bundle[], context?: HookContext) => Ask[]
  /** the tools it contributes to a transport that serves them */
  tools?: Tool[]
  /** which of its components are content-addressed, and how each derives its
   * entity's id — consulted in the `mint` phase when such a component arrives
   * under an alias (see {@link Derive}) */
  derive?: Record<string, Derive>
  /** how an id a caller passed becomes an eid, for the ids that are not
   * already one. The returned map holds only the ids this plugin has an answer
   * for, and an id it knows nothing about is simply absent. `null` is an
   * answer: the id is written the way this plugin's ids are (`T-998`) and
   * names nothing, so it is no eid either — unless a later plugin resolves it,
   * the graph refuses it rather than let it fall through and be minted as an
   * entity of that literal name. Several eids are an answer too: the id is
   * written the way this plugin's ids are and fits more than one entity (a
   * handle two eids start with), and the graph refuses it, naming them, so the
   * caller can say which. Called through {@link Graph.address}. It
   * belongs to a plugin rather than the core because "what name refers to an
   * entity" is a question about a component —
   * {@link https://jsr.io/@yaks/alias | @yaks/alias}'s `alias{name}` is the
   * component that answers it. `kind`, when the caller knows it, is the
   * component the ids are meant to name, so a key only that kind has (a
   * transcript's own id, @yaks/session) is looked up for it and for nothing
   * else. */
  address?: (
    tx: ReadTx,
    ids: string[],
    kind?: string,
  ) =>
    | Map<string, Eid | Eid[] | null>
    | Promise<Map<string, Eid | Eid[] | null>>
  /** how prose names entities ({@link Prose}): what a write stores for text a
   * property declares `prose` (@yaks/vocab), and what a caller matching such
   * text asks first. Called through {@link Graph.prose}; the first plugin
   * that brings one is the store's. It belongs to a
   * plugin because finding ids in text is a grammar's (@yaks/markdown), and a
   * store composes it or does not: an app's code reads its own text as it
   * wrote it. */
  prose?: Prose
}

/** How prose names entities, in the two halves a graph asks between its one
 * read of the ids ({@link Graph.named}). A text is stored with each id typed
 * in it that names an entity replaced by its eid, so it names the entity in
 * any store and under any number; one naming nothing comes back as it was. */
export type Prose = {
  /** the ids typed in this text that may name an entity, outside code */
  typed: (text: string) => string[]
  /** the texts with each id that `at` resolved replaced by its eid, where the
   * plugin is sure the id was meant: `tx` reads what it must see to be sure
   * (an id's letter is one the entity it names prints with). Given the text
   * each replaces (`was`), only the ids it adds are swapped, so words the
   * writer left alone keep what they were stored as. */
  stored: (
    texts: string[],
    at: Map<string, Eid>,
    tx: ReadTx,
    was?: (string | undefined)[],
  ) => string[] | Promise<string[]>
}

/** Every vocabulary document a set of plugins contributes, in plugin order —
 * what a caller loads (with any base documents) before binding a storage. */
export let vocabOf = (plugins: Plugin[]): VocabDoc[] =>
  plugins.flatMap((p) => p.vocab ?? [])

/** Every tool a set of plugins contributes, in plugin order — what a transport
 * lists beside the tools it has itself. */
export let toolsOf = (plugins: Plugin[]): Tool[] =>
  plugins.flatMap((p) => p.tools ?? [])

/** A transaction-local projection of the writes made so far. `flush` may
 * append bundles it derived, so the journal and the caller both see the same
 * derived data. The second flush covers the journal and commit hooks' own
 * writes without journaling the journal itself. */
export type Tracker = {
  /** The same transaction, with its writes observed; reads behave exactly as
   * the storage contract specifies. */
  tx: Tx
  /** Drain the pending batches; a repeated flush with no writes since does
   * nothing. */
  flush: (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>
}
