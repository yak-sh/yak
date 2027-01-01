import { statements } from '@yaks/sqlite/statements'
import { unit } from '@yaks/sqlite/unit'
import { freshFetch } from '@yaks/process/http'
import * as process from '@yaks/process/system'
import * as disk from '@yaks/file/io'
import { getStarts } from './get_starts.ts'
import { workspaceCapabilities } from './workspaces.ts'
import { resolveHome } from './machines.ts'
import { sandboxCapabilities, sandboxSecrets } from './sandboxes.ts'
import { trackerOptions } from './tracker.ts'
/**
 * The graph a config file names, opened by a process for the roles it serves.
 *
 * A plugin says what it contributes, one facet per subpath: the components and
 * tools it declares (`@yaks/mail/vocab`), what it adds to a graph (`/graph`), the
 * functions behind its tools (`/tools`), what runs after a commit
 * (`/effects`), the work it keeps doing while a process is up (`/service`), the
 * HTTP it adds (`/routes`), its terminal controls (`/cli`), and how its
 * entities are drawn (`/views`, `/tui`) and dressed (`/ui`, their kits, UX kits, themes and skins).
 * It never says where any of that runs. A process serves roles, and imports
 * only the facets of the roles it serves:
 *
 * ```
 * graph       vocab, graph, tools   open the file, admit writes, run tool calls
 * web         routes, ui            the HTTP a listener answers with
 * effects     effects               the code behind the effects a commit owes
 * @yaks/mail  that plugin's service the timer or poll one plugin keeps up
 * ```
 *
 * The first three are {@link ROLES}, which every graph has; a plugin with a
 * `./service` brings a role of its own, named by its package. The config names
 * the plugins; each process picks its roles. `yak serve` serves `web`, the
 * role @yaks/api's `serve` declares. A `yak` command serves commands and
 * rendering, which are its own (./run.ts, ./answer.ts), and reaches the graph
 * either through a server or by composing the graph role here itself
 * (local.ts). A host that stays up explicitly starts duty roles in a thread
 * of the same process (@yaks/threads), a host of its own. A role
 * this process does not serve costs it nothing: its facets
 * are never imported, so a command that opens the graph to read it never loads
 * a line of HTTP, and a process that serves no `web` never asks a plugin for a
 * route.
 *
 * {@link compose} opens the box's SQLite file, vault and capabilities and calls
 * {@link assembly} in @yaks/host to load facets and build the graph over the
 * plugins' rules and the other roles' contributions. A subpath a package does not export is skipped;
 * one that exists and fails to import is an error, never a skip. Nothing here
 * binds a port: `serve`, declared and implemented by
 * {@link https://jsr.io/@yaks/api | @yaks/api}, listens with the
 * {@link Host.handler} built here, and only a config naming @yaks/api has one.
 *
 * ```ts
 * import { compose } from '@yaks/cli/host'
 *
 * // let config = { db: 'graph.db', plugins: ['@yaks/task'] }
 * // let host = await compose(config, ['graph'])
 * // console.log(await host.graph.read('.task'))
 * ```
 *
 * @module
 */

import type {
  Actor,
  Bundle,
  Comp,
  Eid,
  Graph,
  NamedTool,
  Storage,
} from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { folded, gathered, hit, wholeOf } from '@yaks/graph/hit'
import { parts, type Vocab, type VocabDoc } from '@yaks/vocab'
import { EXIT, PROCESS } from '@yaks/process/vocab'
import { ended, selfEid, started } from '@yaks/process/self'
import type { History, Store } from '@yaks/sqlite'
import type { Stmt } from '@yaks/sql'
import { migrations, migrationSchema } from '@yaks/sqlite/migration'
import { add, follow, lendPrint, printing, printOf } from '@yaks/sqlite/follow'
import { bindStorage } from '@yaks/sqlite/shape'
import { requirements, requires } from '@yaks/sqlite/meta'
import { filler, SCHEMA_DUTY, tend } from '@yaks/sqlite/owe'
import { survey } from '@yaks/sqlite/survey'
import type { Opened } from '@yaks/sqlite/db'
import { type Found, lined, searching, wide } from './searching.ts'
import { peopleSearch } from './people-search.ts'
import {
  adopt,
  ahead,
  find,
  heal,
  type Hit,
  indexed,
  manual,
  merge,
  pieces,
  schema as textSchema,
  search,
  split,
  thin,
  unfound,
  unpiece,
  worded as wordFields,
} from '@yaks/fts'
import { EFFECT, effects, expiration, released } from '@yaks/effects'
import type { Local } from '@yaks/secrets'
import { opKeeper } from '@yaks/secrets/op'
import { command, reporter, revision } from './report.ts'
import type { Overrun } from './read_thread.ts'
import { how, since, spent } from './stall.ts'
import { faults } from '@yaks/api/refuse'
import { type Backend, backend } from '@yaks/blob/backend'
import { artifactsAt, fileBlobs } from '@yaks/file/blobs'
import { blobRead, blobSchema, sqliteBlobs } from '@yaks/blob/sqlite'
import { packedScalar, packedText, packSchema } from '@yaks/blob/packs'
import { childIn, type Config, dbOf, given, implied, used } from './config.ts'
import { ALIAS, aliasEid } from '@yaks/alias'
import { format } from '@yaks/id'
import {
  configured,
  facetsOf,
  meet,
  numbering,
  type Reveal,
} from '@yaks/host/config'
import { facet } from './words.ts'
import {
  assembly,
  type Binding,
  type Facets,
  type Load,
  type Matching,
  type MeaningHit,
} from '@yaks/host'
export { every } from '@yaks/host/roles'
import { declarations } from './declarations.ts'
import { ROLES } from './roles.ts'
export { ROLES } from './roles.ts'
import { drain } from './drain.ts'
import { timedPass } from './schema_pass.ts'
import { timedFirst } from './first_write.ts'
import { lookup, vaultOf } from './vault.ts'
import type { Command, Ctx } from './run.ts'
import { roles as serveRoles, type Thread } from '@yaks/threads'
export type { Thread } from '@yaks/threads'
import { during, outcome, peek as tracing, type Span } from '@yaks/trace'
import { compositionAnatomy, secretNames } from '@yaks/host/anatomy'
import '@yaks/trace/local'
import type { Asker } from '@yaks/graph/asker'
import '@yaks/graph/asker-local'
import { spool } from '@yaks/tracker/report'
import { CallError } from '@yaks/tools/errors'
import { persist } from '@yaks/tools/persist'
import { feedbackTool } from './send_feedback.ts'
import { remoteKnocks } from './knocks.ts'
import { serves } from './serves.ts'
import { who } from '@yaks/graph/call'
import { operations } from './operations.ts'
import { delivery } from './remote.ts'
import { type Clock, resolvers, system } from '@yaks/fp'
import { files } from '@yaks/tracker/file'
import type { Traces } from './traces.ts'
import { pulse } from './pulse.ts'
import { traceControl } from './trace_control.ts'
import { upkeepThread } from './upkeep_thread.ts'
import { watchRevision } from './watch_revision.ts'

// How long a worker's pool may go without turning before the watchdog stops
// pinging for it (./pulse.ts): a pass that takes this long has let every lease
// it holds lapse ten times over.
let STALLED = 5 * 60_000

