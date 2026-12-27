// What erasing for good asks of the host a directory runs on, beside what its
// domains do: the buckets and stores it empties, and the acts of other parts of
// the host.
import type { Bucket, Objects } from '@yaks/blob'
import type { purgeParts } from '@yaks/blob'
import type { AppAccount } from '@yaks/cloudflare/app-scripts'
import type { Vaulting } from '@yaks/connections/vault'
import type { Door } from '@yaks/durable-object/door'
import type { Bundle } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import type { Subdomains } from '@yaks/mail/domains'
import type { Keeping } from '@yaks/phone/number-host'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/store/meta'
import type { DomainsHost } from './domains-host.ts'

/** An app beside where its bytes are kept. */
export type Pinned = { prefix: string; app: App }

/** The reads of an app's releases (@yaks/release/written), lent because
 * @yaks/release is built on this package. */
export type Releases = {
  /** the paths an app's files are held at */
  holding: (raw: Objects, dir: Directory, app: App) => Promise<string[]>
  /** the hashes of every byte an app names */
  contentOf: (
    dir: Directory,
    raw: Objects,
    prefix: string,
    app: App,
  ) => Promise<string[]>
  /** hands `retire` the pinned bytes none of `apps` names; how many */
  pruned: (
    dir: Directory,
    raw: Objects,
    apps: Pinned[],
    now: number,
    retire: (keys: string[]) => Promise<void>,
  ) => Promise<number>
}

/** The host a directory's spaces, apps and accounts are erased on. */
export type ErasingHost = DomainsHost & AppAccount & Vaulting & {
  BLOBS: Bucket & Parameters<typeof purgeParts>[1]
  /** where hosted model calls keep their requests and answers */
  MODEL_RECEIPTS?: Bucket
  STORE?: Children
  meta: () => Meta
  /** a store by its name */
  store: (name: string) => Door
  releases: Releases
  /** empties a store that began from an app's sample */
  cleared: (store: string) => Promise<unknown>
  /** the phone numbers spaces hold, and their carrier */
  numbers: () => Keeping
  /** the mail at spaces' own subdomains */
  spaceMail: (dir: Directory) => Pick<Subdomains<Space>, 'remove'>
  purgeTunnel: (dir: Directory, space: Space, who: Who) => Promise<unknown>
  /** erases what a space keeps outside the directory: its Operator's store and
   * its members' workbenches */
  wiped: (space: Space) => Promise<void>
  /** ends a person's sign-ins, grants and open connections, and erases what
   * those kept */
  signedOut: (person: string) => Promise<void>
  /** tells a person what they reach changed */
  reachChanged: (person: string) => Promise<unknown>
  /** ./trashing.ts, over this host */
  trashSpace: (
    dir: Directory,
    space: Space,
    who: Who,
    kept?: boolean,
  ) => Promise<void>
  rehoming: (
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
  ) => Promise<Bundle[]>
}
