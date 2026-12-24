// The directory's Git work (@yaks/directory's git and sweep words): mint deploy
// commits, pack and prune a space's history, and import retained history when
// its wake fires. Part of ./directory-work.ts.
import { childrenOf, lentStore } from '../machine.ts'
import { meta } from '../speaks.ts'
import { type Row } from '@yaks/platform/directory-row'
import { type Line } from '@yaks/query'
import { MAIN, minting } from '@yaks/git'
import type { Bundle } from '@yaks/graph'
import { effectInvocation, effectRetry, type Handlers } from '@yaks/effects'
import type { Options } from './store.ts'
import { gitSweep } from '../jobs.ts'
import { STEP } from '../wake.ts'
import { defect } from '@yaks/workerd/defects'

/** How long a prune of an erased app's history may stay owed, while pushes
 * and releases keep winning its passes, before it is filed as a bug (ms). */
let PRUNE_LATE = 60 * 60_000

/** The directory's Git handlers, by effect. */
export let gitWork = (at: Options['store']): Handlers => {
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
      let { releases } = await import('@yaks/git/app-source')
      let { gitLoan } = await import('@yaks/directory/directory-git')
      let dir = {
        read: async (line: Line) => await tx.read(line),
        write: (bundles: Bundle[]) => Promise.resolve(write(bundles)),
      }
      await minting(releases(gitLoan(lentStore(at.env)), dir))([row], tx)
    },
    git_pack: async (event, tx) => {
      let { STORE, BLOBS, META, CLOCK, GIT_PACKS } = at.env
      if (!STORE || !BLOBS) return
      let [row] = await tx.get([event.entity.eid])
      let ref = row?.ref as
        | { app?: string; name?: string; commit?: string }
        | undefined
      if (ref?.name != MAIN || !ref.app || !ref.commit) return
      let [space] = await tx.get([ref.app])
      if (!space?.space || space.tombstone) return
      let { spaceOf } = await import('../directory.ts')
      let { eid, store } = spaceOf(space as Row)
      let repo = { eid, store }
      if (GIT_PACKS) return await GIT_PACKS.refresh(repo, ref.commit)
      let { refreshSpacePack } = await import('@yaks/git/app-source')
      let { held, gitLoan } = await import('@yaks/directory/directory-git')
      await refreshSpacePack(
        gitLoan({ STORE: childrenOf(STORE), BLOBS })!,
        held(meta({ STORE, META, CLOCK }), true),
        repo,
        ref.commit,
      )
    },
    git_prunes: async (_event, tx, write) => {
      let { stalled, unpruned } = await import('@yaks/git/app-history')
      let [refs, failed] = await Promise.all([
        tx.read(unpruned),
        tx.read(stalled),
      ])
      let owed = [
        ...refs.map((r) => effectInvocation('git_prune', r.entity.eid)),
        ...failed.map((r) => effectRetry(r.entity.eid)),
      ]
      if (owed.length) await write(owed)
    },
    git_prune: async (event, tx) => {
      let { STORE, BLOBS, META, APEX, CLOCK } = at.env
      if (!STORE || !BLOBS) return
      let [row] = await tx.get([event.entity.eid])
      let ref = row?.ref as { app?: string; name?: string } | undefined
      if (ref?.name != MAIN || !ref.app || row?.history_pruned) return
      let [space] = await tx.get([ref.app])
      if (!space?.space || space.tombstone) return
      let { spaceOf } = await import('../directory.ts')
      let { pruneGit } = await import('@yaks/git/app-source')
      let { held, gitLoan } = await import('@yaks/directory/directory-git')
      let home = spaceOf(space as Row)
      let now = () => CLOCK?.now() ?? Date.now()
      let since = event.at ? Date.parse(event.at) : now()
      let late = false
      // Pushes and releases that keep moving main only make the prune redo
      // onto them; one still owed past its bound is a bug, filed once a run.
      let lost = (pass: number) => {
        let owed = now() - since
        if (late || owed < PRUNE_LATE) return
        late = true
        defect(
          new Error(
            `${home.slug}: pruning erased apps from its Git history is still ` +
              `owed after ${Math.round(owed / 60_000)} minutes and ` +
              `${pass} passes lost to pushes and releases`,
          ),
          { request: 'git_prune', ref: event.entity.eid },
        )
      }
      let pruned = await pruneGit(
        gitLoan({ STORE: childrenOf(STORE), BLOBS, APEX })!,
        held(meta({ STORE, META, CLOCK }), true),
        home,
        lost,
      )
      // The report the production count is read from.
      if (pruned.paths) {
        console.log(
          `yak-git: ${home.slug}: ${pruned.paths} paths no standing app holds ` +
            `left its history, ${pruned.snapshots} snapshots rewritten`,
        )
      }
    },
  }
}
