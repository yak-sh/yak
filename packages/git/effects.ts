// The `@yaks/git/effects` facet: what a directory of apps owes the history of
// their source (./app-source.ts). A release is committed, a space's clone pack
// follows its main branch, erased apps leave the history, and retained releases
// are imported when the directory's Git wake fires. Each reads and writes the
// directory through `tx` and `write`, so any process may run it.
//
// Loaded by every store that lists the package, so the code each needs is
// imported as it first runs.
import type { Bundle } from '@yaks/graph'
import { type Line, line } from '@yaks/query'
import {
  type Attempt,
  effectInvocation,
  effectRetry,
  type Handlers,
} from '@yaks/effects'
import type { GitLoan, Held, SpaceRef } from './app-source.ts'

/** What a host that keeps app source lends its directory's Git effects. */
export type AppGit = {
  loan: GitLoan
  /** the directory's rows as they now stand, asked for outside the run */
  refs: () => Held
  /** a directory's space row, as its history is written */
  space: (row: Bundle) => SpaceRef
  /** import what else the host kept before Git, until `spent` */
  drafts?: (dir: Held, spent: () => boolean) => Promise<void>
  /** refresh a space's pack somewhere else */
  pack?: (space: SpaceRef, tip: string) => Promise<void>
  now?: () => number
}

/** What a host lends @yaks/git's effects. */
export type Lent = { app?: AppGit }

/** When the repair pass runs. Its own hour: it reads every deploy there is,
 * and a directory's trash sweep already walks every app at 4:20. */
export let DAILY: string = '50 4 * * *'

/** How long one run imports or walks history before it gives way to the next (ms). */
export let STEP = 5 * 60_000

/** How long a prune of an erased app's history may stay owed, while pushes
 * and releases keep winning its passes, before it is reported (ms). */
let LATE = 60 * 60_000

type Ref = { app?: string; name?: string; commit?: string }
let MAIN = 'refs/heads/main'

/** The effects of a directory whose host lends it `app`. */
export let effects = (_host: unknown, { app }: Lent = {}): Handlers =>
  app ? directory(app) : {}

let directory = (at: AppGit): Handlers => {
  let now = at.now ?? Date.now
  // The space whose main branch a row is, while both stand.
  let homeOf = async (
    row: Bundle | undefined,
    get: (eids: string[]) => Promise<Bundle[]> | Bundle[],
  ) => {
    let ref = row?.ref as Ref | undefined
    if (ref?.name != MAIN || !ref.app) return
    let [space] = await get([ref.app])
    if (!space?.space || space.tombstone) return
    return { ref, space: at.space(space) }
  }
  return {
    git_mint: async (event, tx, write) => {
      let [row] = await tx.get([event.entity.eid])
      if (!row?.deploy || row.tombstone) return
      let [{ releases }, { minting }] = await Promise.all([
        import('./app-source.ts'),
        import('./plugin.ts'),
      ])
      let dir: Held = {
        read: async (line: Line) => await tx.read(line),
        write: (bundles) => Promise.resolve(write(bundles)),
      }
      await minting(releases(at.loan, dir))([row], tx)
    },
    git_pack: async (event, tx) => {
      let [row] = await tx.get([event.entity.eid])
      let home = await homeOf(row, tx.get)
      if (!home?.ref.commit) return
      if (at.pack) return await at.pack(home.space, home.ref.commit)
      let { refreshSpacePack } = await import('./app-source.ts')
      await refreshSpacePack(at.loan, at.refs(), home.space, home.ref.commit)
    },
    git_prunes: async (_event, tx, write) => {
      let { stalled, unpruned } = await import('./app-history.ts')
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
      let [row] = await tx.get([event.entity.eid])
      if (row?.history_pruned) return
      let home = await homeOf(row, tx.get)
      if (!home) return
      let { space } = home
      let since = event.at ? Date.parse(event.at) : now()
      let late = false
      // Pushes and releases that keep moving main only make the prune redo
      // onto them; one still owed past its bound is reported, once a run.
      let lost = (pass: number) => {
        let owed = now() - since
        if (late || owed < LATE) return
        late = true
        at.loan.report(
          new Error(
            `${space.slug}: pruning erased apps from its Git history is still ` +
              `owed after ${Math.round(owed / 60_000)} minutes and ` +
              `${pass} passes lost to pushes and releases`,
          ),
          { request: 'git_prune', ref: event.entity.eid },
        )
      }
      let { pruneGit } = await import('./app-source.ts')
      let pruned = await pruneGit(at.loan, at.refs(), space, lost)
      if (pruned.paths) {
        console.log(
          `yak-git: ${space.slug}: ${pruned.paths} paths no standing app ` +
            `holds left its history, ${pruned.snapshots} snapshots rewritten`,
        )
      }
    },
    git_backfill: async (_event, _tx, _write, attempt?: Attempt) => {
      let until = now() + STEP
      let spent = () => !!attempt?.defer && now() >= until
      let { backfilled, indexManifests } = await import('./app-source.ts')
      let dir = at.refs()
      let made = await backfilled(at.loan, dir, spent)
      if (made) console.log(`yak-git: ${made} deploys committed`)
      if (!spent()) await at.drafts?.(dir, spent)
      if (!spent()) {
        let kept = await indexManifests(at.loan, dir, spent)
        if (kept) console.log(`yak-git: ${kept} commit manifests kept`)
      }
      if (spent()) {
        await attempt?.defer?.(1, 'Continue importing app Git history')
      }
    },
    // Each walk is saved as it goes, so a run cut off or put off goes on from
    // there, and one run twice finds nothing left to do.
    git_collect: async (_event, _tx, _write, attempt?: Attempt) => {
      let until = now() + STEP
      let { collectGit } = await import('./app-collect.ts')
      let done = await collectGit(
        at.loan,
        at.refs(),
        now(),
        () => !!attempt?.defer && now() >= until,
      )
      if (!done) return
      if (done.more) {
        console.log(`yak-git: objects: ${done.standing} found so far`)
        await attempt?.defer?.(1, 'Continue collecting Git objects')
        return
      }
      console.log(
        `yak-git: objects: ${done.standing} standing, ${done.marked} marked, ` +
          `${done.cleared} cleared, ${done.removed} removed`,
      )
    },
    git_rehearse: async (_event, tx, _write, attempt?: Attempt) => {
      let start = now(), until = start + STEP
      let { rehearsed } = await import('./app-collect.ts')
      let spaces = (await tx.read(line`.space&.trashed&.fields=entity.eid`))
        .map((row) => row.entity.eid)
      let apps = [
        ...await tx.read(line`.app&.trashed&.fields=entity.eid`),
        ...spaces.length
          ? await tx.read(line`.app.space=${spaces}&.fields=entity.eid`)
          : [],
      ].map((row) => row.entity.eid)
      let { standing, going, more } = await rehearsed(
        at.loan,
        at.refs(),
        { apps: [...new Set(apps)], spaces },
        () => !!attempt?.defer && now() >= until,
      )
      if (more) {
        console.log(`yak-git: rehearsal so far: ${standing} found`)
        await attempt?.defer?.(1, 'Continue counting Git objects')
        return
      }
      let { commit = 0, tree = 0, blob = 0 } = going
      console.log(
        `yak-git: rehearsal: ${standing} standing, going ${commit} commits, ` +
          `${tree} trees, ${blob} blobs, in ${now() - start} ms`,
      )
    },
  }
}
