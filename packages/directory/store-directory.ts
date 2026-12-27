// The directory as the store of one app reaches it: its client, the transport an
// invocation shares, and what the store asks of it when it erases for good. The
// host lends its fetch, its Git storage and the serving copy it reads.
import type { Bucket } from '@yaks/blob'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { dropUploads } from '@yaks/blob/upload-erase'
import type { Clock } from '@yaks/fp'
import type { GitLoan } from '@yaks/git/app-source'
import { Refused } from '@yaks/graph/errors'
import { r2Objects } from '@yaks/platform/bucket'
import type { Erasing } from '@yaks/store/graph-trash'
import { caught, invocationKey } from '@yaks/workerd/defects'
import { type Directory, directory } from './directory.ts'
import { type copyOf, servingDirectory } from './directory-copy.ts'
import { outbox, rowsErased, rowsKey } from './erasure-outbox.ts'

/** What a store object lends its reach to the directory. */
export type StoreDirectoryHost = {
  /** whether the directory is bound */
  bound: () => boolean
  /** the app the store holds, once told */
  app: () => string | null
  name: () => string | null
  /** asks the directory, its answers shared or one invocation's */
  fetch: (
    request: Request,
    scope: 'shared' | 'invocation',
  ) => Promise<Response>
  git: () => GitLoan | undefined
  copy: () => ReturnType<typeof copyOf> | undefined
  clock: () => Clock
  bucket: () => Bucket | undefined
  /** whether this store records what it erases, for a backup to leave out */
  records: () => boolean
  /** reads the directory live */
  read: Parameters<typeof outbox>[0]['read']
}

/** One store's reach to its directory. */
export type StoreDirectory = {
  client: () => Directory
  /** the directory over its serving copy, one for each invocation: the reads
   * of several readers travel together, their answers and revisions apart */
  transport: () => ReturnType<typeof servingDirectory>
  /** erases uploads' bytes out of the app's own prefix in the bucket,
   * answering how many that freed */
  drop: (shas: string[]) => Promise<number>
  /** what the app erases for good, recorded for a restored backup to leave
   * out */
  erasing: () => Erasing | undefined
}

/** The directory the store `host` lends reaches. */
export let storeDirectory = (host: StoreDirectoryHost): StoreDirectory => {
  let transports = new WeakMap<object, ReturnType<typeof servingDirectory>>()
  let bound = () => {
    if (!host.bound()) throw new Refused('directory unavailable')
  }
  let client = () => {
    bound()
    return directory({ fetch: (req) => host.fetch(req, 'shared') }, {
      git: host.git(),
      copy: host.copy(),
      time: host.clock(),
    })
  }
  return {
    client,
    transport: () => {
      let owner = invocationKey()
      let held = owner && transports.get(owner)
      if (held) return held
      bound()
      let made = servingDirectory(
        { fetch: (req) => host.fetch(req, 'invocation') },
        { copy: host.copy(), time: host.clock() },
      )
      if (owner) transports.set(owner, made)
      return made
    },
    drop: async (shas) => {
      let app = host.app(), bucket = host.bucket()
      if (!app || !bucket) return 0
      let held = await client().appAt(app)
      if (!held) throw new Refused('The app is unavailable.')
      return await dropUploads(
        r2Objects(bucket),
        blobPrefix(held.space, held.app),
        shas,
      )
    },
    erasing: () => {
      let app = host.app()
      if (!host.records() || !app || !host.bound()) return
      let store = host.name() ?? ''
      let box = outbox({
        read: host.read,
        apply: (entities, headers) => client().stamp({ entities }, headers),
      }, { now: () => host.clock().now() })
      return (eids) => {
        let of = rowsKey(app, store, eids)
        return {
          record: (erased, uploads) =>
            box.record(of, rowsErased(app, erased, uploads)),
          // It is gone either way: the day's trash sweep says so again.
          finish: () =>
            box.finish(of).catch((why) =>
              caught(why, { request: 'finish a backup erasure', store })
            ),
        }
      }
    },
  }
}
