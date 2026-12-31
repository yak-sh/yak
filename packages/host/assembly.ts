/** Assemble a graph from role-selected facets and capabilities lent by its host. */
import type {
  Actor,
  Bundle,
  Comp,
  Eid,
  Graph,
  GraphBranches,
  NamedTool,
  Plugin,
  ReadTx,
} from '@yaks/graph'
import { type graph, namesBetween, toolIn, transactionIn } from '@yaks/graph'
import { after, type Clock, groupBy, id } from '@yaks/fp'
import { toolName } from '@yaks/graph/call'
import { admitSchema } from '@yaks/graph/schema'
import { loadTools, type Search, tier } from '@yaks/graph/tools'
import type { Reply, Runner, runner } from '@yaks/tools'
import { type Registry, registry } from '@yaks/tools/registry'
import { CallError } from '@yaks/tools/errors'
import { toolsIn } from '@yaks/vocab/tools'
import { effectsIn } from '@yaks/vocab'
import type { VocabDoc } from '@yaks/vocab'
import type { Effects, Handlers, Rank } from '@yaks/effects'
import {
  answering as operationHandler,
  type Operation,
} from '@yaks/effects/invocation'
import type { Driver, Extension, History, Stmt } from '@yaks/sql'
import { gather } from '@yaks/ui/contributions'
import type {
  Arrived,
  Filter,
  Handler,
  Identify,
  Offers,
  Passing,
  Told,
} from '@yaks/api'
import type { Feed, Host, Role, View } from './mod.ts'
import {
  type Config,
  type Configured,
  configured,
  includesFacet,
  type Options,
  used,
} from './config.ts'
import type { Duty, FacetName, Load, Meaning } from './facets.ts'
import { type Composition, compositionAnatomy } from './anatomy.ts'
import { common, ROLES } from './roles.ts'
import {
  type Taken,
  taking,
  type Words,
  wordsOf,
  type WordsOpts,
} from './words.ts'
import { entered } from './documents.ts'
import { lending } from './lending.ts'
import { released } from './released.ts'
import { away, bell, roster } from './workers.ts'

/** The parts built from facets, rather than lent by a concrete host. */
type Built =
  | 'anatomy'
  | 'observe'
  | 'config'
  | 'roles'
  | 'vocab'
  | 'derived'
  | 'storage'
  | 'graph'
  | 'fx'
  | 'ui'
  | 'who'
  | 'feed'
  | 'handler'
  | 'routes'
  | 'filters'
  | 'tools'
  | 'registry'
  | 'over'
  | 'search'
  | 'reply'
  | 'runner'
  | 'defer'

