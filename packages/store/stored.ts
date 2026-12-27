// What a store lends the facets of its plugins: what any host lends an app
// store's (./lent.ts), and what a store object has besides. The address and
// commands arrive on later requests, so a facet reads them when it runs.
import { signed } from '@yaks/api'
import type { Bundle, Graph, Plugin } from '@yaks/graph'
import type { ToolDef, Tools } from '@yaks/tools/declared'
import type { Kernel, Lent } from './lent.ts'
import type { Context } from './store-expiry.ts'

/** A store as its own facets reach it, over the bindings `E` of its host. */
export type Stored<E = unknown> = Lent & {
  /** the write log's hook, which keeps a keyed write's answer as it commits
   * (@yaks/api/graph) */
  log: Plugin
  /** The app view this temporary store runs, separate from live routing. */
  context?: Context
  env: E
  /** the platform's own directory store, rather than an app's */
  meta: boolean
  /** the app this store holds, or null while it holds none */
  app: string | null
  /** the address a letter leaves this store under, asked at send time */
  mail: () => string | null
  /** the store's graph, whose writes are the kernel's own: the platform's
   * bookkeeping, which no person's level is asked about */
  graph: Graph
  /** a write as somebody (null: nobody signed in), held to what they may
   * write here as if they had sent it themselves; `via` is what it came
   * through, which its rows' `created.via` names: the transcript whose turn
   * a model's command ran in */
  as: (
    who: string | null,
    bundles: Bundle[],
    via?: string,
  ) => Promise<Bundle[]>
  /** the app's own commands, as its manifest declares them now
   * (@yaks/tools/declared) */
  commands: () => Tools
  /** A model's recorded call, authorized as the author of its turn. */
  command: (
    name: string,
    def: ToolDef,
    call: Bundle,
    input: Bundle,
  ) => Promise<Bundle[]>
  /** a failure noted in the app's break log and reported, never thrown */
  broke: (what: string, error: unknown) => void
  /** the store's clock, which its own decisions read the hour by */
  now: () => number
}

/** What a store object is asked for as it lends itself. */
export type StoredHost<E> =
  & Pick<Stored<E>, 'mail' | 'commands' | 'command' | 'manifest' | 'broke'>
  & {
    name: () => string
    app: () => string | null
    meta: () => boolean
    context: () => Context | undefined
    env: () => E
    directory: () => Lent['directory']
    kernel: () => Kernel | undefined
    /** the store's graph as its callers write it, guard and all */
    graph: () => Graph
    /** a graph whose writes are the kernel's own (./kernel-writes.ts) */
    kernelGraph: (graph: Graph) => Graph
    /** the app was used */
    used: () => void
    now: () => number
    log: () => Plugin
  }

/** A store as its facets reach it, over the graph they are built with. A write
 * as somebody goes through `apply()` the way their own request would. */
export let storedOf =
  <E>(host: StoredHost<E>): (graph: Graph) => Stored<E> => (graph) => {
    let directory = host.directory(), kernel = host.kernel()
    return {
      context: host.context(),
      env: host.env(),
      meta: host.meta(),
      ...(directory ? { directory } : {}),
      app: host.app(),
      mail: host.mail,
      graph: host.kernelGraph(graph),
      as: async (who, bundles, via) => {
        let applied = await host.graph().apply(
          signed(bundles, {
            ...(who ? { by: who } : {}),
            // Only a model's command says what it came through: its turn.
            ...(via ? { via, turn: via } : {}),
          }),
        )
        host.used()
        return applied
      },
      commands: host.commands,
      command: host.command,
      manifest: host.manifest,
      broke: host.broke,
      now: host.now,
      name: host.name(),
      ...(kernel ? { kernel } : {}),
      log: host.log(),
    }
  }
