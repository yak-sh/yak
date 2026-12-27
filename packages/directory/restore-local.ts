// A private scratch directory for one recovery attempt. Names from the
// backup never become filesystem paths. The host owns the lifecycle of the
// other isolated resources (bucket, vault and workbench namespaces).
import type { Graph } from '@yaks/graph'
import { makeTempDir, remove } from '@yaks/file/io'
import type { StoreAddress } from '@yaks/platform/restore'
import { open, type Opened } from '@yaks/sqlite/db'
import type {
  StagedPlatform,
  StagedStore,
  Workspace,
} from './restore-platform.ts'
import { installStores, stagedGraphs, stagedStore } from './restore-stores.ts'

type Resources = Omit<Workspace, 'store'>
type Words = (
  address: StoreAddress,
  sql: Opened,
) => ReturnType<Parameters<typeof stagedStore>[1]>
export type LocalWorkspace = Workspace & {
  /** every store staged so far, by its graph (./restore-settle.ts) */
  graphs(): [StoreAddress, Graph][]
  install(
    staged: StagedPlatform,
    target: Parameters<typeof installStores>[2],
  ): Promise<void>
  close(): Promise<void>
}

/** A disk-backed workspace for the owner's recovery process. `reserve` on
 * the lent resources must claim only a fresh, non-serving target. */
export let localWorkspace = (
  resources: Resources,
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
    install: (night, target) =>
      installStores(night, (address) => {
        let file = stores.get(address)
        if (!file) throw new Error('missing staged store')
        return file
      }, target),
    close,
  }
}
