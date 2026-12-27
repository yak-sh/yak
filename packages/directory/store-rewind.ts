// The directory's rewind (./directory-rewind.ts) over the store object that
// holds it: its marks and revisions in the store's memory, its fence through
// the store's fences, and the file put back through the object's bookmarks.
import type { Bookmarked } from '@yaks/durable-object/bookmarks'
import type { Clock } from '@yaks/fp'
import { caught } from '@yaks/workerd/defects'
import {
  type DirectoryRewind,
  directoryRewind,
  type RewindHost,
} from './directory-rewind.ts'
import type { StoreFences } from './store-fences.ts'

/** What a store object lends the directory's rewind. */
export type StoreRewindHost = {
  /** where a restore keeps what it carries, if the store has a bucket */
  bucket: () => RewindHost['bucket'] | undefined
  clock: () => Clock
  confirming: RewindHost['confirming']
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  storage: () => Bookmarked & { sync?: () => Promise<void> }
  /** runs a write in the store's transaction */
  tx: (body: () => void) => void
  /** runs a write, forgetting what memory held if it fails */
  forgetting: (body: () => void) => void
  fences: StoreFences
  /** the restore is scheduled, or may be: restarts the object */
  moved: () => Response
  /** keeps the object running until work ends */
  keep: (work: Promise<void>) => void
}

/** The rewind of the directory a store holds, made once it has a bucket and a
 * name, and undefined until then. */
export let storeRewind = (
  host: StoreRewindHost,
): () => DirectoryRewind | undefined => {
  let { fences } = host
  let made: DirectoryRewind | undefined
  return () => {
    let bucket = host.bucket(), name = host.read('name')
    if (!bucket || !name) return undefined
    return made ??= directoryRewind({
      bucket,
      name,
      clock: host.clock(),
      confirming: host.confirming,
      mark: () => JSON.parse(host.read('rewind') ?? 'null'),
      keep: async (mark) => {
        host.write('rewind', JSON.stringify(mark))
        await host.storage().sync?.()
      },
      epoch: () => fences.leases()?.epoch ?? 0,
      fence: (write) => {
        let copy = fences.copy()
        return copy
          ? fences.fenced(copy, write, 'directory restore')
          : write(fences.committed() + 1)
      },
      stand: ({ revision, epoch }, mark) =>
        host.forgetting(() =>
          host.tx(() => {
            host.write(
              'directory-revision',
              String(Math.max(revision, fences.committed())),
            )
            if (!mark) return
            // The fences the file came back with were confirmed long ago.
            host.write('directory-fences', '[]')
            let was = fences.leases()
            host.write(
              'regional-route-leases',
              JSON.stringify({
                epoch: Math.max(epoch ?? 0, was?.epoch ?? 0),
                until: was?.until ?? {},
              }),
            )
            host.write('rewind', JSON.stringify(mark))
          })
        ),
      current: async () => await host.storage().getCurrentBookmark!(),
      move: async (bookmark) => {
        try {
          await host.storage().onNextSessionRestoreBookmark!(bookmark)
        } catch (error) {
          // It may be scheduled all the same. The mark on the next incarnation
          // says which file it has.
          caught(error, { request: 'schedule directory restore' })
        }
        return host.moved()
      },
      behind: host.keep,
      failed: (error, request) => caught(error, { request }),
    })
  }
}
