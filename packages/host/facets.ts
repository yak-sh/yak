import type { Correspondence } from './senders.ts'
/** The subpaths a plugin contributes to a composed graph. */
import type {
  Arrived,
  Filter,
  Handler,
  Identify,
  Offers,
  Passing,
  Told,
} from '@yaks/api'
import type { Eid, Plugin, ReadOpts } from '@yaks/graph'
import type {
  Backings,
  Derived,
  Driver,
  Extension,
  History,
  Stmt,
} from '@yaks/sql'
import type { Handlers } from '@yaks/effects'
import type { Reply } from '@yaks/tools'
import type { Runs } from '@yaks/graph/tools'
import type { Contributions } from '@yaks/ui/contributions'
import type { Keywords, Vocab, VocabDoc } from '@yaks/vocab'
import type { Embedding, Feed, Host } from './mod.ts'
import type {
  Arrival,
  Chatter,
  MailDomains,
  Notices,
  Sender,
  Texter,
} from './senders.ts'
import type { Children } from './children.ts'
import type { Workers } from './workers.ts'
import type { Payments } from './payments.ts'
import type { Keeper } from './keepers.ts'
import type { Remote } from './remotes.ts'
import type { Options } from './config.ts'
/** `<plugin>/vocab` — what the plugin declares, and nothing that could not
 * run in a browser tab: a page importing this must never reach SQL, a database
 * driver or a server runtime. */
export type VocabFacet = {
  /** what the plugin is: its package's own description, from its package.json,
   * written on each of its documents beside its name */
  description?: string
  /** the components and tools this plugin declares */
  docs?: VocabDoc[]
  /** documents a config takes only by naming their words, never by listing the
   * plugin whole: words that mean something else beside other packages, and
   * tools that need a reach only some hosts lend */
  named?: VocabDoc[]
  /** the JSON Schema keywords those documents use (@yaks/vocab `loadVocab`) */
  keywords?: Keywords[]
  /** properties the store computes rather than stores, written as SQL */
  derived?: (vocab: Vocab, reading?: Derived) => Derived
  /** the rows each computed component this plugin declares is read from
   * (@yaks/sql `Backing`), given the store's read overrides */
  backed?: (vocab: Vocab, derived: Derived) => Backings
  /** Every document the host composed, as this plugin's options change them
   * (@yaks/journal's `without`), before they load into the vocabulary. The
   * documents given are shared, so what changes is copied. */
  revise?: (docs: VocabDoc[], options: Options) => VocabDoc[]
}

/** `<plugin>/graph` — what a write means, what a query may ask for, and who
 * is writing. `schema` says, as data, the tables of its own the plugin's store
 * needs, which a writing host adds with the rest of its composed schema
 * (@yaks/sqlite `follow`); `plugins` binds hooks without changing storage. `extend` contributes the clause
 * compilers every read path consults (@yaks/sql `Extension`), which is how a
 * package holding an index of its own — a text search, a vector, a link table
 * — can answer a clause the compiler would otherwise reject.
 *
 * `authenticate` names the caller behind a request, for every door over this
 * graph: a command line asks it about the session it speaks for exactly as an
 * HTTP request is asked (the concrete host's signer), so it belongs to the graph role
 * rather than to the routes. It is a factory like every other plugin export,
 * because naming a caller is a read: @yaks/session resolves a request to the
 * session it claims to speak for, which it can only do through the host's own
 * graph. It is handed the host with nothing open on it yet — keep the
 * reference, do not call it. At most one plugin may answer it. */
