import { lentStore } from './machine.ts'
import { paused } from '@yaks/directory/app-birth'
import { releaseHost } from './release-host.ts'
import { draftHost } from './draft-files.ts'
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
import { spaceHost } from '@yaks/platform/host'
import { owned } from '@yaks/platform/versions'
import { CallError } from '@yaks/tools/errors'
import type { App, Space } from '@yaks/platform/directory-types'
import { gitLoan, held } from '@yaks/directory/directory-git'
import {
  atCommit,
  objectsOf,
  refAt,
  repository,
  revivedGit,
} from '@yaks/git/app-source'
import { meta } from './speaks.ts'
import { type Ctx, reacquire } from './tool.ts'
import { takenBack } from '@yaks/release/app-rerelease'
import { type DeferredRelease, released } from '@yaks/release/app-release'
import { pinRelease, wroteGitDraft } from '@yaks/release/draft-files'
import { recordLive, recordPush } from '@yaks/release/release-record'
import { ownBy } from '@yaks/release/written'
import { filesAt } from '@yaks/release/release-files'
import { r2RawObjects } from '@yaks/platform/bucket'
import { caught } from '@yaks/workerd/defects'
import { waiting } from '@yaks/workerd/waits'

// A stage of the push on the request's clock (git_door.ts), where it has one.
let timing = (ctx: Ctx) => <T>(name: string, work: () => Promise<T>) =>
  ctx.clock ? ctx.clock.time(name, () => waiting('git ' + name, work)) : work()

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
  ctx: Ctx,
  space: Space,
  app: App,
  { update }: Push,
  incoming: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
) => {
  let { app: standing, who } = await reacquire(ctx, space, app)
  let { bytes } = objectsOf(gitLoan(lentStore(ctx.env))!)
  await refusing(app.slug, async () => {
    let files = await filesOf(() =>
      atCommit(gitLoan(lentStore(ctx.env))!, update.after)
    )
    await wroteGitDraft(
      draftHost(ctx.env, ctx.dir),
      space,
      standing!,
      who,
      files,
      (sha) => incoming.get(sha) ?? bytes.get(sha, 'blob'),
      {
        commit: update.after,
        ref: advancing(app.eid, DRAFT, update.before, update.after),
      },
      (_dir, _app, drafts) =>
        Promise.resolve(
          drafts
            .find((d) =>
              update.before && d.commit == update.before && ownBy(who)(d)
            ) ?? null,
        ),
      ctx.clock,
    )
  })
}

let releaseSpace = async (
  ctx: Ctx,
  space: Space,
  { update, objects, read }: Push,
  importing: Promise<unknown>,
) => {
  let time = timing(ctx)
  // Nothing before the release writes, so the caller's seat, the space's
  // apps and what the push changed are read together.
  let seating = time('reacquire', () => reacquire(ctx, space))
  seating.catch(() => {})
  let listing = time('apps', () => ctx.dir.apps(space))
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
        gitLoan(lentStore(ctx.env))!,
        held(meta(ctx.env), true),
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
  let origin = repository(`https://${spaceHost(ctx.env, space.slug)}/.git`)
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
  let storage = objectsOf(gitLoan(lentStore(ctx.env))!)
  let clean: (() => Promise<unknown>)[] = []
  let finish: (() => Promise<unknown>)[] = []
  let wentLive: (() => void)[] = []
  let releases: Parameters<typeof recordPush>[3] = []
  let lookup = await listing
  let seat = await seating
  paused(seat.space, ctx.env)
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
        let at = await time('standing', () => reacquire(ctx, space, app))
        let standing = at.app!
        // The app's own branch tip is only the parent of its commit, which
        // follows the live write: read beside the release, not before it.
        let parent = refAt(held(meta(ctx.env)), app.eid)
        parent.catch(() => {})
        // The serving release's manifest, which names every file it pinned:
        // what a push need not put again.
        let live = await time(
          'serving_files',
          async () =>
            standing.source
              ? await filesAt(r2RawObjects(ctx.env.BLOBS), standing.source)
              : {},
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
              draftHost(ctx.env, ctx.dir),
              space,
              standing,
              files,
              live,
              (sha) => incoming.get(sha) ?? storage.bytes.get(sha, 'blob'),
              ctx.clock,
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
              released(releaseHost(ctx), space, standing, at.who, at.store!, {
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
      ? await time('reacquire', () => reacquire(ctx, space))
      : seat
    // Live only on the branch the door saw: a push that another moved the
    // branch under while it released is refused before anything serves it.
    // One that moves it between here and this push's record has this push
    // put back what it put live, below.
    await time('live', () =>
      recordLive(ctx.dir, live.who, [
        ...pushed,
        unmoved(space.eid, MAIN, update.before),
      ], releases))
    for (let went of wentLive) went()
    // The space's ref moves only onto stored objects.
    await time('stored', () => importing)
    let current = await time('reacquire', () => reacquire(ctx, space))
    await time(
      'record_push',
      () => recordPush(ctx.dir, current.who, advanced, releases),
    ).catch(async (error) => {
      // Refused live: another push moved the branch after this one went
      // live (T-5730). What it put live is in no commit on the branch, so
      // each app goes back to what it served, and the client pulls and
      // pushes again.
      if (error instanceof Stale) {
        await takenBack(
          releaseHost(ctx),
          (space, app) => reacquire(ctx, space, app),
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
  ctx: Ctx,
  space: Space,
  app: App | null,
  push: Push,
) => {
  try {
    let time = timing(ctx)
    let importing = time('import', () =>
      importPush(
        objectsOf(gitLoan(lentStore(ctx.env))!),
        push.update.after,
        push.objects,
        push.kind,
      ))
    // A space push reads what changed while its objects are stored.
    importing.catch(() => {})
    if (app) {
      let incoming = await importing
      await time('stage', () => stageApp(ctx, space, app, push, incoming))
    } else {
      await time('release', () => releaseSpace(ctx, space, push, importing))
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
        server_timing: ctx.clock?.header(),
      })
    }
    throw error
  }
}
