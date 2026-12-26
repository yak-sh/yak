// Composition configuration. A concrete host interprets its storage locator.
import type { FacetName } from './facets.ts'
import { CallError } from '@yaks/tools/errors'
import { prefixes } from '@yaks/id'
import type { Vocab } from '@yaks/vocab'
import { type Format, format } from '@yaks/fp/lens'

/** The changes `yak.json` has made, each a lens step its reader runs an older
 * file through. A change to {@link Config}'s shape adds its step here; there
 * has been none that a reader has to translate. */
export let configFormat: Format = format('@yaks/host', [])
/** The options a config passes to one plugin, given to each of that plugin's
 * exported factories as the second argument, after the host. A value written
 * `{"secret": "NAME"}` is that secret's value, read every time it is accessed
 * ({@link revealed}), so a config names a secret without holding one — and
 * a factory that re-reads its options picks up a secret written after the host
 * started. A runtime that holds bindings lends one written `{"binding":
 * "NAME"}` the same way. */
export type Options = Record<string, unknown>

/** A plugin a config names: a bare specifier, or one with options and chosen words. */
export type Plug = string | {
  use: string
  with?: Options
  words?: string[]
  /** The facets this host composes; omitted takes all exported facets. */
  facets?: FacetName[]
}

/** A resolved plugin, its options and optional word and facet selections. */
export type Configured = [string, Options, string[]?, FacetName[]?]

/** A worker beside a stack: it opens no database, and runs the effects its
 * plugins declare, taken from the stack's own door. */
export type Worker = {
  /** Kept ready, for runs a person waits on. A machine may hold each to a
   * short time: under 30 seconds on Cloudflare. */
  realtime?: boolean
  /** The plugins whose `./effects` it composes, with their `./vocab`. One that
   * says no options takes the stack's own for it, `words` names the effects it
   * takes where that is not all, and `facets: ["vocab"]` lends it words
   * alone. `facets: ["graph"]` names a provider: the worker is lent its
   * senders, texters, chatters and embedders. */
  plugins: Plug[]
}

/** A config file: where the graph lives, and what reads and writes it. */
export type Config = {
  /** the last change of this format the file holds ({@link configFormat}) */
  $speaks?: Record<string, string>
  /** Systemd unit templates rolled by `yak restart`. A worker selects its
   * entry with `yak work --process <unit>`; omitted roles takes all duties
   * except those explicitly excluded. Optional entries roll only if active. */
  processes?: {
    unit: string
    roles?: string[]
    except?: string[]
    optional?: boolean
  }[]
  /** Explicit connector bindings for file-and-command workspace targets. */
  workspaces?: {
    connectors: Record<string, { use: string; with?: Record<string, unknown> }>
    receipts: string
  }
  /** Sandbox adapters, separate from computer connection transports. */
  sandboxes?: import('./sandboxes.ts').Configuration & {
    defaultProvider?: string
    /** The Git repository a sandbox's checkout comes from, and the branch
     * (`main` by default) whose tip a new one starts at. `token` names the
     * variable a sandbox's commands hold its push credential in. */
    origin?: { url: string; branch?: string; token?: string }
  }
  /** the SQLite file, or `:memory:` for a graph that lasts as long as the
   * process. Required — a host never guesses a database. */
  db?: string
  /** Report to this durable spool without opening the tracker graph. */
  tracker?: { spool: string; commit?: string }
  /** the plugin packages, by import specifier. A relative specifier is
   * resolved against the config file itself; `{use, with, words, facets}` names one
   * with options and an optional list of its vocabulary definitions. Omitted
   * `words` takes its whole vocabulary; `[]` takes none of its definitions.
   * `facets` restricts which subpaths are imported; omitted takes all. */
  plugins?: Plug[]
  /** Which packages this host imports for a facet, within the roles it
   * serves and each entry's selection. Omitted facets keep their usual selection. */
  facets?: Partial<
    Record<'routes' | 'ui' | 'effects', string[] | { except: string[] }>
  >
  /** Disable graph-facet caller attribution. Route facets can still identify
   * a request through their `arrived` contribution. */
  authenticate?: false
  /** the kinds of child stack this one serves, each by its own config: a
   * Worker whose one object class opens a recipe app's store and the
   * platform's directory alike gives each kind its own plugins. A child reads
   * its kind's; this config's own `plugins` are what serves them. */
  stacks?: Record<string, Config>
  /** on a kind in `stacks`: the module that makes each child of it, giving its
   * plugins and what that child alone holds, such as an app's release
   * (@yaks/cli/stack `StackModule`) */
  use?: string
  /** the workers that run some of this stack's effects outside the process
   * that keeps its store, by name. Naming a plugin here takes its effects'
   * code out of that process; the plugin stays in `plugins`, whose words say
   * what a commit owes. The machine plugin makes each one (./workers.ts). */
  workers?: Record<string, Worker>
  /** what `yak serve` listens on (default @yaks/api's `PORT`) */
  port?: number
  /** which interface it binds (default @yaks/api's `HOSTNAME`, this machine
   * alone; `0.0.0.0` offers it to every network the machine is on) */
  hostname?: string
  /** whether the store mints a short human-readable number beside each entity
   * id, in the series of the letter its component declares (@yaks/id). Opt-in:
   * left out, no entity gets one, because a number exists for a person to type
   * and most hosts have nobody typing. */
  numbers?: boolean
  /** what the MCP server calls itself (default `yak`) */
  name?: string
  /** the person who works at this machine, as any id the graph resolves (an
   * eid, a human id, a name). What they type here is signed with them: a
   * prompt their harness's transcript marks as typed (@yaks/session
   * `service`), a line typed into the harness's terminal (@yaks/harness), and
   * a command line run at a terminal that names no session (./local.ts
   * `signer`). Left out, nothing is signed as a person: a machine never
   * guesses who is at its keyboard (./host.ts `person`). */
  person?: string
  /** how long this process's lease on a duty, or its claim on an effect
   * run, stands before another process may take it over, in milliseconds
   * (default 30_000 for a duty, 60_000 for a run). A holder still doing the
   * work renews it on a timer; one that was killed leaves a lease that
   * expires, which is how a second long-running process takes over without
   * anybody having to reap the first. */
  lease?: number
  /** Last generation of writes that can trigger effects. Client writes are
   * generation zero. Each effect adds one. Defaults to two. */
  depth?: number
  /** whether this process runs its duties: the effect pool, each plugin's
   * `./service`, and the start-up passes a plugin holds a lease for (default
   * true). `false` takes no lease, works no effects and runs none of them, so
   * the process answers what it is asked and nothing else — what its writes
   * owe is left written down for a process that does — what `yak --no-duties`
   * sets. */
  duties?: boolean
}