export type GraphFacet = {
  /** The statements creating this plugin's own tables, each of which only adds
   * what is missing; a table that stands gains the columns it lacks. */
  schema?: (host: Host, options: Options) => Stmt[]
  plugins?: (host: Host, options: Options) => Plugin[]
  /** Bundles owed to a caller beside the answer to a direct tool call. */
  reply?: (host: Host, options: Options) => Reply
  extend?: (host: Host, options: Options) => Extension[]
  /** Search a phrase by meaning through this plugin's own index. */
  meaning?: (host: Host, options: Options) => Meaning
  /** Read into memory what this plugin's reads would otherwise read from
   * disk each time, for a process that answers many reads
   * ({@link Host.preload}): @yaks/embedding's vectors. */
  preload?: (host: Host, options: Options) => () => void | Promise<void>
  /** The mail senders this plugin lends, by name ({@link Host.senders}): a
   * provider's, built from its options. One name has one sender. */
  senders?: (host: Host, options: Options) => Record<string, Sender>
  /** The texters this plugin lends, by name ({@link Host.texters}). */
  texters?: (host: Host, options: Options) => Record<string, Texter>
  /** The chatters this plugin lends, by platform ({@link Host.chatters}). */
  chatters?: (host: Host, options: Options) => Record<string, Chatter>
  /** The embedders this plugin lends, by name ({@link Host.embedders}). */
  embedders?: (host: Host, options: Options) => Record<string, Embedding>
  /** The keepers this plugin lends, by name ({@link Host.keepers}). */
  keepers?: (host: Host, options: Options) => Record<string, Keeper>
  /** The graphs this plugin lends rows to be sent to, by the host that keeps
   * them ({@link Host.remotes}). */
  remotes?: (host: Host, options: Options) => Record<string, Remote>
  /** Recipient-scoped sources for correspondence history. */
  correspondence?: (
    host: Host,
    options: Options,
  ) => Record<string, Correspondence>
  /** The readers of a provider's signed notices about the letters it
   * carried, by name, for a host that routes them itself (./lending.ts). */
  notices?: (host: Host, options: Options) => Record<string, Notices>
  /** The readers of a letter a runtime handed its host, by name, for a host
   * that receives one itself (./lending.ts). */
  arrivals?: (host: Host, options: Options) => Record<string, Arrival>
  /** The mail domains this plugin's provider sets up, reads and removes, by
   * name, for a host that gives its people mail at their own domains
   * (./lending.ts). */
  mailDomains?: (host: Host, options: Options) => Record<string, MailDomains>
  /** The payment providers this plugin lends, by name, for a host that takes
   * money itself (./payments.ts). */
  payments?: (host: Host, options: Options) => Record<string, Payments>
  /** The child stacks this plugin's machine runs, by the machine's name, for
   * a meta-stack to reach them (./children.ts). */
  children?: (host: Host, options: Options) => Record<string, Children>
  /** The bell of the workers this plugin's machine runs beside a stack, by the
   * machine's name (./workers.ts). */
  workers?: (host: Host, options: Options) => Record<string, Workers>
  /** who a request is from, or none where these options name nobody to ask */
  authenticate?: (host: Host, options: Options) => Identify | undefined
  /** the commits other hosts make to this store (@yaks/journal's feed), or
   * none where these options keep no feed */
  feed?: (host: Host, options: Options) => Feed | undefined
  /** Whether a store this plugin writes to, configured with `options`, is
   * shaped so that only this plugin reads or writes it correctly from then
   * on. A writing host records it in the store, and a host whose config leaves
   * the plugin out refuses to open the store (./config.ts `meet`). Names of
   * options say it also needs each of those set to true. */
  required?: (options: Options) => boolean | string[]
  /** Why a store cannot open under `options` as it stands, in words for the
   * person opening it, or nothing where it can. Asked of the open database
   * before a host reads or writes its rows. */
  refuses?: (driver: Driver, options: Options) => string | undefined
  /** What the store keeps every version a write replaces with, where this
   * plugin's options ask it to (@yaks/journal's versions). Asked before the
   * store is opened; at most one plugin answers. */
  history?: (options: Options) => History | undefined
}

/** A result from a plugin's meaning index, with an excerpt of its source. */
export type MeaningHit = {
  entity: Eid
  similarity: number
  excerpt: string
}

/** Words → the entities nearest them in meaning, closest first, at most
 * `limit` of them. `within` is a filter line naming the entities a hit must be
 * among; its directives are ignored. A caller asking several searches of the
 * same words embeds them once with `embed`, where the index offers it, and
 * gives each the `vector`. One that shows no excerpt says `excerpts: false`,
 * and the hits' source text is not read. One with little time to wait says
 * `first`, as a read does (@yaks/graph `ReadOpts`). */
export type Meaning = {
  (
    words: string,
    opts?: {
      limit?: number
      within?: string
      vector?: Float32Array
      excerpts?: boolean
      first?: boolean
    },
  ): Promise<MeaningHit[]>
  embed?: (words: string) => Promise<Float32Array | undefined>
}

/** Words → the entities whose indexed text matches them, closest first: what a
 * bare word in a query matches by, for a caller that ranks and reads its own
 * rows ({@link Meaning} ranks by meaning). `within` is a filter line every hit
 * must satisfy; `reader`, whose sight is searched (@yaks/graph `ReadOpts`). */
export type Matching = (
  words: string,
  opts?: { limit?: number; within?: string; reader?: ReadOpts },
) => { entity: Eid }[] | Promise<{ entity: Eid }[]>

