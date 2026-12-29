// A private scratch directory for one recovery attempt, over the target the
// night will be put in. Names from the backup never become filesystem paths.
// The target owns the lifecycle of the other isolated resources (buckets,
// vault and workbenches).
import type { Graph } from '@yaks/graph'
import type { Driver } from '@yaks/sql'
import { makeTempDir, remove } from '@yaks/file/io'
import type { StoreAddress } from './restore.ts'
import { open, type Opened } from '@yaks/sqlite/db'
import type {
  StagedPlatform,
  StagedStore,
  Workspace,
} from './restore-platform.ts'
import type { Found } from './restore-run.ts'
import { stagedGraphs, stagedStore } from './restore-stores.ts'

/** Where a restored night is put: a directory (./restore-disk.ts) or a held
 * Worker's empty account (./restore-remote.ts). One target serves one night's
 * attempt. */
export type Target = {
  /** what the night is staged into, beside the stores */
  resources: Omit<Workspace, 'store'>
  /** Take the staged stores, each read from its own database, and whatever
   * of the resources was held back until now. */
  install(
    night: StagedPlatform,
    sql: (address: StoreAddress) => Driver,
    found: Found,
  ): Promise<void>
}
/** The vocabulary and options a build opens a store with. */
export type Words = (
  address: StoreAddress,
  sql: Opened,
) => ReturnType<Parameters<typeof stagedStore>[1]>
export type LocalWorkspace = Workspace & {
  /** every store staged so far, by its graph (./restore-settle.ts) */
  graphs(): [StoreAddress, Graph][]
  install(staged: StagedPlatform, found: Found): Promise<void>
  close(): Promise<void>
}

/** A disk-backed workspace for the owner's recovery process. `reserve` on
 * the lent resources must claim only a fresh, non-serving target. */
export let localWorkspace = (
  { resources, install }: Target,
  words: Words,
  parent: string,
): LocalWorkspace => {
  let path: string | undefined
  let stores = new Map<StoreAddress, Opened>()
  let staged = new Map<StoreAddress, StagedStore>()
  let close = async () => {
    for (let sql of stores.values()) sql.close()
    stores.clear()
    staged.clear()
    if (!path) return
    await remove(path, { recursive: true })
    path = undefined
  }
  return {
    ...resources,
    async reserve() {
      if (path) throw new Error('restore workspace is already reserved')
      let scratch = await makeTempDir({ dir: parent, prefix: 'restore-' })
      try {
        await resources.reserve()
        path = scratch
      } catch (error) {
        await remove(scratch, { recursive: true })
        throw error
      }
    },
    async discard() {
      try {
        await resources.discard()
      } finally {
        await close()
      }
    },
    store(address) {
      if (!path || stores.has(address)) {
        throw new Error('invalid restore workspace store')
      }
      let sql = open(`${path}/${stores.size}.db`, { scratch: true })
      stores.set(address, sql)
      let store = stagedStore(sql, () => words(address, sql))
      staged.set(address, store)
      return store
    },
    graphs: () => stagedGraphs(staged),
    install: (night, found) =>
      install(night, (address) => {
        let file = stores.get(address)
        if (!file) throw new Error('missing staged store')
        return file
      }, found),
    close,
  }
}