/** Storage and runtime capabilities; the assembly owns neither their IO nor lifetime. */
export type Binding = {
  host: Omit<Host, Built>
  storage: (
    host: Host,
    extend: Extension[],
    words: Words,
    history?: History,
  ) => Host['storage']
  effects: (host: Host, disabled: string[]) => Effects
  /** The concrete host's implementations of callable effects. */
  operations?: (host: Host) => Record<string, Operation>
  /** Host clause compilers follow the plugins' compilers. */
  extend?: (host: Host) => Extension[]
  /** Construct the graph with any additional hooks and options the host owns. */
  graph?: typeof graph
  /** The branches of the host's store, each with the graph its own host
   * composes over it (@yaks/graph `GraphBranches`), asked once the store is
   * bound. */
  branches?: (host: Host) => GraphBranches | undefined
  /** Suppress the assembled plugins' post-commit effects on a branch.
   * Observers attached to the bound graph can still see its commits. */
  unobserved?: boolean
  /** Workers and plugin capabilities this binding lends to its effect queue. */
  staffing?: (worker: string, plugin: string) => boolean
  /** Bring the store to its composed schema, given the statements the graph
   * plugins need beside the store's own, after extensions have bound and
   * before graph plugins are asked. A reader leaves it out. */
  schema?: (host: Host, stmts: Stmt[]) => void
  /** The host's graph-dependent capabilities, before effect and tool factories. */
  ready?: (host: Host) => void
  /** Combine the host's text index with its meaning index, where it has one
   * ({@link Host.meaning}). */
  search?: (host: Host) => Search | undefined
  /** Operations supplied by the concrete host beside graph and plugin tools. */
  tools?: {
    package: string
    offer: (host: Host) => NamedTool[]
    /** What the offer is made from: the registry and its runner are made
     * again when it moves. */
    revision?: () => unknown
    /** Whether the graph's generic tools are offered beside it (they are by
     * default). A host whose callers reach the graph through doors of its own
     * offers only its own and its plugins'. */
    generic?: boolean
  }
  /** How the host's runner runs calls, beside what the assembly gives it:
   * the graph its records are written through, where that is not the host's
   * (a store whose door guards what it is sent records calls as itself),
   * which calls are its to run, and where its failures go. */
  calls?: (host: Host) => {
    records?: Graph
    takes?: (call: Bundle) => boolean
    report?: (error: unknown, call: Bundle, tool?: string) => unknown
    /** Whom the runner's claims name, where the host is nobody's process:
     * an object's incarnation (default this host's actor). */
    owner?: string
    /** Whether a call's holder is over (default {@link Host.gone}): what lets
     * a claim a dead holder left `running` be taken again. */
    gone?: (holder: string) => boolean | Promise<boolean>
  }
  /** Words composed for the bound store, when its value readers differ. */
  words?: Words
  actor?: Actor | null
  process?: Comp
  readOnly?: boolean
  /** The clock the host keeps: its graph's and its runner's (default each
   * one's own). */
  clock?: Clock
  /** Per-host capabilities added to a configured occurrence's options. */
  options?: (plugin: string, options: Options) => Options
  /** Loading and binding evidence belongs to this host, never the shared plan. */
  observed?: Composition
}
export type Assembly = {
  words: Words
  /** Recompose this vocabulary with the concrete store’s value readers. */
  reading: (opts: WordsOpts) => Words
  /** The plugins whose graph facet says, under its options, that a store this
   * host writes requires it (GraphFacet `required`): what a writing host
   * records in the store beside its schema. */
  required: string[]
  /** Why the store in this database cannot open under this config, by the
   * first plugin to say so (GraphFacet `refuses`). */
  refuses: (driver: Driver) => string | undefined
  /** Bind the loaded facets to the host's capabilities. Services are returned for its scheduler. */
  bind: (binding: Binding) => {
    host: Host
    services: Duty[]
    /** Interrupt calls already admitted by this host, without constructing a runner. */
    interrupt: (why: string) => Promise<Bundle[]>
    /** Await after draining admitted work, before closing graph or reporter. */
    close: () => Promise<void>
  }
}
export type AssemblyOpts = {
  /** Read factories admit no imperative work; loaded before binding. */
  readOnly?: boolean
  /** Resolved plugin options, when the concrete host has a vault. */
  plugins?: Configured[]
  /** Already-loaded vocabulary, shared with the concrete host's schema plan. */
  words?: Words
  /** The graph's own vocabulary. Its component declarations shadow plugins. */
  docs?: VocabDoc[]
  observed?: Composition
  part?: (name: string) => void
}
// At most one plugin may name the caller; two would mean the answer depends on
// import order, which is not an answer. A plugin whose options give it nobody
// to ask answers none. Whoever it is, this PROCESS is the fallback: a request
// no plugin claimed is this machine's own writing, not nobody's.
let doorman = (
  graphs: Taken<'graph'>,
  host: Host,
  self: Actor | null,
): Identify => {
  let asks = graphs.flatMap(([r, options]) =>
    r.authenticate?.(host, options ?? {}) ?? []
  )
  if (asks.length > 1) {
    throw new CallError(
      'config',
      `${asks.length} plugins authenticate — a door has one`,
    )
  }
  let [ask] = asks
  return ask
    ? async (request, message) => (await ask(request, message)) ?? self
    : () => self
}

// A plugin's `./effects` handling a name no vocabulary declares: code that
// would never run, since nothing owes it.
let undeclared = (plugin: string, name: string) =>
  new CallError('config', `${plugin} handles ${name}, which nothing declares`)

// Two plugins' `./effects` handling one name: a run is done once, by one.
let twice = (name: string, plugins: string[]) =>
  new CallError('config', `${name} is handled by both ${plugins.join(' and ')}`)

let withoutEffects = (plugin: Plugin): Plugin => {
  let { effect: _, ...hooks } = plugin.hooks ?? {}
  return {
    ...plugin,
    hooks,
    rules: plugin.rules?.filter((rule) => rule.phase != 'effect'),
  }
}

/** The role-selected modules, loaded before a host opens its transaction. */
export type Prepared = {
  vocab: Taken<'vocab'>
  graph: Taken<'graph'>
  effects: Taken<'effects'>
  routes: Taken<'routes'>
  ui: Taken<'ui'>
  service: Taken<'service'>
  factories: { graph: typeof graph; runner: typeof runner }
}

