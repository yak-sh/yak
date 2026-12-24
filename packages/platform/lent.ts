import type { Letter } from './directory-letter.ts'
import type { Host } from './host.ts'
import type { Host as Running } from '@yaks/host'
// What a host lends an app store's own graph facets: the work a committed
// write owes where the store runs. yaks.app's Store lends its own (workers/yak
// graph.ts `Stored`); another host lends what it has.
import type { Blobs, Loaded } from '@yaks/blob'
import type { Handler } from '@yaks/effects'
import type { Telling } from '@yaks/fts/telling'
import type { Bound, Bundle, Comp, Graph, Tx } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import type { VocabDoc } from '@yaks/vocab'
import type { PdfMetadata } from './pdf-metadata.ts'
import type { Hashed } from './hashed.ts'
import type { Assets, Packing } from './fingerprint.ts'
import type { Kept } from '@yaks/esbuild/file'
import type { LocalWorker } from './local-worker-type.ts'
import type { AppModels } from './model-effects.ts'
import type { Asked as ModelRequest } from './model-routes.ts'

/** What a child stack tells the kernel that runs it, once a write has
 * committed. */
export type Kernel = {
  /** whether the kernel keeps an entity for this store; it is told nothing
   * before */
  known: () => boolean
  /** the bytes the store holds (@yaks/directory/weigh) */
  held: (bytes: number) => Promise<unknown>
  /** the bytes it last told, kept beside the graph */
  mark: { get: () => string | null; put: (bytes: string) => void }
  /** someone's data in the store changed */
  changed: () => void
  /** the words the store holds, where its kernel searches across stores
   * (@yaks/fts/telling) */
  words?: Telling
  /** keep the store up for work behind a write's answer */
  wait: (work: Promise<void>) => void
  /** hear a report that failed */
  failed: (error: unknown, request: string) => void
}

export type Lent = {
  /** the store's name: an app's address, or the platform's own store */
  name: string
  now?: () => number
  /** Deployment addresses and post-commit delivery for the directory. */
  directory?: {
    host?: Host
    /** the child stacks the directory keeps, by kind and name */
    children?: Children
    /** wake what a space restored from the trash runs for itself */
    revived?: (space: string) => Promise<void>
    chat?: {
      user: (via: string) => string | undefined
      admit: (
        tx: Tx,
        row: Bundle,
        now: number,
        seated: (dm: Comp) => boolean | Promise<boolean>,
      ) => Bundle | null | Promise<Bundle | null>
    }
    letters?: (letters: Letter[]) => Promise<unknown>
    ownersLeft?: (space: string, seats: string[]) => Promise<void>
    reseated?: (space: string) => Promise<void>
  }
  /** the kernel this store reports to, lent to a child stack that has one */
  kernel?: Kernel
  /** the app's manifest, its `vocab.json`, as deployed now */
  manifest: () => VocabDoc
  /** the platform's own job a rule's row asks for by name (a sweep its wake
   * row's kind names, a held number's month), lent only by the store that
   * keeps the platform's schedules */
  job?: (name: string, row: Bound) => Promise<undefined>
  /** a file of the app's release by its path from the release's root
   * (`/index.html`), or null where it has none, lent by a host that serves
   * the release's files beside its store (@yaks/serving/files-routes); yaks.app
   * serves them from R2 at its gateway instead */
  file?: (path: string) => Promise<Loaded | null>
  /** the release's scripts as modules of their own (./hashed.ts), lent by a
   * host that compiles them where it serves the release's files: what they
   * are as the release stands, null where its pages load their scripts as
   * written, and the store each module and package module is read from */
  modules?: {
    hashed: () => Promise<Hashed | null>
    store: Pick<Kept, 'read'>
    /** the pack of a page's modules from its roots (./hashed.ts
     * `packFor`), where the host packs */
    pack?: (roots: string[], assets: Assets) => Promise<Packing | null>
  }
  /** the release's own worker, lent by a host that runs it where it serves
   * the release's files (@yaks/serving/worker-routes) */
  worker?: LocalWorker
  /** the graph this package's own effects write the store's bookkeeping
   * through, the host's own where it lends none */
  graph?: Graph
  /** Providers and metering for this app's session effects. */
  appModels?: () => AppModels | undefined | Promise<AppModels | undefined>
  /** Turn a request at the model route into an authenticated app request. */
  modelRequest?: (request: Request) => Promise<ModelRequest>
  /** The bytes behind this app’s upload door, if separate from host artifacts. */
  uploadBlobs?: () => Blobs | Promise<Blobs>
  /** Parse PDF metadata outside the process that owns the graph. */
  pdfMetadata?: (body: ReadableStream<Uint8Array>) => Promise<PdfMetadata>
}

/** The options each of these facets is bound with. */
export type Options = { store: Lent }

/** What a host lends a store it keeps no ledger beside: the store's name and
 * its app's manifest, and nothing owed once a write commits. It has no kernel
 * to tell, nothing embeds its texts, and the write log is the host's own (@yaks/api's graph facet keeps a keyed write's answer). */
/// bare('recipes', {}).name -> 'recipes'
/// bare('recipes', { $defs: {} }).manifest() -> { $defs: {} }
export let bare = (name: string, manifest: VocabDoc): Lent => ({
  name,
  manifest: () => manifest,
})

/** What each plugin of a store is bound with: its configured options, and the
 * store. An option of its own named `store` stands (@yaks/openai's). */
/// lends(bare('a', {}))('@yaks/directory', {}).store.name -> 'a'
/// lends(bare('a', {}))('@yaks/doc', {}).store.name -> 'a'
/// lends(bare('a', {}))('@yaks/openai', { store: false }) -> { store: false }
export let lends = (store: Lent): Lend => (_plugin, options) => ({
  store,
  ...options,
})

/** A host's plugin options, with what it lends beside them (@yaks/host
 * `Binding.options`). */
export type Lend = <O extends Record<string, unknown>>(
  plugin: string,
  options: O,
) => O

/** Where a store's uploads are: the upload door's own bytes where the host
 * lends them, else the host's artifacts. */
export let uploadsOf =
  (host: Pick<Running, 'artifacts'>, store: Lent) =>
  (): Blobs | Promise<Blobs> =>
    store.uploadBlobs ? store.uploadBlobs() : host.artifacts

/** A handler that is the store's own upkeep, not anyone's use of it: a host
 * that measures use does not count its run (yaks.app's dormancy). */
export let maintenance = (run: Handler): Handler & { maintenance: true } =>
  Object.assign(run, { maintenance: true as const })
