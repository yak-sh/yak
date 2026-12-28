// What an authenticated push does: one to an app's repository is written to
// that person's draft, and one to a space's releases each app it changed.
import { paused } from '@yaks/directory/app-birth'
import { advancing, DRAFT, listTrees, MAIN, unmoved } from '@yaks/git'
import {
  BadPush,
  carriedOf,
  importPush,
  namesAt,
  projectCommit,
  type Push,
  pushChanges,
} from '@yaks/git/push'
import { Stale } from '@yaks/graph/errors'
import { type Bundle } from '@yaks/graph'
import { type Host as Site, spaceHost } from '@yaks/platform/host'
import { owned } from '@yaks/platform/versions'
import { CallError } from '@yaks/tools/errors'
import type { App, Space } from '@yaks/platform/directory-types'
import { held } from '@yaks/directory/directory-git'
import type { Directory } from '@yaks/directory/directory'
import type { Door } from '@yaks/durable-object/door'
import type { Objects } from '@yaks/blob'
import type { Meta } from '@yaks/store/meta'
import type { Who } from '@yaks/platform/caller'
import type { Clock } from '@yaks/workerd/timing'
import {
  atCommit,
  type GitLoan,
  objectsOf,
  refAt,
  repository,
  revivedGit,
} from '@yaks/git/app-source'
import { takenBack } from './app-rerelease.ts'
import {
  type DeferredRelease,
  released,
  type Releasing,
} from './app-release.ts'
import { type Drafting, pinRelease, wroteGitDraft } from './draft-files.ts'
import { recordLive, recordPush } from './release-record.ts'
import { ownBy } from './written.ts'
import { draftRef } from './draft-ref.ts'
import { filesAt } from './release-files.ts'
import { caught } from '@yaks/workerd/defects'
import { waiting } from '@yaks/workerd/waits'

/** What a host lends a push, as the person who made it. */
export type Pushing = {
  /** the platform's apex, which a repository's address is under */
  site: Site
  clock?: Clock
  /** the directory as last acquired: {@link Pushing} `reacquire` replaces it */
  readonly directory: Directory
  /** read the space, the app and the caller's standing again */
  reacquire: (space: Space, app?: App) => Promise<
    { space: Space; app: App | undefined; who: Who; store: Door | undefined }
  >
  /** the platform directory's rows, where refs are kept */
  rows: Meta
  git: GitLoan
  /** the bucket's own keys */
  raw: Objects
  /** both are made over the directory as it stands when asked */
  drafting: () => Drafting
  releasing: () => Releasing
}

// A stage of the push on the request's clock (git-door.ts), where it has one.
let timing = (host: Pushing) => <T>(name: string, work: () => Promise<T>) =>
  host.clock
    ? host.clock.time(name, () => waiting('git ' + name, work))
    : work()

let refusing = async <T>(app: string, work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    if (error instanceof CallError || error instanceof BadPush) {
      throw new BadPush(`${app}: ${error.message}`)
    }
    throw error
  }
}

let filesOf = async (
  read: () => Promise<Record<string, string>>,
) => {
  let files = await read()
  for (let path of Object.keys(files)) {
    if (!owned(path) || path.split('/').includes('__proto__')) {
      throw new BadPush(`reserved app path ${path}`)
    }
  }
  return files
}

let stageApp = async (
  host: Pushing,
  space: Space,
  app: App,
  { update }: Push,
  incoming: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
) => {
  let { app: standing, who } = await host.reacquire(space, app)
  let { bytes } = objectsOf(host.git)
  // A push that saw no draft branch moves the ref a closed draft left.
  let before = update.before
  if (!before) {
    let { stored, tip } = await draftRef(
      host.directory,
      held(host.rows, true),
      standing!,
    )
    if (tip && tip != update.after) {
      throw new BadPush('branch moved; pull before pushing again')
    }
    before = stored
  }
  await refusing(app.slug, async () => {
    let files = await filesOf(() => atCommit(host.git, update.after))
    await wroteGitDraft(
      host.drafting(),
      space,
      standing!,
      who,
      files,
      (sha) => incoming.get(sha) ?? bytes.get(sha, 'blob'),
      {
        commit: update.after,
        ref: advancing(app.eid, DRAFT, before, update.after),
      },
      (_dir, _app, drafts) =>
        Promise.resolve(
          drafts
            .find((d) =>
              d.commit && ownBy(who)(d) &&
              (d.commit == update.before || d.commit == update.after)
            ) ?? null,
        ),
      host.clock,
    )
  })
}

