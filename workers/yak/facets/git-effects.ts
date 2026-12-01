// Mint deploy commits and import retained history when its wake fires.
import { type Line } from '@yaks/query'
import { MAIN, minting } from '@yaks/git'
import type { Bundle } from '@yaks/graph'
import { effectInvocation, type Handlers } from '@yaks/effects'
import type { Options } from './store.ts'
import { gitSweep } from '../jobs.ts'
import { STEP } from '../wake.ts'
import type { Row } from '../directory.ts'

export let effects = (_host: unknown, options: Options): Handlers => {
  let at = options.store
  if (!at.meta) return {}
  return {
    git_backfill: async (_event, _tx, _write, attempt) => {
      let { STORE, BLOBS, META, APEX, CLOCK } = at.env
      if (!STORE || !BLOBS) return
      let now = () => CLOCK?.now() ?? Date.now()
      let until = now() + STEP
      let more = await gitSweep(
        { STORE, BLOBS, META, APEX, CLOCK },
        () => !!attempt?.defer && now() >= until,
      )
      if (more) await attempt?.defer?.(1, 'Continue importing app Git history')
    },
    git_mint: async (event, tx, write) => {
      let [row] = await tx.get([event.entity.eid])
      if (!row?.deploy || row.tombstone) return
      let { releases } = await import('../gitobj.ts')
      let dir = {
        read: async (line: Line) => await tx.read(line),
        write: (bundles: Bundle[]) => Promise.resolve(write(bundles)),
      }
      await minting(releases(at.env, dir))([row], tx)
    },
    git_pack: async (event, tx) => {
      let { STORE, BLOBS, META, CLOCK } = at.env
      if (!STORE || !BLOBS) return
      let [row] = await tx.get([event.entity.eid])
      let ref = row?.ref as
        | { app?: string; name?: string; commit?: string }
        | undefined
      if (ref?.name != MAIN || !ref.app || !ref.commit) return
      let [space] = await tx.get([ref.app])
      if (!space?.space || space.tombstone) return
      let { spaceOf } = await import('../directory.ts')
      let { spacePacks } = await import('../gitobj.ts')
      await spacePacks({ STORE, BLOBS, META, CLOCK }, spaceOf(space as Row))
        .refresh(ref.commit)
    },
    git_prunes: async (_event, tx, write) => {
      let { unpruned } = await import('@yaks/platform/git-history')
      let refs = await tx.read(unpruned)
      if (refs.length) {
        await write(
          refs.map((r) => effectInvocation('git_prune', r.entity.eid)),
        )
      }
    },
    git_prune: async (event, tx, _write, attempt) => {
      let { STORE, BLOBS, META, APEX, CLOCK } = at.env
      if (!STORE || !BLOBS) return
      let [row] = await tx.get([event.entity.eid])
      let ref = row?.ref as { app?: string; name?: string } | undefined
      if (ref?.name != MAIN || !ref.app || row?.history_pruned) return
      let [space] = await tx.get([ref.app])
      if (!space?.space || space.tombstone) return
      let { spaceOf } = await import('../directory.ts')
      let { pruneGit } = await import('../gitobj.ts')
      let held = spaceOf(space as Row)
      let pruned = await pruneGit({ STORE, BLOBS, META, APEX, CLOCK }, held)
      if (!pruned) {
        await attempt?.defer?.(
          1_000,
          'The space’s main ref moved during pruning',
        )
        return
      }
      // The report the production count is read from.
      if (pruned.paths) {
        console.log(
          `yak-git: ${held.slug}: ${pruned.paths} paths no standing app holds ` +
            `left its history, ${pruned.snapshots} snapshots rewritten`,
        )
      }
    },
  }
}
