// One restore on an owner's trusted machine: recover a verified night, show
// what it still owed, settle that, then put everything in the target it is
// given. It starts nothing: serving from the target is an owner's next step.
import type { Inventory, Recovery } from '@yaks/backup'
import type { StoreAddress } from './restore.ts'
import type { LocalWorkspace, Target } from './restore-local.ts'
import { recoverPlatform, type StagedPlatform } from './restore-platform.ts'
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
  /** a target for one night's attempt */
  target(): Target
  /** where that night is staged on this machine (./restore-local.ts
   * `localWorkspace`), over its target */
  workspace(target: Target): LocalWorkspace
  /** the source commit this build's vocabularies come from */
  commit: string
  /** when the source is known to have stopped, in epoch milliseconds */
  through: number
  /** whether to go on, once the receipts have been read */
  agree(found: Found): Promise<boolean>
  rejected?: Parameters<typeof recoverPlatform>[3]
}

/** Restore the first night that can be read whole, or nothing where the owner declines. A
 * run that ends early discards what it put in the target. One that fails after
 * `agree` may leave stores in a held Worker's account, so start again in
 * another; a directory is emptied. */
export let restoreNight = async (
  run: RestoreRun,
): Promise<Found | undefined> => {
  let now = run.options.now ?? Date.now
  let local: LocalWorkspace | undefined
  let { inventory, value } = await recoverPlatform(
    run.options,
    run.identity,
    (inventory) => {
      if (inventory.commit && inventory.commit != run.commit) {
        throw new Error(
          `this night was written by commit ${inventory.commit}, not ${run.commit}`,
        )
      }
      local = run.workspace(run.target())
      return Promise.resolve(local)
    },
    run.rejected,
  )
  let workspace = local!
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
    await workspace.install(value, found)
    kept = true
    return found
  } finally {
    await (kept ? workspace.close() : workspace.discard())
  }
}