// What finds the processes that ended without closing, imported by the first
// host that asks after one: a command that buries nobody never loads the
// supervisor it lives in.
let supervisor = () => import('@yaks/process')
// A read that ran on, named by who asked it: its door and page as tags, its
// session as what it ran during.
let asked = (asker?: Asker) => ({
  tags: {
    step: 'read',
    ...(asker && { door: asker.door }),
    ...(asker?.page && { page: asker.page }),
  },
  ...(asker?.session && { during: { session: asker.session } }),
})

export { type Declared, facet, type Words, words } from './words.ts'

export {
  type Config,
  configPath,
  given,
  type Options,
  person,
  type Plug,
  read,
  used,
} from './config.ts'

import type { Host } from '@yaks/host'
export type { Feed, Host } from '@yaks/host'

/** A role: one of {@link ROLES}, or a plugin's package, for its service. */
export type Role = string

// Scores from FTS and a vector space are incomparable. Rank positions give
// each source a vote; direct word matches get a small lead, and a hit in both
// gets both votes.
let merged = (words: Hit[], meaning: MeaningHit[], limit: number) => {
  let by = new Map<Eid, {
    entity: Eid
    score: number
    snippet: string
    source: 'text' | 'meaning' | 'both'
  }>()
  words.forEach((h, i) =>
    by.set(h.entity, {
      entity: h.entity,
      score: 1.1 / (60 + i + 1),
      snippet: h.snippet,
      source: 'text',
    })
  )
  meaning.forEach((h, i) => {
    let had = by.get(h.entity)
    by.set(
      h.entity,
      had
        ? {
          ...had,
          score: had.score + 1 / (60 + i + 1),
          source: 'both',
        }
        : {
          entity: h.entity,
          score: 1 / (60 + i + 1),
          snippet: h.excerpt,
          source: 'meaning',
        },
    )
  })
  return [...by.values()]
    .sort((a, b) => b.score - a.score || a.entity.localeCompare(b.entity))
    .slice(0, limit)
}

/** A plugin's command-line control. It opens the graph but is not a persisted
 * tool call: a password prompt or OAuth attempt cannot be replayed by a
 * server after the terminal process exits. */
export type CliCommand = Omit<Command, 'run'> & {
  run: (
    args: Record<string, unknown>,
    host: Host,
    context: Ctx,
  ) => number | Promise<number>
}

/** `<plugin>/cli` — commands for the person at this terminal, not graph tools. */
export type CliFacet = {
  commands?: CliCommand[]
  /** Explicit global-input bindings for this plugin's graph tools. */
  globals?: Record<string, NonNullable<Command['globals']>>
  /** Local tool invocations that can finish without opening a graph. Undefined
   * delegates to the ordinary tool runner. Arguments are already validated. */
  tools?: Record<
    string,
    (
      args: Record<string, unknown>,
      context: Ctx & {
        report?: Host['report']
        /** Opens the config's graph for `use` alone, and closes it after. */
        graph: <T>(use: (g: Host['graph']) => Promise<T>) => Promise<T>
      },
    ) => number | undefined | Promise<number | undefined>
  >
}

/** An assembled host: everything a plugin factory was given, plus what only
 * the caller of {@link compose} needs. */
export type Served = Host & {
  /** what @yaks/sqlite/read-db `interrupt` stops this host's reads by, where
   * its connection can be stopped */
  address?: bigint
  storage: Omit<Store, keyof Storage> & Storage
  /** The file's upkeep on this connection. File hosts lend this only to
   * their dedicated upkeep thread; memory has no second connection. */
  upkeep: (
    signal: AbortSignal,
    report: (error: unknown, work: string) => void,
  ) => Promise<void>
  /** the text half of {@link Host.search}: the best `count` text hits for the
   * words, read here, where the search tool searches at all */
  hits?: (words: string, count: number) => Hit[]
  /** the rest of {@link Host.search}: the best `limit` of what its halves
   * found, read and said as hit lines */
  said?: (words: string, found: Found, limit: number) => Promise<Bundle[]>
  /** wind down, with the graph still open: {@link Host.stopping} aborts, so
   * the duties stop and whatever hangs off it ends — a server stops taking
   * requests and answers the ones in flight, a transcript starts no new step —
   * and it leaves the pool, so what is running can finish and be written
   * before {@link close} */
  stop: () => void
  /** close the graph, once the effects it started have finished: every call
   * this process's runner is still running ended as interrupted, every lease
   * it holds released and its `exit` stamped —
   * with the code it is given, or with none where nobody knows how it ended.
   * Await it when the process is about to end, or that last write races the
   * exit and the row reads as still running forever. */
  close: (code?: number) => void | Promise<void>
  /** settles once {@link Host.duties} has started every worker a person waits
   * on (`realtime`), or reported the one that could not start: until then
   * nobody takes their runs here */
  roused: Promise<void>
}

/** How a host is composed, beyond its roles. */
export type ComposeOpts = {
  /** Runner lent by an app-serving host. */
  appRunner?: Host['appRunner']
  /** the HTTP transport the host lends its plugins; a new connection for each
   * request where absent */
  fetch?: typeof fetch
  /** The config file this host was read from, which a restart it is asked
   * for reads the box's roles from. */
  path?: string
  /** Open SQLite read-only and record no process or tool-call bookkeeping. A
   * reader never changes the schema; every other host brings the file to its
   * composed schema as it opens (@yaks/sqlite `follow`). */
  readOnly?: boolean
  /** The database this host works in, already open, in place of opening the
   * one `config.db` names. Whoever opened it closes it. */
  db?: Opened
  /** the thread running the duties this host hands off */
  thread?: Thread
  /** The read door of a web or worker; this host closes an owned reader
   * before telemetry. */
  reader?: NonNullable<Host['reader']> & {
    close?: () => void | Promise<void>
    /** where the reader tells of a read that runs on, and who asked it */
    overrun?: (tell: Overrun) => void
    /** told as this host starts to stop ({@link Host.stopping}) */
    ending?: () => void
  }
  /** what the host carries as {@link Host.grace} */
  grace?: number
  /** what the host carries as {@link Host.warm} */
  warm?: () => Promise<void>
  /** what the host carries as {@link Host.served} */
  served?: () => void
  /** a reader beside a host records no process of its own */
  process?: boolean
  /** Open the graph as of a transaction, or on a branch, where its store
   * keeps history (D-130964): read only as of a transaction, writing only to
   * the branch on one. Default: `$YAK_AT` or `$YAK_BRANCH`, else main. */
  mode?: { at: number } | { branch: number }
  /** The clock the host keeps: its graph's and its runner's (@yaks/host
   * `Binding.clock`), and its own waits, a process write storage refused and
   * a drain step's warning (default the runtime's). */
  clock?: Clock
  /** The graph's own words, loaded after its plugins', each component
   * shadowing a plugin's of the same name (@yaks/host `AssemblyOpts.docs`):
   * an app's vocab.json. A config's graph has none. */
  docs?: VocabDoc[]
  /** The graph's own commands, offered beside this host's operations: an
   * app's, which its vocab.json declares (@yaks/platform `released`). A
   * config's graph has none. */
  tools?: (host: Host) => NamedTool[]
  /** What each plugin is given beside its configured options (@yaks/host
   * `Binding.options`): what only the caller can lend it. */
  options?: Binding['options']
  /** Initialize a writer before serving requests or starting duties. A failure
   * closes the host, including plugin resources, and rejects composition. */
  start?: (host: Host) => void | Promise<void>
}