let releaseSpace = async (
  host: Pushing,
  space: Space,
  { update, objects, read }: Push,
  importing: Promise<unknown>,
) => {
  let time = timing(host)
  // Nothing before the release writes, so the caller's seat, the space's
  // apps and what the push changed are read together.
  let seating = time('reacquire', () => host.reacquire(space))
  seating.catch(() => {})
  let listing = time('apps', () => host.directory.apps(space))
  listing.catch(() => {})
  let { commits, changes } = await time('changes', () =>
    pushChanges(
      update.before,
      update.after,
      read,
      'apps',
    ))
  // What an erasure removed from the space's history stays removed: proven
  // beside the release, before anything goes live.
  let reviving = time(
    'revived',
    () =>
      revivedGit(
        host.git,
        held(host.rows, true),
        space,
        {
          tip: update.before,
          commits: [...objects]
            .filter(([, object]) => object.type == 'commit')
            .map(([oid]) => oid),
          chain: commits.map(({ oid }) => oid),
          names: (commit) => namesAt(commit, read, 'apps'),
        },
      ),
  ).then((revived) => {
    if (revived) throw new BadPush(revived)
  })
  reviving.catch(() => {})
  let origin = repository(`https://${spaceHost(host.site, space.slug)}/.git`)
  // The pushed commits go live with the releases made of them, which name
  // them; the space's branch moves onto them once they are stored.
  let pushed: Bundle[] = [
    origin,
    ...commits.map(({ oid, message, tree, parents }) => ({
      entity: { eid: oid },
      commit: {
        target: space.eid,
        repo: origin.entity.eid,
        message,
        tree,
        parent: parents[0] ?? null,
      },
    })),
  ]
  let advanced = advancing(space.eid, MAIN, update.before, update.after)
  let storage = objectsOf(host.git)
  let clean: (() => Promise<unknown>)[] = []
  let finish: (() => Promise<unknown>)[] = []
  let wentLive: (() => void)[] = []
  let releases: Parameters<typeof recordPush>[3] = []
  let lookup = await listing
  let seat = await seating
  paused(seat.space, host.site)
  // The release is made of what the push carried, in hand, while the push's
  // objects are stored: its files are listed from them (and the graph for
  // what it named without carrying), and only each app's own commit, made of
  // stored objects, waits for the import, beside the release.
  let carried = carriedOf(objects)
  let incoming = carried.bytes
  let bySlug = new Map(lookup.filter((a) => !a.trashed).map((a) => [a.slug, a]))
  let targeted = () =>
    [...changes].map(([slug, revisions]) => {
      let app = bySlug.get(slug)
      if (!app) {
        throw new BadPush(
          `${slug}: no app at apps/${slug}; create the app first`,
        )
      }
      let versions = revisions.map(({ tree, commit }) => {
        if (!tree) {
          throw new BadPush(
            `${slug}: removing an app's directory requires app_delete`,
          )
        }
        return { tree, commit }
      })
      return { app, versions }
    })
  // An app erased from the space is gone from its listing too: the erasure
  // is what the push is refused for.
  let targets: ReturnType<typeof targeted>
  try {
    targets = targeted()
  } catch (error) {
    await reviving
    throw error
  }
  try {
    for (let { app, versions } of targets) {
      await refusing(app.slug, async () => {
        let at = await time('standing', () => host.reacquire(space, app))
        let standing = at.app!
        // The app's own branch tip is only the parent of its commit, which
        // follows the live write: read beside the release, not before it.
        let parent = refAt(held(host.rows), app.eid)
        parent.catch(() => {})
        // The serving release's manifest, which names every file it pinned:
        // what a push need not put again.
        let live = await time(
          'serving_files',
          async () =>
            standing.source ? await filesAt(host.raw, standing.source) : {},
        )
        let staged = []
        // What each version pinned, which its record waits for.
        let pins: Promise<unknown>[] = []
        // Each version's commit follows the one before, once the objects
        // they are made of are stored.
        let projected: Promise<string | null> = importing.then(() => parent)
        for (let { tree, commit } of versions) {
          let made: Promise<string> = projected.then((parent) =>
            time(
              'project',
              () => projectCommit(storage, commit.bytes, tree, parent, app.eid),
            ).then((split) => split.oid)
          )
          made.catch(() => {})
          projected = made
          let files = await time(
            'tree',
            () =>
              filesOf(async () =>
                (await listTrees(
                  storage.objects,
                  storage.bytes,
                  [tree],
                  carried,
                ))
                  .get(tree)!
              ),
          )
          let { files: release, kept } = await time('pin', () =>
            pinRelease(
              host.drafting(),
              space,
              standing,
              files,
              live,
              (sha) => incoming.get(sha) ?? storage.bytes.get(sha, 'blob'),
              host.clock,
            ))
          live = release
          pins.push(kept)
          staged.push({ commit, sourceCommit: made, files: release })
        }
        let fence: string | undefined
        let plans: typeof releases[number] = []
        for (let [i, { commit, sourceCommit, files }] of staged.entries()) {
          let final = i == staged.length - 1
          let deferred: DeferredRelease = {
            sourceCommit,
            incoming,
            fence,
            final,
            previous: plans.at(-1)?.release,
            cleanup: (held, unfence) => {
              if (!fence) clean.push(unfence)
              fence = held
            },
            collect: (release, after, live) => {
              plans.push({ canonical: commit.oid, release })
              if (final) finish.push(after)
              if (final && live) wentLive.push(live)
            },
          }
          await time(
            'released',
            () =>
              released(host.releasing(), space, standing, at.who, at.store!, {
                files,
                message: commit.message,
                expectedVersion: standing.version ?? 0,
                purgeInBackground: true,
                deferred,
              }),
          )
        }
        await Promise.all(pins)
        releases.push(plans)
      })
    }
    // Going live is the rows that select each release, once its files are
    // pinned: the push's objects, its commits and the space's branch are
    // recorded after, and the push answers once they are (D-499).
    await reviving
    let live = clean.length
      ? await time('reacquire', () => host.reacquire(space))
      : seat
    // Live only on the branch the door saw: a push that another moved the
    // branch under while it released is refused before anything serves it.
    // One that moves it between here and this push's record has this push
    // put back what it put live, below.
    await time('live', () =>
      recordLive(host.directory, live.who, [
        ...pushed,
        unmoved(space.eid, MAIN, update.before),
      ], releases))
    for (let went of wentLive) went()
    // The space's ref moves only onto stored objects.
    await time('stored', () => importing)
    let current = await time('reacquire', () => host.reacquire(space))
    await time(
      'record_push',
      () => recordPush(host.directory, current.who, advanced, releases),
    ).catch(async (error) => {
      // Refused live: another push moved the branch after this one went
      // live (T-5730). What it put live is in no commit on the branch, so
      // each app goes back to what it served, and the client pulls and
      // pushes again.
      if (error instanceof Stale) {
        await takenBack(
          host.releasing(),
          (space, app) => host.reacquire(space, app),
          space,
          targets.map(({ app }) => app),
          new Map(
            releases.map((plans, i) => [
              targets[i].app.eid,
              plans.at(-1)!.release.version,
            ]),
          ),
        ).catch((e) => caught(e, { request: 'git push put back' }))
      }
      throw error
    })
  } catch (error) {
    await Promise.all(clean.map((unfence) => unfence()))
    throw error
  }
  for (let after of finish) {
    try {
      await time('finish', after)
    } catch (error) {
      caught(error, { request: 'git push release', space: space.slug })
    }
  }
}

/** Apply an authenticated push to the app draft or the space release branch. */
export let received = async (
  host: Pushing,
  space: Space,
  app: App | null,
  push: Push,
): Promise<void> => {
  try {
    let time = timing(host)
    let importing = time('import', () =>
      importPush(
        objectsOf(host.git),
        push.update.after,
        push.objects,
        push.kind,
      ))
    // A space push reads what changed while its objects are stored.
    importing.catch(() => {})
    if (app) {
      let incoming = await importing
      await time('stage', () => stageApp(host, space, app, push, incoming))
    } else {
      await time('release', () => releaseSpace(host, space, push, importing))
    }
  } catch (error) {
    if (error instanceof Stale) {
      throw new BadPush('a release or branch moved; pull before pushing again')
    }
    if (error instanceof CallError) throw new BadPush(error.message)
    if (!(error instanceof BadPush)) {
      caught(error, {
        request: 'git receive-pack',
        space: space.slug,
        app: app?.slug,
        server_timing: host.clock?.header(),
      })
    }
    throw error
  }
}
