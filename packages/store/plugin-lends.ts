// What a store lends the plugins it composes: the options each is bound with
// beside its configured ones, and the host its facets run on. The object
// lends its marks, bindings and clock; what belongs to a package this one
// cannot reach is handed in by plugin name.
import type { Lent as Embeds } from '@yaks/embedding/effects'
import type { Options as Embedding } from '@yaks/embedding/graph'
import type { Blobs } from '@yaks/blob'
import { lent } from '@yaks/durable-object/compose'
import type { Plugin } from '@yaks/graph'
import type { Binding } from '@yaks/host/assembly'
import { type AppAbout, copied } from '@yaks/platform/app-letters'
import type { Rousing } from '@yaks/wake'
import { defect } from '@yaks/workerd/defects'
import { type Lend, lends, type Lent } from './lent.ts'
import type { StoreKind } from './store-words.ts'

/** What the store has been told of the app it holds, by its mark. */
type Told = (key: 'app' | 'space' | 'mail' | 'phone' | 'bcc') => string | null

/** What a host lends the options of its store's plugins. */
export type PluginLendsHost = {
  read: Told
  /** the workers the store may ring, by name */
  workers: () => Record<string, unknown>
  /** the domain the host's letters leave from */
  domain: () => string
  /** arms again a stopped wake whose condition holds */
  rousing: Rousing
  /** whether a model is bound; without one no embedding run is owed */
  embeds: () => boolean
  /** the image index a search reads, where the store has one */
  images: NonNullable<Embedding['image']>
  /** whether the store's words are searched from outside */
  searched: () => boolean
  /** what the host alone has for a plugin, by the plugin's name */
  beside: Record<string, () => Record<string, unknown> | undefined>
}

/** Each plugin's options on one graph of the store. `vectors` is what the
 * main graph embeds with; a branch embeds nothing. */
export type PluginLends = (
  store: Lent & { log: Plugin },
  vectors?: Pick<Embedding, 'embedder' | 'owes'> & Embeds,
) => Lend

/** Bind each plugin's configured options to what its store lends it. */
export let pluginLends =
  (host: PluginLendsHost): PluginLends => (store, vectors = {}) => {
    let own: PluginLendsHost['beside'] = {
      '@yaks/api': () => ({ log: store.log }),
      '@yaks/durable-object': () => ({ workers: host.workers() }),
      '@yaks/mail': () => ({
        domain: host.domain(),
        from: () => host.read('mail'),
        // The owner's copy, which also turns on `mail_copy`: a change rebuilds
        // (@yaks/directory/app-serving-authority).
        bcc: copied(host.read('bcc')),
      }),
      '@yaks/wake': () => ({ rousing: host.rousing }),
      '@yaks/embedding': () => ({
        ...vectors,
        pooled: host.embeds(),
        image: host.images,
      }),
      '@yaks/platform': () => ({ searched: host.searched() }),
    }
    let lend = lends(store)
    return (plugin, configured) => ({
      ...lend(plugin, configured),
      ...own[plugin]?.(),
      ...host.beside[plugin]?.(),
    })
  }

/** What a host lends the facets of its store's plugins. */
export type StoreLoanHost =
  & Pick<Binding['host'], 'vault' | 'senders' | 'embedders'>
  & {
    name: string
    kind: StoreKind
    blobs: Blobs
    read: Told
    /** whether the store runs a preview of its app */
    preview: () => boolean
  }

/** The host a store's plugins run on, its main graph's and each branch's. */
export let storeLoan = (
  { name, kind, blobs, read, preview, ...own }: StoreLoanHost,
): Binding['host'] => ({
  ...lent(read('app') ?? name, blobs),
  ...own,
  ...name
    ? {
      stack: {
        kind,
        name,
        // What a worker sends this app's letters and texts by.
        ...kind == 'app'
          ? {
            about: (): AppAbout => ({
              store: name,
              app: read('app'),
              preview: preview() ? name : null,
              space: read('space'),
              mail: read('mail'),
              phone: read('phone'),
              bcc: read('bcc'),
            }),
          }
          : {},
      },
    }
    : {},
  end: () => {
    throw new Error('a store does not host processes')
  },
  report: (error, context) =>
    defect(error, {
      request: context?.during?.request ?? 'plugin',
      store: name,
    }),
})