// The mode a process opens its graph in, as its environment says.
let moding = (): ComposeOpts['mode'] => {
  let at = process.env.get('YAK_AT'), branch = process.env.get('YAK_BRANCH')
  let raw = at || branch
  if (!raw) return undefined
  let id = Number(raw)
  if (!raw.trim() || !Number.isSafeInteger(id) || id < (at ? 0 : 1)) {
    throw new CallError(
      'config',
      at
        ? 'YAK_AT must be a non-negative integer transaction ID'
        : 'YAK_BRANCH must be a positive integer branch ID',
    )
  }
  return at ? { at: id } : { branch: id }
}

export { dbOf } from './config.ts'

// `{"secret": "NAME"}` anywhere in a plugin's options reads that secret at the
// moment the value is accessed (@yaks/secrets `peek`): the local vault value,
// or else the environment variable of that name. It is the one thing a config
// file cannot hold in the open, and the one thing that can arrive after the
// host is already running, so a plugin that re-reads its options on each pass starts
// the moment a key is written rather than needing a restart. The value comes
// from this box's vault; no config read starts a 1Password process. A secret
// nobody has provided reads as undefined, so the plugin reports in its own
// words what it is waiting for.
let revealing = (vault?: Local): Reveal =>
  vault ? { secret: lookup(vault) } : {}

/**
 * Who a host writes as when no request named a caller: nobody, through this
 * PROCESS. A process is an instrument, never an actor, so it stands in `via`
 * alone, the way a session does (M-31958).
 *
 * There is no configured actor name. A run of a program is not a singleton and
 * never was — two `yak` commands and a `yak serve` over one file are three
 * writers — so the instrument is the `process` row this run wrote on the way in
 * (@yaks/process `started`). That makes `created.via` the answer to *which run*
 * wrote a thing, and lets a child process's row, written by its parent, record
 * whose child it is without needing a property for it.
 *
 * A graph whose vocabulary has no `process` component has no such row, and
 * writes go unattributed rather than attributed to an id nothing created.
 */
export let writer = (vocab: Vocab): Actor | null =>
  vocab.comp(PROCESS) ? { via: selfEid() } : null

let packedWords = { reading: (vocab: Vocab) => blobRead(vocab, {}, true) }

/**
 * Open the graph a config names, for the roles this process serves: import
 * those roles' facets and nothing else, open the database, build the graph, and
 * wire in what each role brings — the code behind the effects, and the worker
 * that runs them, for `effects`; the request handler for `web`; a plugin's
 * service for the role named by its package. Every process serves `graph`,
 * since the graph is what it opened.
 *
 * `load` is how one of a plugin's subpaths becomes a module ({@link facet}).
 * It is injectable, so a test can assemble a host from modules it wrote inline
 * rather than files on disk.
 */
export let compose = (
  config: Config,
  roles: readonly Role[],
  load: Load = facet,
  opts: ComposeOpts = {},
): Promise<Served> => {
  // The config exists before its graph does, so a consumer can subscribe to
  // its channel before any startup work. No recorder is created by a host.
  let c = tracing(config)
  if (!c) return composed(config, roles, load, opts)
  let root = c.begin({
    kind: 'process-start',
    name: '@yaks/cli.compose',
    package: '@yaks/cli',
  })
  let part: Span | undefined
  let next = (name: string) => {
    part?.end()
    part = c.begin({
      kind: 'phase',
      name: `@yaks/cli.compose.${name}`,
      package: '@yaks/cli',
      parent: root?.id,
    })
  }
  return during(root, async () => {
    try {
      let host = await composed(config, roles, load, opts, next)
      part?.end()
      return host
    } catch (error) {
      part?.end({ outcome: outcome(error) })
      throw error
    }
  }) as Promise<Served>
}