/** Import only the facets a host serves; binding the result performs no imports. */
export let prepare = async (
  config: Config,
  roles: readonly Role[],
  load: Load,
  opts: AssemblyOpts = {},
): Promise<Prepared> => {
  if (!roles.includes('graph')) {
    throw new CallError(
      'config',
      'a host opens a graph — its roles include graph',
    )
  }
  let plugins = opts.plugins ?? configured(config)
  let services = roles.filter((r) => !common(r))
  for (let r of services) {
    if (!plugins.some(([p]) => p == r)) {
      throw new CallError(
        'config',
        `no plugin ${r} in this config serves that role`,
      )
    }
  }
  let observed = opts.observed
  // An effect a worker runs has no code here.
  let selected = (plugin: string, name: FacetName) =>
    includesFacet(config, plugin, name) &&
    (name != 'effects' || !away(config, plugin))
  let observedLoad: Load = async (plugin, name) => {
    observed?.attempted(plugin, name)
    let loaded = await load(plugin, name)
    observed?.loaded(plugin, name, loaded !== null)
    return loaded
  }
  let take = <F extends FacetName>(role: Role, name: F): Promise<Taken<F>> =>
    roles.includes(role)
      ? taking(
        plugins.filter(([plugin]) => selected(plugin, name)),
        name,
        observedLoad,
      )
      : Promise.resolve([])
  opts.part?.('facets')
  await load.together?.(plugins.flatMap((entry) => {
    let [plugin, , , facets] = entry
    return (
      [
        'vocab' as const,
        'graph' as const,
        ...roles.includes('effects') ? ['effects'] as const : [],
        ...roles.includes('web') ? ['routes', 'ui'] as const : [],
        ...services.includes(plugin) ? ['service'] as const : [],
      ].filter((name) =>
        (facets === undefined || facets.includes(name)) &&
        selected(plugin, name)
      ).map((
        name,
      ) => [plugin, name] as const)
    )
  }))
  let [vocab, graph, effects, routes, ui, service, factories] = await Promise
    .all([
      take('graph', 'vocab'),
      take('graph', 'graph'),
      take('effects', 'effects'),
      take('web', 'routes'),
      take('web', 'ui'),
      taking(
        plugins.filter(([p]) => services.includes(p)),
        'service',
        observedLoad,
      ),
      opts.readOnly
        ? Promise.all([import('@yaks/graph/read'), import('@yaks/tools/read')])
          .then(([g, t]) => ({ graph: g.graph, runner: t.reader }))
        : Promise.all([import('@yaks/graph'), import('@yaks/tools')]).then((
          [g, t],
        ) => ({ graph: g.graph, runner: t.runner })),
    ])
  return { vocab, graph, effects, routes, ui, service, factories }
}