/** How a config's store numbers its entities (@yaks/sqlite `Numbering`):
 * not at all, or in the series of each letter a component declares (@yaks/id).
 *
 * ```ts
 * import { numbering } from '@yaks/host/config'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * const vocab = loadVocab({
 *   $defs: {
 *     task: { component: true, prefix: 'T', properties: {} },
 *     edge: { component: true, properties: {} },
 *   },
 * })
 * equal(numbering(vocab, undefined), false)
 * equal(numbering(vocab, true), { task: 'T' })
 * ```
 */
export let numbering = (
  vocab: Vocab,
  numbers: Config['numbers'],
): false | Record<string, string> => numbers ? prefixes(vocab) : false

/** The package a plugin entry names. */
export let used = (plug: Plug): string =>
  typeof plug == 'string' ? plug : plug.use
/** The options passed to its factories. */
export let given = (plug: Plug): Options =>
  typeof plug == 'string' ? {} : plug.with ?? {}
/** The definitions selected from its vocabulary, or all when omitted. */
export let chosen = (plug: Plug): string[] | undefined =>
  typeof plug == 'string' ? undefined : plug.words

/** The facets selected for this host, or all when omitted. */
export let facetsOf = (plug: Plug): FacetName[] | undefined =>
  typeof plug == 'string' ? undefined : plug.facets

/** Whether the host includes a plugin when it loads a facet. */
export let includesFacet = (
  config: Config,
  plugin: string,
  facet: FacetName,
): boolean => {
  if (facet != 'routes' && facet != 'ui' && facet != 'effects') return true
  let selection = config.facets?.[facet]
  return Array.isArray(selection)
    ? selection.includes(plugin)
    : !selection?.except.includes(plugin)
}

/** How a host reads what a config names without holding: each kind of
 * reference (`secret`, `binding`) it can read, by the name written in it. */
export type Reveal = Partial<
  Record<'secret' | 'binding', (name: string) => unknown>
>

// Only data is looked into: an instance a host passed in keeps its prototype.
let plain = (value: unknown): value is object =>
  !!value && typeof value == 'object' &&
  [Object.prototype, Array.prototype, null].includes(
    Object.getPrototypeOf(value),
  )

// The kind and name of a reference, `{"secret": "NAME"}`, when the object
// holds nothing else and the host reads that kind.
let reference = (value: unknown, reveal: Reveal) => {
  if (!plain(value) || Array.isArray(value)) return
  let [entry, ...rest] = Object.entries(value)
  if (!entry || rest.length || typeof entry[1] != 'string') return
  let read = reveal[entry[0] as keyof Reveal]
  if (read) return () => read(entry[1] as string)
}

/**
 * Options with each reference in them read by `reveal` at the moment it is
 * accessed, so a value that arrives after the host started is read the next
 * time. A reference whose kind the host does not read stays as written.
 *
 * ```ts
 * import { revealed } from '@yaks/host/config'
 * import { equal } from '@yaks/testing'
 *
 * let env: Record<string, unknown> = { TOKEN: 't' }
 * let options = revealed(
 *   { token: { secret: 'TOKEN' }, mail: { binding: 'MAIL' }, base: 'x' },
 *   { secret: (name) => env[name] },
 * ) as Record<string, unknown>
 * equal(options, { token: 't', mail: { binding: 'MAIL' }, base: 'x' })
 * env.TOKEN = 'u'
 * equal(options.token, 'u')
 * ```
 */
