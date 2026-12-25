import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
// The config file, read. It is the one statement of where a graph IS: the
// SQLite file, the plugins that read and write it, and how the host behaves.
//
// A config file names a graph, not a server. `yak --config yak.json task list`
// opens that file, imports those plugins and runs the tool in this process —
// SQLite in WAL mode accepts as many writers as there are `yak` commands
// running, so nothing has to be listening for a command line to work.
// `yak serve` is one more process over the same file, the one that serves HTTP
// requests — and `serve` is a tool like any other, contributed by @yaks/api.
//
// That is why this is its own module. A command that only needs to know where
// the graph is must not import host.ts, which pulls in every plugin a config
// names — a cost `yak auth` should not pay. So the config is read here, by a
// module that opens no graph.

import { shipped } from './release.ts'
import { runtimePath } from './runtime.ts'

export type { Config, Options, Plug } from '@yaks/host'
import type { Config, Plug } from '@yaks/host'
import { configFormat, facetsOf, given, used } from '@yaks/host/config'
import type { Eid, Graph } from '@yaks/graph'

/** Where a machine keeps the config for its own graph. */
export let OWN_CONFIG = '.yak/yak.json'

/** The person who works at this machine, as the entity the config's `person`
 * names, or nobody where it names none: a machine never guesses who is at its
 * keyboard. What they type at it is written by them. */
export let person = async (
  host: { config: Pick<Config, 'person'>; graph: Pick<Graph, 'address'> },
): Promise<Eid | undefined> => {
  let said = host.config.person
  return said ? (await host.graph.address([said])).get(said) ?? said : undefined
}

/** Where this machine keeps the config for its own graph, whether or not it
 * has one yet: under `$HOME`, or nowhere for a process that has none. */
export let ownConfig = (
  env: (name: string) => string | undefined = system.env.get,
): string | undefined => {
  let home = env('HOME')
  return home ? `${home}/${OWN_CONFIG}` : undefined
}

/** The config a command opens: the path it was given, else `$YAK_CONFIG`,
 * else the one this machine keeps for its own graph. A machine that has a
 * graph is the ordinary case, so a bare `yak task list` there reads from it
 * rather than reaching for a remote server it was never told about. No file
 * there means no config. */
export let configPath = (
  said?: string,
  env: (name: string) => string | undefined = system.env.get,
): string | undefined => {
  let named = said ?? env('YAK_CONFIG')
  if (named) return named
  let own = ownConfig(env)
  if (!own) return undefined
  // The command may be running without read permission at all; that is no
  // config.
  try {
    return disk.statSync(own).isFile ? own : undefined
  } catch {
    return undefined
  }
}

// A specifier belonging to the config file — `./plugins/mail`, `/srv/mail` —
// is resolved against the config, so a config file is movable and a bare
// `@yaks/…` is left to the import map. It names a package, never a file: a
// plugin's modules are its subpaths, and only a package has those.
let near = (spec: string, base: URL): string =>
  runtimePath(
    spec.startsWith('.') || spec.startsWith('/')
      ? new URL(spec, base).href
      : spec,
  )

export { configFormat, given, used } from '@yaks/host/config'
export {
  exported,
  located,
  pluginTui,
  pluginViews,
  ships,
  subpath,
  subpaths,
  unexported,
} from './facets.ts'

let resolved = (plug: Plug, base: URL): Plug =>
  typeof plug == 'string'
    ? near(plug, base)
    : { ...plug, use: near(plug.use, base) }

/** Whether the config at `path` names `part`: a command about that part of a
 * config (a box's process plan, its tracker) is offered only where it does.
 * No config, or one that cannot be read, names nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(names(undefined, 'processes'), false)
 * ```
 */
export let names = (path: string | undefined, part: keyof Config): boolean => {
  if (!path) return false
  try {
    return read(path)[part] !== undefined
  } catch {
    return false
  }
}

/** The path that names one child stack of the config at `path`: every command
 * that takes a config takes it too, and opens that child's graph.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(childPath('/y/yak.json', 'app', 'ada'), '/y/yak.json#app/ada')
 * assertEquals(childPath('/y/yak.json', 'git', '../a'), '/y/yak.json#git/%2E%2E%2Fa')
 * assertEquals(childIn('/y/yak.json#git/%2E%2E%2Fa'), { kind: 'git', name: '../a' })
 * assertEquals(childIn('/y/yak.json'), undefined)
 * ```
 */
export let childPath = (path: string, kind: string, name: string): string =>
  `${path}#${segment(kind)}/${segment(name)}`

// One path segment, whatever the text: no slash, and never `.` or `..`.
let segment = (text: string) => encodeURIComponent(text).replaceAll('.', '%2E')

/** The child stack a config path names, or none where it names a whole
 * config. */