/** Pure assembly of imported facets; its binding runs inside the host's transaction. */
export let assemble = (
  config: Config,
  roles: readonly Role[],
  load: Load,
  prepared: Prepared,
  opts: AssemblyOpts = {},
): Assembly => {
  let plugins = opts.plugins ?? configured(config)
  let part = opts.part
  let modules = <F extends FacetName>(name: F): Taken<F> => {
    let loaded = prepared[name as keyof Prepared] as Taken<F>
    // Each configured occurrence keeps its own options, including repeated
    // selections of one package. Facets may be absent, so module positions
    // alone cannot identify their configured entries.
    let key = (plugin: string, names?: string[], facets?: FacetName[]) =>
      JSON.stringify([
        plugin,
        names && [...new Set(names)].sort(),
        facets && [...new Set(facets)].sort(),
      ])
    let options = groupBy(
      plugins,
      ([plugin, , names, facets]) => key(plugin, names, facets),
    )
    return loaded.map(([mod, original, plugin, names, facets]) => {
      let entry = options.get(key(plugin, names, facets))?.shift()
      return [mod, entry?.[1] ?? original, plugin, names, facets]
    })
  }
  let vocabs = modules('vocab')
  let imported = {
    graph: modules('graph'),
    effects: roles.includes('effects') ? modules('effects') : [],
    routes: roles.includes('web') ? modules('routes') : [],
    ui: roles.includes('web') ? modules('ui') : [],
    service: modules('service'),
  }
  part?.('vocabulary')
  let words = opts.words ?? wordsOf(vocabs, opts.docs)
  let { docs } = words
  let contributions = vocabs.map(([v, options, plugin, names, facets]) => {
    let docs = entered(v, names, plugin)
    return { docs, options, plugin, facets, effects: effectsIn(docs) }
  })
  let declared = new Set(effectsIn(docs).map((e) => e.name))
  let brought = new Set(
    contributions.flatMap((c) => c.effects.map((e) => e.name)),
  )
  let workers = roster(
    config,
    contributions,
    [...declared].filter((name) => !brought.has(name)).map((name) => ({
      name,
    })),
  )
  let elsewhere = new Set(Object.values(workers).flat())
  let original = new Set(
    vocabs.flatMap(([v]) =>
      effectsIn([...v.docs ?? [], ...v.named ?? []]).map((e) => e.name)
    ),
  )
  let omissions = imported.effects.map(([, options, plugin, names]) => {
    let vocabulary = vocabs.find(([, o, p, n]) =>
      p == plugin && o === options && n === names
    )
    return new Set(
      names === undefined ? [] : effectsIn([
        ...vocabulary?.[0].docs ?? [],
        ...vocabulary?.[0].named ?? [],
      ])
        .filter((e) => !names.includes(e.name)).map((e) => e.name),
    )
  })

  let required = [
    ...new Set(
      imported.graph.flatMap(([r, options, plugin]) => {
        let needs = r.required?.(options)
        if (!needs) return []
        return needs === true
          ? [plugin]
          : [plugin, ...needs.map((option) => `${plugin}#${option}`)]
      }),
    ),
  ]

  return {
    words,
    reading: (choice) => wordsOf(vocabs, opts.docs, choice),
    required,
    refuses: (driver) => {
      for (let [r, options] of imported.graph) {
        let why = r.refuses?.(driver, options)
        if (why) return why
      }
    },
    bind: (binding) => {
      let boundWords = binding.words ?? words
      let { vocab } = boundWords
      let releases: (() => void | Promise<void>)[] = []
      let closing: Promise<void> | undefined
      let observed = binding.observed ?? opts.observed ?? compositionAnatomy(
        plugins.map(([name, , , facets]) => ({ name, facets })),
        roles,
        ROLES,
      )
      let observedLoad: Load = async (plugin, name) => {
        observed.attempted(plugin, name)
        let loaded = await load(plugin, name)
        observed.loaded(plugin, name, loaded !== null)
        return loaded
      }
      let boundOptions = new Map<Options, Map<string, Options>>()
      let optionsOf = (plugin: string, options: Options): Options => {
        if (!binding.options) return options
        let by = boundOptions.get(options)
        if (!by) boundOptions.set(options, by = new Map())
        let bound = by.get(plugin)
        if (!bound) by.set(plugin, bound = binding.options(plugin, options))
        return bound
      }
      let bound = <F extends FacetName>(
        name: F,
        loaded: Taken<F>,
      ): Taken<F> => {
        for (let [plugin, , , facets] of plugins) {
          if (!includesFacet(config, plugin, name)) continue
          if (facets !== undefined && !facets.includes(name)) continue
          observed.attempted(plugin, name)
          observed.loaded(plugin, name, loaded.some(([, , p]) => p == plugin))
        }
        return loaded.map((
          [mod, options, plugin, names, facets],
        ) => [mod, optionsOf(plugin, options), plugin, names, facets])
      }
      let graphs = bound('graph', imported.graph)
      let watched = roles.includes('effects')
        ? bound('effects', imported.effects)
        : []
      let served = roles.includes('web') ? bound('routes', imported.routes) : []
      let dressed = roles.includes('web') ? bound('ui', imported.ui) : []
      let running = bound('service', imported.service)
      bound('vocab', vocabs)
      part?.('anatomy')
      observed.declarations(docs, vocab)
      let { host: lent, actor: self, process, readOnly, clock } = binding
      let g: Graph | undefined
      let store: Host['storage'] | undefined
      let watching: Effects | undefined
      let answering: Handler | undefined
      let paths: Passing[] = []
      let filters: Filter[] = []
      let arrivals: Arrived[] = []
      let offering: Offers[] = []
      let telling: Told[] = []
      let made: Registry | undefined
      let ranked: Search | undefined
      let meant: Meaning | undefined = lent.meaning
      let preloading: (() => Promise<void>) | undefined
      let replying: Reply | undefined
      let calls: Runner | undefined
      // What the binding's tools were made from, when they were made: one
      // that moved makes the registry and its runner again.
      let revised: unknown
      let current = () => {
        let at = binding.tools?.revision?.()
        if (at === revised) return
        revised = at
        made = calls = undefined
      }
      let makeTools: ((view?: View) => Registry) | undefined
      let makeRunner: (() => Runner) | undefined
      let toolPart = part
      let host: Host = {
        load: <M>(plugin: string, name: string) =>
          load(plugin, name as FacetName) as Promise<M | null>,
        ...lent,
        defer: (release) => void releases.push(release),
        config,
        configuredPlugins: () =>
          plugins.map(([use, options, words, facets]) => ({
            use,
            with: options,
            words,
            facets,
          })),
        roles,
        get vocab() {
          return g?.vocab ?? vocab
        },
        derived: boundWords.derived,
        anatomy: () => {
          if (makeTools) host.tools
          return observed.read()
        },
        observe: observed.observe,
        ui: gather(dressed.map(([facet]) => facet)),
        // A link's word on a request settles who it is from: nobody through a
        // link is this process's own writing, as nobody anywhere else is.
        // Only a request has a link to arrive by: a command line has none.
        who: (request, message) =>
          arrivals.length && 'url' in request
            ? (async () => {
              for (let from of arrivals) {
                let actor = await from(request as Request)
                if (actor !== undefined) return actor ?? self ?? null
              }
              return authenticate(request, message)
            })()
            : authenticate(request, message),
        offers: (request) => {
          for (let narrowed of offering) {
            let tools = narrowed(request)
            if (tools) return tools
          }
        },
        // A link that fails to say what a request is told tells it nothing and
        // is reported: what a door is told first never costs it its answer.
        told: async (request) => {
          for (let tell of telling) {
            let said = await (async () => await tell(request))().catch(
              (error) =>
                void host.report?.(error, {
                  during: {
                    request: new URL(request.url).pathname,
                    process: host.me,
                  },
                }),
            )
            if (said !== undefined) return said
          }
        },
        // Present only when a plugin's options keep one: a host without it polls its
        // store's revision instead (@yaks/api routes), so another process's
        // commits still reach its subscriptions.
        get feed(): Feed | undefined {
          let feeds = graphs.flatMap(([r, options]) =>
            r.feed?.(host, options) ?? []
          )
          return feeds.length
            ? (each, from) => {
              let stops = feeds.map((feed) => feed(each, from))
              return () => stops.forEach((stop) => stop())
            }
            : undefined
        },
        get storage() {
          if (!store) throw new Error('the store is not open yet')
          return g?.storage ?? store
        },
        get graph() {
          if (!g) throw new Error('the graph is not open yet')
          return g
        },
        get fx() {
          if (!watching) throw new Error('the effects are not built yet')
          return watching
        },
        get tools() {
          return host.registry.list()
        },
        get registry() {
          if (!makeTools) throw new Error('the tools are not built yet')
          current()
          return made ??= makeTools()
        },
        over: (view) => {
          if (!makeTools) throw new Error('the tools are not built yet')
          return makeTools(view)
        },
        get runner() {
          if (!makeRunner) throw new Error('the tool runner is not built yet')
          current()
          return calls ??= makeRunner()
        },
        get handler() {
          return answering
        },
        get routes() {
          return paths
        },
        get filters() {
          return filters
        },
        get search() {
          return ranked
        },
        get meaning() {
          return meant
        },
        get preload() {
          return preloading
        },
        get reply() {
          return replying
        },
      }
      let forPackage = (label: string): Host => {
        let ns = { label }
        if (vocab.in(ns) === vocab) return host
        return Object.create(host, {
          vocab: { get: () => (g?.vocab ?? vocab).in(ns) },
          graph: { get: () => host.graph.in(ns) },
        })
      }
      for (let [ui, , plugin] of dressed) {
        observed.observe({
          package: plugin,
          facet: 'ui',
          loaded: true,
          bound: true,
          value: ui,
        })
      }
      let authenticate = config.authenticate === false
        ? () => self ?? null
        : doorman(graphs, host, self ?? null)
      let senders = lending(graphs, host, 'senders', lent.senders)
      if (senders) host.senders = senders
      let texters = lending(graphs, host, 'texters', lent.texters)
      if (texters) host.texters = texters
      let chatters = lending(graphs, host, 'chatters', lent.chatters)
      if (chatters) host.chatters = chatters
      let embedders = lending(graphs, host, 'embedders', lent.embedders)
      if (embedders) host.embedders = embedders
      let keepers = lending(graphs, host, 'keepers', lent.keepers)
      if (keepers) host.keepers = keepers
      let remotes = lending(graphs, host, 'remotes', lent.remotes)
      if (remotes) host.remotes = remotes
      let correspondence = lending(
        graphs,
        host,
        'correspondence',
        lent.correspondence,
      )
      if (correspondence) host.correspondence = correspondence
      let children = lending(graphs, host, 'children', lent.children)
      if (children) host.children = children
      let bells = lending(graphs, host, 'workers', lent.workers)
      if (bells) host.workers = bells
      part?.('storage')
      let extend: Extension[] = []
      let history = graphs.map(([r, options]) => r.history?.(options))
        .find((h) => h)
      store = binding.storage(host, extend, boundWords, history)
      part?.('extensions')
      extend.push(
        ...graphs.flatMap(([r, options]) => r.extend?.(host, options) ?? []),
      )
      extend.push(...binding.extend?.(host) ?? [])
      part?.('schema')
      binding.schema?.(
        host,
        graphs.flatMap(([r, options]) => r.schema?.(host, options) ?? []),
      )
      part?.('effects')
      let staff = binding.staffing
        ? roster({
          ...config,
          workers: Object.fromEntries(
            Object.entries(config.workers ?? {})
              .map(([name, worker]) => [name, {
                ...worker,
                plugins: worker.plugins.filter((plug) =>
                  binding.staffing!(name, used(plug))
                ),
              }]),
          ),
        }, contributions)
        : workers
      let fx = watching = binding.effects(
        host,
        contributions.flatMap(({ effects, options, plugin }) =>
          effects.filter((e) =>
            e.option && !set(optionsOf(plugin, options)[e.option])
          )
            .map((e) => e.name)
        ),
      )
      part?.('plugins')
      let onGraph = binding.unobserved ? withoutEffects : id
      let contributed = graphs.flatMap(([r, options, plugin]) => {
        // Vocabulary facets and graph-owned documents are the declarations.
        // A graph plugin's legacy document must not reintroduce words or rules
        // that selection omitted, or that the graph's own declarations shadow.
        let made = (r.plugins?.(forPackage(plugin), options) ?? []).map((p) =>
          onGraph({
            ...p,
            vocab: [],
            namespace: { label: plugin },
          })
        )
        observed.graph(plugin, made)
        return made
      })
      let effectPlugin = binding.staffing ? fx : onGraph(fx)
      let schemas = admitSchema(vocab)
      observed.graph('@yaks/effects', [effectPlugin])
      // A numbered entity is printed as an id a person types back (`T-7`), and a
      // graph that reads none back takes `T-7` for an eid and mints an entity of
      // that name. So a config that numbers entities names a plugin that
      // resolves them.
      let graphing = roles.includes('graph')
      if (config.numbers && graphing && !contributed.some((p) => p.address)) {
        throw new CallError(
          'config',
          '`numbers` prints ids like T-7, and no plugin in this config reads ' +
            'one back — add @yaks/id to plugins',
        )
      }
      part?.('graph')
      let branching = binding.branches?.(host)
      g = (binding.graph ?? prepared.factories.graph)({
        storage: host.storage,
        vocab,
        // A write no request attributed is the host's own: its rules, its
        // effects, its start-up passes and the bulk loads it is handed are all
        // stored attributed to this process.
        ...(self ? { actor: self } : {}),
        ...clock ? { clock } : {},
        // The schemas and numeric bounds the words opt into are checked last,
        // so no write hook rewrites a checked value.
        plugins: [
          ...contributed,
          effectPlugin,
          ...readOnly ? [] : [schemas],
        ],
        ...lent.reader ? { reader: lent.reader } : {},
        ...branching ? { branches: branching } : {},
      })
      binding.ready?.(host)
      part?.('bindings')
      observed.graphed()
      let effecting = roles.includes('effects')
      observed.effects(new Map(), effecting)
      if (effecting) {
        let code: Handlers = {}
        let by = new Map<string, string>()
        for (let [i, [mod, options, plugin]] of watched.entries()) {
          let omitted = omissions[i]
          for (
            let [name, run] of Object.entries(
              mod.effects?.(forPackage(plugin), options) ?? {},
            )
          ) {
            if (elsewhere.has(name)) continue
            // A selected-out declaration is intentionally absent, even where
            // another plugin lends its handler. An unknown name is still a typo.
            if (
              omitted.has(name) || !declared.has(name) && original.has(name)
            ) {
              continue
            }
            if (!declared.has(name)) throw undeclared(plugin, name)
            if (by.has(name)) throw twice(name, [by.get(name)!, plugin])
            by.set(name, plugin)
            let bound: Handlers[string] = (event, tx, write, attempt) => {
              let local = host.graph.in({ label: plugin })
              let names = namesBetween(g!.vocab, local.vocab)
              let inward = namesBetween(local.vocab, g!.vocab)
              let read = (tx: ReadTx) =>
                transactionIn(tx, g!.vocab, local.vocab)
              let name = names.comp(event.name)
              return run(
                {
                  ...event,
                  name,
                  touched: event.touched?.map(names.comp),
                  before: event.before && names.read([event.before])[0],
                  comp: event.comp && names.read([{
                    entity: event.entity,
                    [event.name]: event.comp,
                  }])[0][name] as Comp,
                },
                read(tx),
                (bs, expand) =>
                  after(
                    write(
                      inward.write(bs),
                      expand && ((tx) => after(expand(read(tx)), inward.write)),
                    ),
                    names.read,
                  ),
                attempt,
              )
            }
            // A queue's rank reads the plugin's own names, as its code does.
            let own = (run as { rank?: Rank }).rank
            let rank: Rank | undefined = own && ((runs, tx) => {
              let local = host.graph.in({ label: plugin }).vocab
              return own(
                namesBetween(g!.vocab, local).read(runs),
                transactionIn(tx, g!.vocab, local),
              )
            })
            // The concrete host uses annotations such as maintenance to
            // distinguish housekeeping from app activity.
            code[name] = Object.assign(bound, run, rank ? { rank } : {})
          }
        }
        let operations = new Set(
          effectsIn(vocab.docs).filter((e) => e.call).map((e) => e.name),
        )
        for (
          let [name, run] of Object.entries(binding.operations?.(host) ?? {})
        ) {
          if (!operations.has(name) || elsewhere.has(name)) continue
          if (by.has(name)) throw twice('host', [by.get(name)!, name])
          code[name] = operationHandler(name, run)
          by.set(name, 'host')
        }
        fx.handle(code)
        observed.effects(by, true)
      }
      // A process that runs no effects still rings the workers its machine lends
      // for what its commits owe. A branch rings only those lent it (`staffing`).
      if (
        Object.values(staff).some((names) => names.length) &&
        (!binding.unobserved || binding.staffing) && (effecting || host.workers)
      ) {
        let { ring } = bell(host.workers)
        let { kind, name, about } = host.stack ?? { kind: '', name: '' }
        fx.hire({
          workers: staff,
          realtime: Object.keys(staff)
            .filter((name) => config.workers?.[name].realtime),
          ring: (worker) => ring(worker, kind, name, about?.()),
          graph: () => host.graph,
          signal: host.stopping,
        })
      }
      part?.('search')
      // One meaning index: the one a plugin offers, or the one the host lends.
      let meanings = [
        ...(meant ? [meant] : []),
        ...graphs.flatMap(([r, options]) =>
          r.meaning ? [r.meaning(host, options)] : []
        ),
      ]
      if (meanings.length > 1) {
        throw new CallError(
          'config',
          'more than one meaning index answers search',
        )
      }
      // A host with a reader searches through it too, where it searches at all.
      // Words are still embedded here, so searches the reader runs on separate
      // threads can share one vector.
      let own = meanings.at(0), read = lent.reader?.meaning
      meant = own && read
        ? Object.assign(
          (...asked: Parameters<Meaning>) => read(...asked),
          { embed: own.embed },
        )
        : own
      let loads = graphs.flatMap(([r, options]) =>
        r.preload ? [r.preload(host, options)] : []
      )
      if (loads.length) {
        preloading = async () => {
          for (let load of loads) await load()
        }
      }
      ranked = binding.search?.(host)
      ranked = ranked && (lent.reader?.search ?? ranked)
      // The generic tools belong to this graph, not to any transport: they are
      // declared in @yaks/graph's own vocabulary and implemented there, and a
      // host has a graph whether or not anything is listening. So the tier is
      // assembled here beside the plugins' own, in the form the vocabulary
      // declares, and a transport that needs them in its own form restates them
      // (@yaks/mcp `core`).
      //
      // A plugin's own tools are listed from its vocabulary and run by its
      // `./tools`, imported the first time one of them is called.
      makeTools = (view?: View) => {
        // What a view's tools are made over is the view alone: nothing of
        // this host's own ranking reaches past its sight.
        let search = view ? view.search : ranked
        let viewed = (at: Host): Host =>
          view
            ? Object.create(at, {
              graph: { get: () => view.graph },
              search: { value: view.search },
              meaning: { value: view.meaning },
              matches: { value: undefined },
              reader: { value: undefined },
            })
            : at
        if (!view) toolPart?.('tools')
        let sources = new Map<string, NamedTool[]>()
        if (binding.tools?.generic !== false) {
          let generic = tier({ search, keywords: vocab.keywords })
          if (!view) observed.tier(generic)
          sources.set('@yaks/graph', generic)
        }
        if (binding.tools && !view) {
          let own = binding.tools.offer(host)
          observed.tier(own, binding.tools.package)
          sources.set(binding.tools.package, own)
        }
        for (let { docs, options, plugin, facets } of contributions) {
          if (facets !== undefined && !facets.includes('tools')) continue
          let lent = () => ({
            ...optionsOf(plugin, options),
            ...view?.with?.[plugin],
          })
          let tools = loadTools(docs, async () => {
            let code = await observedLoad(plugin, 'tools')
            let runs = code?.runs?.(viewed(forPackage(plugin)), lent()) ?? {}
            let declarations = toolsIn(docs)
            let names = declarations.map((d) => d.name ?? toolName(d))
            let joined = declarations.filter((d) =>
              typeof (runs[d.name ?? toolName(d)] ??
                runs[[d.noun, d.verb].filter(Boolean).join('_')]) ==
                'function'
            ).map((d) => d.name ?? toolName(d))
            // loadTools joins the whole module; a missing run rejects that join.
            if (!view) {
              observed.runs(
                plugin,
                joined,
                joined.length == names.length ? joined : [],
              )
            }
            return runs
          }, async () => {
            let code = await observedLoad(plugin, 'tools')
            return code?.recovers?.(viewed(forPackage(plugin)), lent()) ?? {}
          }).map((tool) => ({ ...tool, ...toolIn(tool, plugin) }))
          sources.set(plugin, [...sources.get(plugin) ?? [], ...tools])
        }
        return registry([...sources].map(([name, tools]) => ({ name, tools })))
      }
      let replies = graphs.flatMap(([r, options]) =>
        r.reply ? [r.reply(host, options)] : []
      )
      replying = replies.length
        ? async (call, answer, wrote) =>
          (await Promise.all(replies.map((r) => r(call, answer, wrote)))).flat()
        : undefined
      // The one tool runner over this graph. A caller runs a tool and the runner
      // records the request and the result as it goes; what the two effects
      // @yaks/tools declares add, in a process serving `effects`, is the calls
      // nobody is waiting on — one written through `/apply`, or one whose
      // scheduled wake has now fired. A call this graph has no tool for is left
      // alone for whoever does have it. The `tool` rows a call points at are
      // written on the first call and at start-up, never while assembling: a
      // one-shot command opens a host to ask one question and should not write
      // just to say hello.
      makeRunner = () => {
        toolPart?.('runner')
        let own = binding.calls?.(host) ?? {}
        return prepared.factories.runner(own.records ?? g!, {
          // Tools read and write the host's graph, whatever records the calls.
          ...own.records ? { host: g! } : {},
          ...own.takes ? { takes: own.takes } : {},
          // Built by the first call that asks for a tool: effects need the
          // runner as the graph opens, and most openings run no tool.
          tools: () => host.registry,
          // This host owns the calls it claims, so the start-up pass re-runs its
          // own interrupted calls and leaves alone another runner's, or those an
          // imported transcript recorded as already run.
          // The owner is this process's own row, which whoever closes for it
          // after it dies looks its claims up by ({@link Host.end}).
          ...(own.owner ?? self
            ? { owner: (own.owner ?? self!.by ?? host.me) as Eid }
            : {}),
          // A claim whose holder ended without answering is free again, so no
          // call is left `running` by a process or an object that died.
          gone: own.gone ?? host.gone,
          // This process, on every call it runs, for a tool that acts on the
          // machine rather than the graph: `yak land` fast-forwards the checkout
          // the person typed in, because the tool runs in the same process that
          // read the command line (local.ts). A host answering HTTP reports its
          // own, which is the accurate answer — a call arriving over HTTP acts on
          // the machine that received it.
          ...process ? { process } : {},
          ...clock ? { clock } : {},
          report: own.report ??
            ((error, call, tool) =>
              readOnly ? console.error(error) : host.report?.(error, {
                actor: call.$actor ?? self ?? undefined,
                during: {
                  entity: call.entity.eid,
                  kind: 'call',
                  process: host.me,
                },
                tags: { tool },
              })),
          ...replying ? { reply: replying } : {},
        })
      }
      // A graph-only caller can read and write without paying to build tools
      // it never asks for. Effects need the runner now to register owed calls;
      // every other caller reaches the same construction through Host.
      if (effecting) {
        let run = host.runner
        // The runner standing when the run is due: one the binding's tools
        // moved since is made again.
        let due: Handlers[string] = (e, _tx, _write, attempt) =>
          host.runner.due(e.entity.eid, { defer: attempt?.defer })
        fx.handle(
          Object.fromEntries(
            run.rules.filter((r) =>
              declared.has(r.rule.name) && !elsewhere.has(r.rule.name)
            ).map((
              r,
            ) => [r.rule.name, due]),
          ),
        )
        observed.due(run.rules.map((r) => r.rule.name))
      }
      // Which listed plugin hosts the routes — turns them into the one handler
      // this host answers with (@yaks/api). Two would be two answers to one
      // request, which is not an answer. None means nothing here serves HTTP, so
      // the other plugins are never asked for routes: a facet whose whole
      // purpose is a listener that does not exist is a facet this host ignores.
      // `served` is empty in a process that does not serve `web`.
      let hosts = served.filter(([r]) => r.handler)
      if (hosts.length > 1) {
        throw new CallError(
          'config',
          `${hosts.length} plugins host routes — a host has one`,
        )
      }
      let [mod, options] = hosts[0] ?? []
      if (mod?.handler) {
        paths = served.flatMap(([r, o, plugin]) => {
          let made = r.routes?.(host, o) ?? []
          observed.routes(plugin, made)
          return made
        })
        filters = served.flatMap(([r, o]) =>
          r.filter ? [r.filter(host, o)] : []
        )
        arrivals = served.flatMap(([r, o]) =>
          r.arrived ? [r.arrived(host, o)] : []
        )
        offering = served.flatMap(([r, o]) =>
          r.offers ? [r.offers(host, o)] : []
        )
        telling = served.flatMap(([r, o]) => r.told ? [r.told(host, o)] : [])
        answering = mod.handler(host, options ?? {})
        observed.binding(hosts[0][2], 'routes')
      }
      let duties: Duty[] = running.map(([mod, options, plugin]): Duty => {
        observed.binding(plugin, 'service')
        return {
          name: plugin,
          run: (signal) => mod.service!(host, options, signal),
        }
      })
      // Deferred capabilities run after composition's timing spans have ended.
      toolPart = undefined
      return {
        host,
        services: duties,
        interrupt: async (why) => await calls?.interrupt(why) ?? [],
        close: () => closing ??= released(releases),
      }
    },
  }
}

// An effect's `option` is on when its plugin's config sets it: true, a list
// that names something to work on, or an object that configures it.
let set = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : v === true || !!v && typeof v == 'object'

/** Load only the roles served, then assemble once the host can lend storage. */
export let assembly = async (
  config: Config,
  roles: readonly Role[],
  load: Load,
  opts: AssemblyOpts = {},
): Promise<Assembly> =>
  assemble(config, roles, load, await prepare(config, roles, load, opts), opts)
