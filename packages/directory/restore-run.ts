// One restore from an owner's trusted machine into a held, empty platform
// (./object-backup.ts `restoreHold`): recover a verified night, show what it
// still owed, settle that, then put the stores, vault and workbenches in.
// It never lifts the hold: promotion is a deploy an owner makes afterwards.
import type { Inventory, Recovery } from '@yaks/backup'
import type { StoreAddress } from '@yaks/platform/restore'
import type { LocalWorkspace } from './restore-local.ts'
import { recoverPlatform, type StagedPlatform } from './restore-platform.ts'
import {
  type Remote,
  type RemotePlatform,
  remotePlatform,
} from './restore-remote.ts'
import { type Owed, owedAcross, settleAcross } from './restore-settle.ts'

/** What an owner is shown before anything is settled or installed. */
export type Found = {
  inventory: Inventory
  owed: ReadonlyMap<StoreAddress, readonly Owed[]>
  /** apps moved out of an erased space, which need another */
  unplaced: readonly string[]
  /** what this night is without, which an earlier one may hold */
  missing: StagedPlatform['missing']
}

export type RestoreRun = {
  options: Recovery
  identity: string
  remote: Remote
  vault: Parameters<typeof remotePlatform>[1]
  origin: Parameters<typeof remotePlatform>[2]
  /** where one night is staged on this machine (./restore-local.ts
   * `localWorkspace`), over the empty account's resources */
  workspace(resources: RemotePlatform['resources']): LocalWorkspace
  /** each store's object name in that build */
  name(address: StoreAddress): string
  /** the source commit this build's vocabularies come from */
  commit: string
  /** when the source is known to have stopped, in epoch milliseconds */
  through: number
  /** whether to go on, once the receipts have been read */
  agree(found: Found): Promise<boolean>
  rejected?: Parameters<typeof recoverPlatform>[3]
}

/** Restore the first night that can be read whole, or nothing where the owner declines. A
 * run that ends early empties the buckets; one that fails after `agree` may
 * have filled some stores, so start again in another empty account. */
export let restoreNight = async (
  run: RestoreRun,
): Promise<Found | undefined> => {
  let now = run.options.now ?? Date.now
  let local: LocalWorkspace | undefined, far: RemotePlatform | undefined
  let { inventory, value } = await recoverPlatform(
    run.options,
    run.identity,
    (inventory) => {
      if (inventory.commit && inventory.commit != run.commit) {
        throw new Error(
          `this night was written by commit ${inventory.commit}, not ${run.commit}`,
        )
      }
      far = remotePlatform(run.remote, run.vault, run.origin)
      local = run.workspace(far.resources)
      return Promise.resolve(local)
    },
    run.rejected,
  )
  let workspace = local!, platform = far!
  let kept = false
  try {
    let graphs = workspace.graphs()
    let found = {
      inventory,
      owed: await owedAcross(graphs, run.through),
      unplaced: value.unplaced,
      missing: value.missing,
    }
    if (!await run.agree(found)) return
    await settleAcross(graphs, found.owed, now())
    await workspace.install(value, { ...platform.stores, name: run.name })
    await platform.finish()
    kept = true
    return found
  } finally {
    await (kept ? workspace.close() : workspace.discard())
  }
}