export let childIn = (
  path: string,
): { kind: string; name: string } | undefined => {
  let [, kind, name] = /#([^/]+)\/([^/]+)$/.exec(path) ?? []
  return kind
    ? { kind: decodeURIComponent(kind), name: decodeURIComponent(name) }
    : undefined
}

// A child's config: its kind's plugins, over a graph kept where the parent's
// @yaks/sqlite says (`stacks`, a directory; default `stacks` beside the
// parent's own). Each child has a directory of its own, since its secrets and
// files are kept beside its graph. Who works here and where failures are
// reported are this machine's, so they are the parent's.
let childOf = (
  config: Config,
  { kind, name }: { kind: string; name: string },
  base: URL,
): Config => {
  let stacks = config.stacks ?? {}
  if (!Object.hasOwn(stacks, kind)) {
    throw new Error(`the config has no stacks.${kind}`)
  }
  let sqlite = config.plugins?.find((p) => used(p) == '@yaks/sqlite')
  let said = sqlite && given(sqlite).stacks
  let beside = config.db && config.db != ':memory:'
    ? new URL('stacks', new URL(config.db, base)).pathname
    : undefined
  let dir = typeof said == 'string' ? new URL(said, base).pathname : beside
  if (!dir) {
    throw new Error("a graph in memory needs @yaks/sqlite's `stacks` directory")
  }
  return {
    person: config.person,
    tracker: config.tracker,
    ...stacks[kind],
    db: `${dir}/${segment(kind)}/${segment(name)}/graph.db`,
  }
}

/**
 * Read a config file, or the one of its child stacks `path` names
 * ({@link childPath}). Paths inside it — the database, a relative plugin — are
 * resolved against the file itself.
 */
export let read = (
  path: string,
  text: (file: URL) => string = disk.readTextFileSync,
): Config => {
  let base = new URL(path, `file://${system.cwd()}/`)
  let said: unknown
  try {
    said = configFormat.read(JSON.parse(text(base)))
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`)
  }
  if (!said || typeof said != 'object' || Array.isArray(said)) {
    throw new Error(`${path}: a config is a JSON object`)
  }
  let child = childIn(path)
  let config = child ? childOf(said as Config, child, base) : said as Config
  return {
    ...config,
    ...config.tracker
      ? {
        tracker: {
          ...config.tracker,
          spool: new URL(config.tracker.spool, base).pathname,
        },
      }
      : {},
    db: config.db && config.db != ':memory:'
      ? new URL(config.db, base).pathname
      : config.db,
    ...config.use ? { use: near(config.use, base) } : {},
    plugins: (config.plugins ?? []).map((plug) => resolved(plug, base)),
    ...config.workers
      ? {
        workers: Object.fromEntries(
          Object.entries(config.workers).map(([name, worker]) => [name, {
            ...worker,
            plugins: worker.plugins.map((plug) => resolved(plug, base)),
          }]),
        ),
      }
      : {},
    ...config.sandboxes
      ? {
        sandboxes: {
          ...config.sandboxes,
          providers: Object.fromEntries(
            Object.entries(config.sandboxes.providers ?? {}).map((
              [name, provider],
            ) => [
              name,
              'use' in provider
                ? { ...provider, use: near(provider.use, base) }
                : provider,
            ]),
          ),
        },
      }
      : {},
  }
}

/// implied({ plugins: ['@yaks/doc'] }) -> { plugins: ['@yaks/doc', '@yaks/egress'] }
/// implied({ plugins: ['@yaks/egress'] }) -> { plugins: ['@yaks/egress'] }
/** A config with the plugins every graph a command opens has, whether or not
 * its file lists them. The listing, the loading and the composing of a command
 * all ask for these, so they share one kept reading of the declarations. */
export let implied = <C extends Pick<Config, 'plugins'>>(config: C): C => {
  let plugins = config.plugins ?? []
  let has = (name: string) => plugins.some((p) => used(p) == name)
  let extra = has('@yaks/egress') ? [] : ['@yaks/egress']
  // The release command used to be the platform's only CLI facet. Load
  // its new package through the host, not through a platform import.
  if (
    plugins.some((p) => used(p) == '@yaks/platform' && !facetsOf(p)) &&
    !has('@yaks/release') && !shipped['@yaks/platform']?.includes('./cli')
  ) extra.push('@yaks/release')
  return extra.length ? { ...config, plugins: [...plugins, ...extra] } : config
}

/** The database a config names. `DB_PATH` is the other way to give it, for a
 * service file that would rather set it in the environment. Neither has a
 * default, because the path anybody would pick as one is somebody's live
 * graph. */
export let dbOf = (
  config: Config,
  env: (name: string) => string | undefined = (n) => system.env.get(n),
): string => {
  let db = config.db ?? env('DB_PATH')
  if (!db) {
    throw new Error(
      'a host needs a database: `db` in the config, or DB_PATH in the ' +
        'environment — there is no default',
    )
  }
  return db
}