let composed = async (
  config: Config,
  roles: readonly Role[],
  load: Load,
  opts: ComposeOpts,
  part?: (name: string) => void,
): Promise<Served> => {
  part?.('reporter')
  if (!roles.includes('graph')) {
    throw new CallError(
      'config',
      'a host opens a graph — its roles include graph',
    )
  }
  if (load == facet) config = implied(config)
  // A web runs the command lines typed at this config (./routes.ts). A child
  // stack's callers are its parent's visitors, who type none.
  if (
    load == facet && roles.includes('web') && opts.path && !childIn(opts.path)
  ) {
    config = {
      ...config,
      plugins: [
        ...config.plugins ?? [],
        { use: '@yaks/cli', with: { config: opts.path } },
      ],
    }
  }
  let platformOperations = roles.includes('effects')
    ? (await import('./platform_effects.ts')).platformEffects
    : undefined
  let mode = opts.mode ?? moding()
  let path = dbOf(config)
  let clock = opts.clock ?? system
  // What `stop` aborts with: the host winding down. Whatever was waiting on
  // it (a model call, a tool, a subscription) rejects with that very reason,
  // which is this host's own doing and never a failure, wherever it is caught.
  let stopping = new AbortController()
  stopping.signal.addEventListener('abort', () => opts.reader?.ending?.(), {
    once: true,
  })
  let told = reporter(
    opts.readOnly ? {} : config,
    { via: selfEid() },
    // Asked now and awaited only by a report: the commit is this run's, and
    // a command that reports nothing does not wait on git to learn it.
    config.tracker && !opts.readOnly
      ? config.tracker.commit ?? revision()
      : undefined,
    { command: command(process.args), roles: roles.join(',') },
  )
  let report = Object.assign(
    (error: unknown, context?: Parameters<typeof told>[1]) =>
      error === stopping.signal.reason
        ? Promise.resolve()
        : told(error, context),
    { close: told.close },
  )
  opts.reader?.overrun?.((error, asker, level) =>
    void report(error, { ...asked(asker), level })
  )
  let cleanup = async (step: string, release: () => void | Promise<void>) => {
    try {
      await release()
    } catch (error) {
      await report(error, { tags: { step } })
    }
  }
  let opened: Opened | undefined
  // A store as of a transaction or on a branch is @yaks/sqlite's writing store
  // (`moded`), which the read-only door does not open, so a reader in a mode
  // takes the writer's connection.
  let open = async (): Promise<Opened> =>
    opts.db
      ? opts.db
      : opts.readOnly && !mode
      ? (await import('@yaks/sqlite/read-db')).open(path)
      : (await import('@yaks/sqlite/db')).open(path, {
        report: (error) =>
          void report(error, {
            during: { process: selfEid() },
            tags: { step: 'sqlite checkpoint' },
          }),
      })
  let recorded: Traces | undefined
  let captureControl: ReturnType<typeof traceControl> | undefined
  // What @yaks/api catches in this process and answers, or meets with nobody
  // to answer (a page body that did not build, a socket, a subscription), are
  // reported here too, named by where they were caught.
  let caught = (error: unknown, where: string) =>
    void report(error, {
      during: { process: selfEid() },
      tags: { step: where },
    })
  // A rejection nobody held is reported where it surfaced, and the host lives
  // on: one stray promise never ends the process and every request it serves.
  // A script's top-level await that failed arrives the same way, and is the
  // script's own end: said and reported as a failure it met (a refusal of
  // what it asked is its runner's to read, and only said), then the process
  // exits 1, as it would with no host.
  let stray = (reason: unknown) => {
    let own = process.mainFailed(reason)
    void report(
      reason,
      own.then((ended) =>
        ended ? { tags: { step: 'main module' } } : {
          during: { process: selfEid() },
          mechanism: 'onunhandledrejection',
          tags: { step: 'unhandled rejection' },
        }
      ),
    ).then(async () => {
      if (await own) process.exit(1)
    })
  }
  let unstray = process.onStray(stray)
  let unhooked = faults(caught)
  let unfault = () => {
    unhooked()
    unstray()
  }
  let closeHost: Served['close'] | undefined
  try {
    // An existing graph can refuse before any plugin runtime is imported.
    // Keep its connection; absent graphs wait for a valid assembly before
    // creating a file or its directory.
    let exists = !!opts.db
    if (!exists && path != ':memory:') {
      try {
        disk.statSync(path)
        exists = true
      } catch (error) {
        if (!(error instanceof disk.errors.NotFound)) throw error
      }
    }
    // What the store's data requires (a plugin that shaped how its rows are
    // written) this config must compose, or the store is refused: a host
    // without it would read or write those rows wrongly.
    let required: string[] = []
    if (exists) {
      part?.('sqlite')
      opened = await open()
      part?.('migrations')
      migrations(opened).ready()
      required = requirements(opened)
      meet(config, required)
    }
    // Where this graph's secrets are kept (./vault.ts). Nothing is read from
    // it here: an option naming a secret reads its local value when the
    // option is read.
    part?.('vault')
    let trace = opts.process !== false && (config.tracker || path != ':memory:')
      ? await import('./traces.ts')
      : undefined
    let vault = vaultOf(path)
    let secretDeclarations = (config.plugins ?? []).flatMap((p) =>
      secretNames(given(p)).map((name) => ({ name, package: used(p) }))
    )
    let plugins = configured(config, revealing(vault))
    config = sandboxSecrets(config, revealing(vault))
    let declared = load === facet ? await declarations(config) : undefined
    let stored = new Map(
      declared?.vocabs.filter((v) => v.value !== null).map((
        v,
      ) => [v.plugin, v]),
    )
    part?.('roles')
    let observed = compositionAnatomy(
      (config.plugins ?? []).map((p) => ({
        name: used(p),
        facets: facetsOf(p),
      })),
      roles,
      ROLES,
      secretDeclarations,
    )
    // A declaration hit substitutes data only while its sources agree. The
    // assembly sees the same facets as an ordinary loader, without CLI policy.
    let preparedLoad: Load = Object.assign(
      async <F extends keyof Facets>(
        plugin: string,
        name: F,
      ): Promise<Facets[F] | null> => {
        let data = name == 'vocab' ? stored.get(plugin) : undefined
        return data && !data.factories
          ? data.value as Facets[F] | null
          : declared && !declared.facets[plugin].includes(name)
          ? null
          : await load(plugin, name)
      },
      {
        together: (requests: readonly (readonly [string, keyof Facets])[]) =>
          load.together?.(
            requests.filter(([plugin, name]) =>
              (!declared || declared.facets[plugin].includes(name)) &&
              (name != 'vocab' || !declared || !!stored.get(plugin)?.factories)
            ),
          ) ?? Promise.resolve(),
      },
    )
    let plan = await assembly(config, roles, preparedLoad, {
      plugins,
      observed,
      part,
      readOnly: opts.readOnly,
      docs: opts.docs,
    })
    let { storage } = opts.readOnly
      ? await import('@yaks/sqlite/read-store')
      : await import('@yaks/sqlite')
    // A store as of a transaction or on a branch reads through a connection
    // of its own: this one, which opened for nothing else.
    let moded = mode && await import('@yaks/sqlite')
    let opening = (
      o: Parameters<typeof storage>[2] & { history?: History },
    ) => {
      if (!mode || !moded) return storage(sql, vocab, o)
      let { history } = o
      if (!history) {
        throw new Error(
          'this graph keeps no history to read as of a transaction or branch: ' +
            'list @yaks/journal with versions on',
        )
      }
      if ('at' in mode) return moded.moded(sql, vocab, { ...o, history }, mode)
      let m = moded.branchOf(sql, mode.branch)
      if (!m) throw new Error(`no branch ${mode.branch}`)
      return moded.moded(sql, vocab, { ...o, history }, m)
    }
    let { derived: declaredReads } = plan.words

    if (!opened) {
      part?.('sqlite')
      opened = await open()
      part?.('migrations')
      // A new file has no migration control yet; a writer adds it first.
      if (!opts.readOnly) add(opened, migrationSchema())
    } else part?.('migrations')
    let sql = opened
    // Facet imports may have awaited while another process announced work.
    // Refuse again on the retained connection before domain schema or factories.
    migrations(sql).ready()
    part?.('host')
    let blob = plugins.find(([name]) => name == '@yaks/blob')?.[1]
    let chosen = blob?.store as Backend | undefined
    let binary = !chosen
      ? { store: artifactsAt(path) }
      : chosen.via != 'sqlite'
      ? backend(chosen, { files: fileBlobs })
      : undefined
    if (binary && !binary.store) {
      throw new Error(`@yaks/blob: ${binary.waiting}`)
    }
    let readPack = sql.file ? binary?.store?.now : undefined
    let packed = !!readPack && packedScalar(sql, readPack)
    // The reader can ship before any existing trigger or view names its
    // connection-local function. Turn on stored definitions only after the
    // code is running on all of this file's readers and writers.
    let cutover = !!sql.file && blob?.packed === true
    if (cutover && !packed) {
      throw new Error(
        '@yaks/blob: packed schema needs local SQLite scalars and a synchronous pack store',
      )
    }
    let words = packed ? plan.reading(packedWords) : plan.words
    let { vocab, derived, backed } = words
    let layout = bindStorage(sql, vocab)
    let why = plan.refuses(sql)
    if (why) throw new CallError('config', why)
    let schemaDerived = cutover ? derived : declaredReads
    let blobs = sqliteBlobs(
      statements(sql),
      {},
      opts.reader?.statements,
      { read: packed, write: cutover },
    )
    let artifacts = binary?.store ?? blobs
    let kept = readPack && packedText(sql, readPack)
    let store: Store | undefined
    // What the file keeps beside the store's own schema over its component
    // tables, the search indexes among them, made with a component's table by
    // its first write (@yaks/sqlite `over`). Composed once the plugins say
    // theirs, after the store is bound.
    let over: Stmt[] = []
    // Search is a property of the declaration: a property marked `search: true`
    // is indexed, whoever declared it, so wiring @yaks/fts here rather than in
    // a plugin is what takes the vocabulary at its word. Two things follow
    // from that one list of properties — a bare word in any query compiles to a
    // text match (one more clause compiler beside the plugins'), and `/mcp`
    // lists a ranked `search` tool. A property marked `contains: true` keeps a
    // substring index beside them, which a `~=` test of it reads.
    let text = indexed(vocab)
    // The search's halves where it searches at all (./searching.ts).
    let hits: Served['hits']
    let said: Served['said']

    let host: Host
    // The door of the workers this host starts (./hires.ts), made by the first.
    let hired: Promise<import('./hires.ts').Hiring> | undefined
    let hiring = () =>
      hired ??= import('./hires.ts').then((m) =>
        m.hires(opts.path!, () => host)
      )
    let g: Graph | undefined
    let record = (bundles: Bundle[]) =>
      persist(
        () => g!.apply(bundles, { trusted: true }),
        (error) =>
          report(error, {
            during: { process: selfEid() },
            tags: { step: 'process write' },
          }),
        clock,
      )
    let finish = async (holder: Eid, end: Bundle) => {
      for (;;) {
        try {
          return await record([...await released(g!, holder), end])
        } catch (error) {
          if (!(error instanceof Stale)) throw error
        }
      }
    }
    let endings = new Set<Promise<void>>()
    let closed = false
    let doing: Host['duties'] | undefined
    let self = writer(vocab)
    // While this process writes itself in, until that transaction begins, its
    // reads are answered here: the ids a write names are looked up first, and
    // a read worker still composing its graph held the row 12 s (bug cc4c10d4).
    let entering = false
    // A graph with words of its own prints otherwise than its config does.
    if (declared && !opts.docs?.length && !cutover) {
      lendPrint(vocab, layout, schemaDerived, declared.print)
    }
    // The store's print, digested by the platform before the store is bound,
    // so the schema below finds it made.
    if (!opts.readOnly && !mode) {
      await printing(layout, schemaDerived, !!sql.file)
    }
    // A web host warms when its server asks (@yaks/api `serve`): first what
    // its routes make ahead of a first request, then, once that is made, the
    // rest (`opts.warm`), so the first page answers before workers start.
    // A make's failure is its route's to report; here it only settles.
    let makes: (() => Promise<unknown>)[] = []
    let warmed: Promise<void> | undefined
    let warm = opts.warm &&
      (() =>
        warmed ??= Promise.allSettled(makes.map((make) => make()))
          .then(() => opts.warm!()))
    let early = opts.warm && ((make: () => Promise<unknown>) => {
      if (warmed) void Promise.allSettled([make()])
      else makes.push(make)
    })
    // Each branch's host, composed the first time a call names the branch:
    // this config over a connection of its own on the branch, every plugin
    // bound to it, so nothing it writes reaches main. Closed with this host,
    // or when its branch is dropped.
    let forks = new Map<number, Promise<Served>>()
    let forked = (id: number): Promise<Served> => {
      let made = forks.get(id)
      if (made) return made
      made = composed(config, ['graph'], load, {
        mode: { branch: id },
        process: false,
        docs: opts.docs,
        options: opts.options,
        ...opts.clock ? { clock: opts.clock } : {},
      })
      forks.set(id, made)
      made.catch(() => forks.get(id) === made && forks.delete(id))
      return made
    }
    let unfork = async (id: number) => {
      let made = forks.get(id)
      forks.delete(id)
      await (await made?.catch(() => undefined))?.close()
    }
    let unforked = () => Promise.all([...forks.keys()].map(unfork))
    let built = plan.bind({
      words,
      operations: platformOperations,
      options: (plugin, options) => {
        let lent = opts.options?.(plugin, options) ?? options
        return plugin == '@yaks/tracker' ? trackerOptions(lent) : lent
      },
      // A database in memory is its connection's alone, so no branch's host
      // could open it.
      branches: (h) => {
        let kept = h.storage.branches
        if (!kept || mode || path == ':memory:') return undefined
        return {
          make: async () => await kept.make(),
          list: async (trash) => await kept.list(trash),
          restore: async (id) => await kept.restore(id),
          changes: async (id) => await kept.changes(id),
          drop: async (id) => {
            await unfork(id)
            await kept.drop(id)
          },
          // A branch nobody made is the caller's mistake, said before any
          // host is composed for it.
          on: async (id) => {
            if (
              !forks.has(id) && !(await kept.list()).some((b) => b.id == id)
            ) {
              throw new Refused(`no branch ${id}`)
            }
            return (await forked(id)).graph
          },
        }
      },
      unobserved: !!mode && 'branch' in mode,
      tools: {
        package: '@yaks/cli',
        offer: (host) => [
          ...operations(host, { config: opts.path }),
          feedbackTool(host, opts.path),
          ...opts.tools?.(host) ?? [],
        ],
      },
      host: {
        appRunner: opts.appRunner,
        ...opts.path
          ? {
            serves: serves(opts.path),
            works: async (worker, start) =>
              (await hiring()).works(worker, start),
            room: async () => await (await hiring()).room(),
          }
          : {},
        // Past the declared facets, which name only what a role imports.
        load: <M>(plugin: string, name: string) =>
          load(plugin, name as keyof Facets) as Promise<M | null>,
        fetch: opts.fetch ?? freshFetch(),
        notice: (call) =>
          remoteKnocks(
            who(call)?.via,
            (error) => void report(error, { tags: { step: 'remote knocks' } }),
          ),
        cwd: process.cwd,
        tailText: disk.tailTextSync,
        hear: async (session, input) => {
          if (!g) return
          let { quoted } = await import('@yaks/session/service')
          return await quoted(g, session, input, config.person)
        },
        vault,
        secret: lookup(vault),
        // A key given to the box can be kept in 1Password too
        // (@yaks/connections `keep`), where this machine has `op`.
        keepers: { '1password': opKeeper(vault, { observe: told.observe }) },
        blobs,
        artifacts,
        reader: opts.reader && {
          ...opts.reader,
          answering: () => !entering && (opts.reader!.answering?.() ?? true),
        },
        warm,
        early,
        served: opts.served,
        me: selfEid(),
        stopping: stopping.signal,
        grace: opts.grace,
        report: (error, context = {}) =>
          report(error, {
            ...context,
            during: { process: selfEid(), ...context.during },
          }),
        observed: told.observe,
        duties: (signal, only) => {
          if (!doing) throw new Error('the duties are not built yet')
          return doing(signal, only)
        },
        end: (holder, why) => {
          if (closed) return Promise.resolve()
          let work = (async () => {
            // A thread that failed before it wrote itself in holds nothing.
            if (!self || !g || !(await g.get([holder])).length) return
            if (!opts.readOnly) await host.runner.interrupt(why, holder)
            await finish(holder, { entity: { eid: holder }, [EXIT]: {} })
          })()
          endings.add(work)
          let done = () => endings.delete(work)
          work.then(done, done)
          return work
        },
        bury: async () => {
          if (!self || !g) return []
          let { store, vanished } = await supervisor()
          let dead = await vanished(store(g), { me: selfEid() })
          for (let b of dead) {
            let pid = (b[PROCESS] as Comp | undefined)?.pid
            await host.end(
              b.entity.eid,
              `interrupted: process ${pid} ended without closing`,
            )
          }
          // A workspace command records its ending when it is looked at, and
          // whoever waited on it may have stopped looking first.
          if (host.workspaces) {
            let { overdue } = await import('@yaks/machine/targets')
            await overdue(
              g,
              host.workspaces,
              (error, workspace) =>
                report(error, {
                  during: { process: selfEid() },
                  tags: { step: 'workspace process look', workspace },
                }),
            )
          }
          return dead
        },
        gone: async (holder) => {
          if (!self || !g) return false
          let { gone, store } = await supervisor()
          return await gone(store(g), holder, { me: selfEid() })
        },
      },
      actor: self,
      process: started({ roles: [...roles] })[PROCESS] as Comp,
      readOnly: opts.readOnly,
      ...opts.clock ? { clock: opts.clock } : {},
      storage: (built, extend, _words, history) => {
        host = built
        let o = {
          derived,
          schemaDerived,
          backed,
          kept,
          extend,
          number: numbering(vocab, config.numbers),
          // A number given out before and kept as a name (@yaks/alias) is
          // never given again.
          ...vocab.comp(ALIAS)
            ? {
              names: (prefix: string, num: number) =>
                aliasEid(format(prefix, num)),
            }
            : {},
          history,
          // A model turn reads its window again each step, a thousand lines
          // of a long transcript: more than a Durable Object's 4 MiB keeps.
          memory: 32 << 20,
          over: () => over,
          // What the store outlives and repairs, an entity no archetype
          // names among it, is a bug all the same.
          report: (error: Error) =>
            report(error, { during: { process: selfEid() } }),
        }
        store = opening(o)
        return store
      },
      // The text index follows plugin compilers, preserving their precedence.
      extend: () => text.length ? [search(text, sql, filler(sql))] : [],
      // One print covers everything this file needs: the store's tables, the
      // ones beside them, the plugins' own and the text indexes. A file that
      // recorded it opens with no DDL; one that did not adds what is missing.
      // What the pass leaves undone (a table whose rows do not fit, a unique
      // index they break) or a pass that fails is reported, and the graph
      // opens with the shape it holds; the print stays unrecorded, so the
      // next opener tries again.
      // A mode's connection reads the file its writers keep in shape.
      schema: opts.readOnly || mode ? undefined : (_built, stmts) => {
        let beside = [
          ...migrationSchema(),
          ...blobSchema(),
          ...packSchema(),
          ...stmts,
        ]
        let indexes = textSchema(text, schemaDerived, layout)
        over = [...beside, ...indexes]
        let print = printOf(store!.print(), [...beside, ...indexes])
        let told = (error: unknown) =>
          void report(error, {
            during: { process: selfEid() },
            tags: { step: 'schema' },
          })
        let needs = plan.required.filter((p) => !required.includes(p))
        let pass = () => {
          try {
            follow(sql, print, () => {
              let left = [
                ...store!.install([...beside, ...indexes]),
                ...add(sql, beside),
              ]
              if (text.length) {
                unit(sql, () =>
                  adopt(sql, text, schemaDerived, {
                    heal: false,
                    fill: filler(sql),
                    previousText: cutover ? declaredReads : undefined,
                  }))
              }
              left.forEach(told)
              return !left.length
            })
          } catch (error) {
            told(error)
          }
          // Before this host writes a row, the store records each plugin
          // this composition says the rows it writes will need.
          try {
            requires(sql, needs)
          } catch (error) {
            told(error)
          }
          // What a reader's first look at the file finds, kept for every
          // opener after this one until the schema moves.
          try {
            survey(sql, layout, schemaDerived)
          } catch (error) {
            told(error)
          }
        }
        // A graph in memory this process already made with this print is a
        // copy of the first: hundreds of statements become a page copy.
        let key = JSON.stringify([print, needs])
        if (sql.template) sql.template(key, pass)
        else if (sql.file) timedPass(sql, pass, told)
        else pass()
      },
      effects: (built, disabled) => {
        let step: string | undefined
        return effects(vocab, {
          owes: roles.includes('effects') ? 'handled' : 'declared',
          disabled,
          write: built,
          owner: built.me,
          lease: config.lease,
          depth: config.depth,
          gone: built.gone,
          thread: () => {
            let at = performance.now(), was = spent('thread-self')
            return () =>
              how(
                "the store's thread",
                performance.now() - at,
                since(was, spent('thread-self')),
              )
          },
          // How busy a worker says its process is (@yaks/effects worker).
          cpu: () => {
            let { user, system } = process.cpuUsage()
            return (user + system) / 1000
          },
          beat: pulse(
            'the effects pool',
            STALLED,
            undefined,
            () =>
              [step, opts.reader?.doing?.({ brief: true })].filter(Boolean)
                .join('; '),
          ),
          step: (name) => {
            step = name
          },
          nudge: opts.thread?.nudge,
          // Runs another process commits wake this one's pool at once. Only
          // a new run wakes it: every other commit on the box would set it
          // reading for work it already has, several times a second.
          watch: (heard) => {
            let newest = opts.reader?.storage?.newest
            return newest
              ? watchRevision(
                () => newest(EFFECT),
                heard,
                (error) =>
                  void report(error, { tags: { step: 'watch effects' } }),
                clock,
              )
              : store?.watch?.(EFFECT, heard) ?? (() => {})
          },
          report: (error, job) =>
            void report(error, {
              during: {
                ...job.event ? { entity: job.event.entity.eid } : {},
                process: built.me,
              },
              tags: { ...job.tags, handler: job.handler },
            }),
        })
      },
      ready: (built) => {
        host = built
        g = built.graph
        Object.assign(built, delivery(built))
        // Read workers return their recorded trees to their caller rather than
        // duplicating delivery. A passing CLI and every duty/web process observe
        // their graph, without composing tracker tables into the watched store.
        // An unconfigured private memory graph has no telemetry destination
        // or PID-local capture sidecar. Keeping its channel subscribed would
        // build and discard a complete tree for every startup/catalogue write.
        if (opts.process !== false && (config.tracker || path != ':memory:')) {
          captureControl = config.tracker ? traceControl(path) : undefined
          recorded = trace!.traces(g, {
            getStart: getStarts(path),
            process: selfEid(),
            take: captureControl?.take ??
              (() => Promise.resolve({ requested: false, rate: 0 })),
            sink: config.tracker
              ? spool(files(config.tracker.spool).append)
              : undefined,
          })
        }
        built.workspaces = workspaceCapabilities(built, config)
        built.sandboxes = sandboxCapabilities(built, config)
        built.resolveHome = resolveHome(built, config)
      },
      search: (built) => {
        part?.('search')
        if (!wordFields(text).length) return undefined
        let matched = (
          ...[words, { limit, within, reader } = {}]: Parameters<Matching>
        ) =>
          find(sql, text, words, {
            limit,
            screen: within
              ? built.storage.screen!(within) ?? undefined
              : undefined,
            ...reader && { scope: built.graph.scope(reader), vocab },
          })
        built.matches = matched
        hits = (words, count) => matched(words, { limit: count })
        said = async (words, found, limit) => {
          let people = await peopleSearch(built.graph, words, limit)
          // Cut at `limit` only once a session's entries are told as one hit.
          let ranked = merged(found.words, found.meaning, wide(limit))
          let hits = new Map(ranked.map((h) => [h.entity, h]))
          let named = new Set(people.map((h) => h.entity))
          for (let h of people) {
            let ranked = hits.get(h.entity)
            hits.set(h.entity, {
              ...h,
              score: ranked?.score ?? 0,
              snippet: h.snippet || ranked?.snippet || '',
              source: ranked?.source == 'meaning'
                ? 'both'
                : ranked?.source ?? 'text',
            })
          }
          let ordered = [...new Set([...named, ...hits.keys()])]
          let hidden = unfound(vocab).not ?? []
          let kept = (b: Bundle) => !hidden.some((c) => b[c])
          // More are weighed than are answered, so only what decides which
          // are answered is read of them all: a row's text may be megabytes.
          let marks = [
            ...new Set([
              ...parts(vocab).map((p) => p.comp),
              ...['person', 'result'].filter((c) => vocab.comp(c)),
              ...hidden,
            ]),
          ]
          let at = new Map(
            (await built.graph.get(ordered, marks))
              .map((b) => [b.entity.eid, b]),
          )
          // A transcript entry is told under its session (@yaks/graph
          // `folded`). Words a session's tools answered rank at half: a
          // session is found by what was said in it.
          let whole = wholeOf(vocab)
          let scored = ordered.flatMap((eid, i) => {
            let b = at.get(eid)
            if (!b || named.has(eid) && !(b.person && kept(b))) return []
            return [{
              eid,
              whole: whole(b),
              score: named.has(eid)
                ? ordered.length - i
                : hits.get(eid)!.score * (b.result ? .5 : 1),
            }]
          })
          let wholes = [...new Set(scored.flatMap((r) => r.whole ?? []))]
          let held = new Set(
            wholes.length
              ? (await built.graph.get(wholes, hidden)).filter(kept)
                .map((b) => b.entity.eid)
              : [],
          )
          let answers = folded(
            scored.filter((r) => r.whole == null || held.has(r.whole)),
            limit,
          )
          // A snippet that says only the title says what the hit line
          // already does; the row's other text says what it is.
          let line = hit(vocab, split(words))
          return gathered(
            vocab,
            answers,
            await lined(built.graph, [
              ...new Set(answers.flatMap((a) => [a.eid, ...a.parts])),
            ]),
            (b) => {
              let h = hits.get(b.entity.eid)!
              return {
                ...line(b, h.snippet),
                source: h.source,
                ...whole(b) != null && {
                  speaker: b.output ? 'output' : b.result ? 'result' : 'input',
                },
              }
            },
          )
        }
        return searching(
          async (words, count, semantic) => ({
            words: hits!(words, count),
            meaning: await built.meaning?.(semantic, { limit: count }) ?? [],
          }),
          said,
        )
      },
    })
    host = built.host
    g = host.graph
    let worded: import('@yaks/host').Host['text']
    host.text = async (answer, tool, on) => {
      worded ??= (await import('./text.ts')).text(host)
      return worded(answer, tool, on)
    }
    // A short-lived read-only host looks up only the ids its answer names.
    // A serving host amortizes the cost of loading the small series.
    if (config.numbers) {
      let draw: ((answer: Bundle[]) => Promise<Bundle[]>) | undefined
      host.readable = async (answer) => {
        if (!draw) {
          let [{ called, held }, { drawing }] = await Promise.all([
            import('@yaks/id/graph'),
            import('@yaks/tools/readable'),
          ])
          let ids = opts.readOnly
            ? async (eids: Iterable<string>) => {
              let known = await called(host.graph, eids, vocab)
              return (eid: string) => known.get(eid)
            }
            : held(vocab, host.graph)
          draw = drawing(
            vocab,
            (eids) =>
              ids(eids ?? []).catch((error) => {
                report(error)
                return () => undefined
              }),
            opts.reader?.readable,
          )
        }
        return draw(answer)
      }
    }
    let fx = host.fx
    // A read-only host commits nothing, so it owes no effects to work, even
    // when its roles name them (a graph with no pool runs them where they
    // are committed).
    let effecting = roles.includes('effects') && !opts.readOnly
    // Whoever works the effects also works off the schema work a pass owed
    // (@yaks/sqlite/owe), one process at a time under its lease, and does the
    // file's upkeep: its statistics, and once a day a check that each text
    // index holds every row, refilling in windows one that drifted. Between
    // them it makes the pieces of the texts longer than a substring index
    // holds (@yaks/fts `pieces`) and merges the indexes deletes have grown
    // (`merge`), a window each. Only that merging waits while upkeep is held, and
    // levels that fill meanwhile are merged alone (`thin`); FTS5's own, which no
    // hold reaches, is turned off first (`manual`).
    // Beside that it moves deletions nobody is likely to ask for again to packs
    // in the byte store (@yaks/sqlite/archive).
    let upkeep: Served['upkeep'] = async (signal, report) => {
      let { held } = await import('@yaks/sqlite/db')
      let tended = tend(sql, {
        signal,
        full: sql.full,
        held: sql.file ? held(sql) : undefined,
        // Merging the box's index with less rest than this brought far more
        // and longer pool syncs (T-11628).
        rest: 250,
        daily: text.length
          ? [{
            name: 'heal',
            run: (d) =>
              void heal(d, text, { derived: schemaDerived, fill: filler(d) }),
          }]
          : [],
        chores: text.length
          ? [
            { name: 'manual', run: (d) => manual(d, text) },
            { name: 'pieces', run: (d) => pieces(d, text, schemaDerived) },
            {
              name: 'thin',
              ready: (d) => ahead(d, text, undefined, true),
              run: (d) => thin(d, text),
              rests: true,
            },
            {
              name: 'merge',
              ready: (d) => ahead(d, text),
              run: (d) => merge(d, text),
              waits: true,
            },
          ]
          : [],
        report,
      })
      // Loaded here, since only the process doing upkeep archives.
      let packs = async () => {
        let [{ archivable, archiving }, { holders }] = await Promise.all([
          import('@yaks/sqlite/archive'),
          import('@yaks/blob'),
        ])
        let named = holders(vocab)
        // Text live rows name goes only where the config says which rows, and
        // only once the stored triggers and views can read a pack.
        let old = blob?.archive as { query: string; days?: number } | undefined
        // What tools returned goes for good only where the config says when.
        let ends = plugins.find(([name]) => name == '@yaks/tools')?.[1]
          ?.expire as { days: number } | undefined
        let { outputAging, turns } = await import('./output-age.ts')
        let turn = turns()
        await Promise.all([
          archiving({
            driver: sql,
            vocab,
            derived,
            store: artifacts,
            holders: named,
            goes: archivable(vocab),
          }, { signal, report, turn }),
          old && cutover && kept &&
          (await import('@yaks/sqlite/archive-live')).aging({
            driver: sql,
            db: store!,
            store: artifacts,
            kept,
            holders: named,
            query: old.query,
            days: old.days,
          }, { signal, report, turn }),
          ends && cutover && kept && outputAging({
            graph: host.graph,
            driver: sql,
            opts: { derived, kept },
            holders: named,
            days: ends.days,
            files: artifacts,
            shed: (eids) => unpiece(sql, text, eids),
            turn,
            full: sql.full,
          }, { signal, report }),
        ])
      }
      await Promise.all([tended, sql.file && artifacts.now && packs()])
    }
    let tending: Served['upkeep'] = sql.file
      ? (signal, tell) =>
        upkeepThread({ config, path: opts.path }, signal, tell)
      : upkeep
    let duties = effecting
      ? [...built.services, {
        name: SCHEMA_DUTY,
        run: (signal: AbortSignal) =>
          tending(
            signal,
            (error, work) =>
              void report(error, {
                during: { process: selfEid() },
                tags: { step: 'schema', work },
              }),
          ),
      }, {
        name: '@yaks/effects',
        run: (signal: AbortSignal) =>
          expiration(host.graph, {
            owner: selfEid(),
            signal,
            report: (error) =>
              void report(error, {
                during: { process: selfEid() },
                tags: { step: 'expiration' },
              }),
          }),
      }]
      : built.services
    // Started together and stopped together, by one signal: a host shutting
    // down is one fact, and a duty that outlived the database it
    // reads would be a crash nobody asked for. One that throws is reported
    // and that plugin's duty stops — the others keep going, the way a failing
    // effect is telemetry rather than a broken host. The duties this host
    // handed to a thread of its own run beside these, under the same signal.
    // A config that turned them off (`duties: false`) takes no lease, works
    // no effects and runs none of them, in either form. The CLI's
    // `--no-duties` disables inline duties; web still restores external workers:
    // what it commits is left written down for a process that does.
    //
    // A thread gone without closing — ended where it stood, or failed — ran in
    // this process's pid, which goes on, so nobody can tell it is over until
    // this host writes its ending: once, however many of its promises say so.
    let ending: Promise<void> | undefined
    let lose = (error: unknown) => {
      void report(error, {
        during: { process: host.me },
        tags: { step: 'duty thread' },
      })
      return ending ??= host.end(
        opts.thread!.me,
        'interrupted: its thread ended before it closed',
      ).catch((e) => report(e, { tags: { step: 'end duty thread' } }))
    }
    let roused = resolvers<void>()
    let ringer = async (signal: AbortSignal) => {
      if (!effecting || !config.workers || signal.aborted) {
        return roused.resolve()
      }
      let { ringing, rouse } = await import('./hires.ts')
      let failed = (error: unknown) =>
        void report(error, { tags: { step: 'ring workers' } })
      await Promise.all([
        rouse(config, host.workers, failed).then(() => roused.resolve()),
        ringing(fx, signal, failed),
      ])
    }
    let dutiesHost = serveRoles(g, {
      me: selfEid(),
      roles: [...effecting ? ['effects'] : [], ...duties.map((d) => d.name)],
      fx: effecting ? fx : undefined,
      services: Object.fromEntries(duties.map((d) => [d.name, d.run])),
      hold: config.lease,
      gone: host.gone,
      report: (error, role) =>
        report(error, {
          during: { process: host.me },
          tags: role == 'effects' ? { step: 'effects' } : { role },
        }),
    })
    doing = config.duties == false ? async () => {} : (signal, only) => {
      let until = signal ?? stopping.signal
      return Promise.all([
        ...(opts.thread ? [opts.thread.duties(until).catch(lose)] : []),
        dutiesHost.duties(until, only),
        ringer(until),
      ]).then(() => {})
    }
    // A draining process is alive but no longer covers its duty roles. Publish
    // that before waiting for in-flight steps, so the web can replace it.
    let retiring: Promise<unknown> | undefined
    let retire = () =>
      retiring ??= self && opts.process !== false && !opts.readOnly
        ? Promise.resolve(record([{
          entity: { eid: selfEid() },
          process: {
            roles: roles.filter((role) => role == 'graph' || role == 'web'),
          },
        }])).catch((error) =>
          report(error, { tags: { step: 'retire duties' } })
        )
        : Promise.resolve()
    // Its effects, drained once: begun by the first of `stop` and `close`,
    // and awaited by `close`.
    let draining: Promise<void> | undefined
    let drained = () => draining ??= drain(fx, (line) => console.error(line))
    let closing: Promise<void> | undefined
    // This process, written in, with the roles it serves. First among the
    // writes, because everything after is attributed to it and `created.by`
    // is a reference: a process attributing writes to an entity nothing
    // created would store a dangling id on its very first write. What a
    // process starting owes is owed when it starts working the effects
    // (@yaks/effects `start`), not here.
    part?.('process')
    if (self && opts.process !== false && !opts.readOnly) {
      entering = true
      try {
        await timedFirst(
          () => record([started({ roles: [...roles] })]),
          (error) =>
            void report(error, {
              during: { process: selfEid() },
              tags: { step: 'process write' },
            }),
          { begun: () => entering = false },
        )
      } finally {
        entering = false
      }
    }
    let lifecycle = {
      address: sql.address,
      storage: g.storage as Served['storage'],
      upkeep,
      graph: g,
      fx,
      hits,
      said,
      roused: roused.promise,
      // The last transaction, then the file: every lease this process holds
      // released, and its ending stamped. One transaction, because they are
      // one fact — a process that is over is not doing any work, and the next
      // process to ask should not have to wait out a lease nobody is using.
      // Last, because an absent `exit` is what running means, so a process
      // that closed without stamping one reads as still running forever.
      //
      // First of all, the abort: the duties stop and every timer a
      // plugin hung off {@link Host.stopping} is cancelled, so nothing is
      // still pending over a database that is about to be closed. It leaves
      // the pool, so what it commits from then on, its last transaction
      // included, is left written down for another, and the effects it
      // started are let finish, for as long as each takes (./drain.ts). Then
      // the thread beside it closes, draining the same way. A thread that does
      // not close, this host writes the ending of. The calls this process was
      // still running are ended first, as interrupted, so none is left to
      // lapse.
      stop: () => {
        void retire()
        stopping.abort()
        dutiesHost.stop()
        if (effecting) void drained()
      },
      close: (code?: number) =>
        closing ??= (async () => {
          let wait = async <T>(name: string, work: () => T | Promise<T>) => {
            let cancel = clock.after(
              5000,
              () => console.error(`host drain — ${name}`),
            )
            try {
              return await work()
            } finally {
              cancel()
            }
          }
          await wait('retire', retire)
          await wait('branches', unforked)
          stopping.abort()
          dutiesHost.stop()
          await wait('duty thread', () => opts.thread?.close().catch(lose))
          await wait('thread ending', () => ending)
          if (effecting) await wait('effects', drained)
          await wait('duties', () => dutiesHost.close())
          await wait('plugins', () => cleanup('dispose plugins', built.close))
          // The workers are gone, so nobody is left to answer through it.
          await wait('door', () =>
            cleanup('close door', async () => (await hired)?.close()))
          let shut = async () => {
            await wait('capture', () =>
              cleanup('close capture', () =>
                captureControl?.close()))
            await wait('traces', () =>
              cleanup('close traces', () =>
                recorded?.close()))
            // A forced ending can arrive while graceful shutdown drains. Stop
            // admitting endings and finish those already admitted before SQL
            // closes; a late repeat has nothing left to release. An ending
            // reads through the reader, so it closes after them.
            closed = true
            await wait('endings', () =>
              Promise.allSettled([...endings]))
            await wait('reader', () =>
              cleanup('close reader', () =>
                opts.reader?.close?.()))
            await wait('storage', () =>
              cleanup('close storage', () =>
                opts.db ? undefined : sql.close()))
            unfault()
            await wait('reports', () =>
              report.close())
          }
          // A call whose tool has not returned by now never will in this
          // process. Ended as interrupted, rather than left claimed for a sweep
          // to run again in a process nobody asked — a server, a tail, a land in
          // somebody else's checkout.
          if (!opts.readOnly) {
            await wait('interrupt calls', () =>
              built.interrupt(
                `interrupted: this process ended${
                  code == null ? '' : ` with code ${code}`
                } before the tool returned`,
              ).catch((e) =>
                report(e, { tags: { step: 'interrupt calls' } })
              ))
          }
          if (!self || opts.process === false || opts.readOnly) {
            return shut()
          }
          try {
            await wait('process ending', () =>
              finish(selfEid(), ended(code)))
          } catch (e) {
            await report(e, { tags: { step: 'close host' } })
          }
          await shut()
        })(),
    }
    if (opts.start && !opts.readOnly) {
      part?.('start')
      closeHost = lifecycle.close
      await opts.start(host)
    }
    // Spreading Host would invoke its lazy tools/runner getters here.
    return Object.defineProperties({}, {
      ...Object.getOwnPropertyDescriptors(host),
      ...Object.getOwnPropertyDescriptors(lifecycle),
    }) as Served
  } catch (error) {
    if (closeHost) {
      try {
        await report(error, { tags: { step: 'start host' } })
      } finally {
        await closeHost(1)
      }
      throw error
    }
    try {
      // A refusal is said by whoever asked for the host, in its own words.
      await report(error, {
        silent: error instanceof CallError,
        tags: { step: 'compose host' },
      })
      await cleanup('close capture', () => captureControl?.close())
      await cleanup('close traces', () => recorded?.close())
      await cleanup(
        'close storage',
        () => opts.db ? undefined : opened?.close(),
      )
    } finally {
      unfault()
      await report.close()
    }
    throw error
  }
}

export type { Reader } from './reader.ts'
export let reader = async (
  ...args: Parameters<typeof import('./reader.ts').reader>
): Promise<import('./reader.ts').Reader> =>
  (await import('./reader.ts')).reader(...args)