/** `<plugin>/tools` — the functions behind its `tool: true` declarations,
 * keyed by tool name.
 *
 * A factory, like every other plugin export, because a tool function needs the
 * same things the others do: a check over a package's own SQL table reaches it
 * through `host.storage` (@yaks/sqlite's storage scan, @yaks/embedding's vector
 * index), and a threshold or a relation name belongs in the config, not the
 * code. What a tool function is handed per call — the graph, the caller, the
 * arguments — still arrives on the tool context.
 *
 * `recovers` is keyed the same way, for the tools that declare
 * `outlasts.recovers`: how a call ended whose runner disappeared, read from
 * the tool's own records, or nothing where they do not say. */
export type ToolsFacet = {
  runs?: (host: Host, options: Options) => Runs
  recovers?: (host: Host, options: Options) => Runs
}

/** `<plugin>/effects` — the code behind effects the composed vocabulary
 * declares (`effect: true`), keyed by the name each is declared under. A mail
 * sender, a process launcher: what an effect acts on is named in this
 * plugin's options. Usually the code is the declaring plugin's own; a plugin
 * may instead handle one another declares, lending what only it has (the
 * machine a transcript's run is given, @yaks/harness). Each effect has one
 * handler, and a declared effect this process gives no code owes no run. */
export type EffectsFacet = {
  effects?: (host: Host, options: Options) => Handlers
}

/** `<plugin>/routes` — the HTTP a plugin adds, and, for the one plugin that
 * hosts them, what answers a request at all.
 *
 * `handler` is exported by at most one plugin per host; it is called last,
 * with the graph open and `host.routes` holding every listed plugin's routes,
 * and what it returns is {@link Host.handler}. @yaks/api is that plugin, so a
 * config naming it serves HTTP and a config leaving it out has a host that
 * answers no request and never asks the others for routes. */
export type RoutesFacet = {
  routes?: (host: Host, options: Options) => Passing[]
  /** a check every request passes before any route answers it; a plugin's
   * word on which requests reach this host at all (@yaks/tunnel's link) */
  filter?: (host: Host, options: Options) => Filter
  /** who a request that came through this plugin's link is from, asked
   * before the graph's own `authenticate` ({@link Host.who}) */
  arrived?: (host: Host, options: Options) => Arrived
  /** the tools a request that came through this plugin's link is offered
   * ({@link Host.offers}) */
  offers?: (host: Host, options: Options) => Offers
  /** what a request that came through this plugin's link is told before a
   * door's own instructions ({@link Host.told}) */
  told?: (host: Host, options: Options) => Told
  handler?: (host: Host, options: Options) => Handler
}

/** One duty that exactly one process at a time runs: the lease name
 * to hold it under, and the work. `run` does at least one pass and then keeps
 * going until the signal aborts — a loop on a timer, or a single pass followed
 * by a wait — so the lease stays this process's for as long as it is up. */
export type Duty = {
  /** the lease name it is held under: the package that owns the work */
  name: string
  run: (signal: AbortSignal) => void | Promise<void>
}

/** `<plugin>/service` — the work this plugin keeps doing while a process
 * serving that plugin's role is up: a timer, a poll, a sweep. It is neither a
 * request nor what a commit owes, which is why neither `routes` nor `effects`
 * could hold it: a scheduled wake coming due, and a mailbox that has to be
 * polled, are things nobody is calling about.
 *
 * It does at least one pass and then keeps going until the signal aborts, so
 * one function serves a process of either shape: a server holds it open for as
 * long as it is up, and a one-shot command hands it a signal that has already
 * aborted and gets the single pass. Of the processes serving that role over
 * one graph, which one is doing it is settled by a lease
 * ({@link Host.duties}). */
export type ServiceFacet = {
  service?: (
    host: Host,
    options: Options,
    signal: AbortSignal,
  ) => void | Promise<void>
}

/** What each subpath a role imports is expected to export. Every field is
 * optional: a plugin exports what it has, and the host uses what it finds. */
export type Facets = {
  vocab: VocabFacet
  graph: GraphFacet
  tools: ToolsFacet
  effects: EffectsFacet
  ui: Contributions
  routes: RoutesFacet
  service: ServiceFacet
}

/** How one of a plugin's subpaths becomes a module. `null` means the package
 * does not export that subpath. Injectable, so a test can assemble a host from
 * modules it wrote inline rather than files on disk. */
export type FacetName = keyof Facets

export type Load<Extra extends object = Record<never, never>> = {
  <F extends keyof (Facets & Extra)>(
    plugin: string,
    facet: F,
  ): Promise<(Facets & Extra)[F] | null>
  /** Import exactly the selected facets in one dependency graph, if supported. */
  together?: (
    requests: readonly (readonly [string, keyof (Facets & Extra)])[],
  ) => Promise<unknown>
}