export let revealed = (value: unknown, reveal: Reveal): unknown => {
  // A whole value written as a reference has no parent object to define a
  // getter on, so it is read here, once.
  let read = reference(value, reveal)
  if (read) return read()
  if (!plain(value)) return value
  let out = (Array.isArray(value) ? [] : {}) as Record<string, unknown>
  for (let [k, v] of Object.entries(value)) {
    let later = reference(v, reveal)
    if (later) {
      Object.defineProperty(out, k, {
        get: later,
        enumerable: true,
        configurable: true,
      })
    } else out[k] = revealed(v, reveal)
  }
  return out
}

/** A {@link Reveal} that reads every kind from one record by name: a Worker's
 * env, which holds its secrets and its bindings alike. */
export let holding = (held: object): Reveal => {
  let read = (name: string) => (held as Record<string, unknown>)[name]
  return { secret: read, binding: read }
}

/** Live bindings with a second source taking precedence for its own keys. */
export let overlaid = <Base extends object, Extra extends object>(
  base: Base,
  extra: () => Extra,
): Base & Extra => {
  let source = (key: PropertyKey) => {
    let top = extra()
    return Object.hasOwn(top, key) ? top : base
  }
  return new Proxy({} as Base & Extra, {
    get: (_, key) => Reflect.get(source(key), key),
    set: (_, key, value) => Reflect.set(base, key, value),
    has: (_, key) => Reflect.has(source(key), key),
    ownKeys: () => [
      ...new Set([...Reflect.ownKeys(base), ...Reflect.ownKeys(extra())]),
    ],
    getOwnPropertyDescriptor: (_, key) => {
      let own = Reflect.getOwnPropertyDescriptor(source(key), key)
      return own && { ...own, configurable: true }
    },
  })
}

/** Each plugin a config names, with its options, each reference among them
 * read by `reveal` when accessed. */
export let configured = (config: Config, reveal: Reveal = {}): Configured[] =>
  (config.plugins ?? []).map((plug) => [
    used(plug),
    (Object.keys(reveal).length
      ? revealed(given(plug), reveal)
      : given(plug)) as Options,
    chosen(plug),
    facetsOf(plug),
  ])

/**
 * Refuse a store whose data requires a plugin this config does not compose:
 * one it does not list, or lists with its graph facet left out, which is where
 * a plugin's writes are shaped. A requirement `<plugin>#<option>` also needs
 * that option set to true. `requirements` is what the store recorded
 * (@yaks/sqlite `requirements`), and the error names every one missing.
 *
 * ```ts
 * import { meet } from '@yaks/host/config'
 * import { throws } from '@yaks/testing'
 *
 * meet({ plugins: ['@yaks/blob'] }, ['@yaks/blob'])
 * await throws(
 *   () => meet({ plugins: ['@yaks/doc'] }, ['@yaks/blob', '@yaks/journal']),
 *   'requires @yaks/blob and @yaks/journal,',
 * )
 * let packed = { use: '@yaks/blob', with: { packed: true } }
 * meet({ plugins: [packed] }, ['@yaks/blob', '@yaks/blob#packed'])
 * await throws(
 *   () => meet({ plugins: ['@yaks/blob'] }, ['@yaks/blob#packed']),
 *   'requires @yaks/blob#packed,',
 * )
 * ```
 */
export let meet = (config: Config, requirements: readonly string[]): void => {
  let composed = new Set(
    (config.plugins ?? []).filter((p) => facetsOf(p)?.includes('graph') ?? true)
      .flatMap((p) => [
        used(p),
        ...Object.entries(given(p)).flatMap(([option, on]) =>
          on === true ? [`${used(p)}#${option}`] : []
        ),
      ]),
  )
  let missing = requirements.filter((p) => !composed.has(p))
  if (missing.length) throw new Unmet(missing)
}

// `a`, `a and b`, `a, b and c`.
let listed = (names: string[]) =>
  names.length == 1
    ? names[0]
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** A store requires plugins its opener's config does not compose. */
export class Unmet extends CallError {
  constructor(public plugins: string[]) {
    let one = plugins.length == 1
    super(
      'config',
      `this store requires ${listed(plugins)}, which this config does not ` +
        `compose: list ${one ? 'it' : 'them'} in plugins, with the option ` +
        'after any `#` set to true, or, if ' +
        `${one ? 'it was' : 'they were'} removed on purpose, drop the ` +
        `store's ${one ? 'requirement' : 'requirements'} (@yaks/sqlite ` +
        'REQUIRED)',
    )
    this.name = 'Unmet'
  }
}
