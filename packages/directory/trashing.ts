// Putting an app, a space or a number in the trash, and taking it back out, over
// the stores and declarations a host lends. Erasing one for good is the host's.

// ---- the trash: deleted, and brought back (T-34430, T-34431) ----
//
// Jeff, 2026-09-05: "can deleted apps be brought back if done by mistake?" —
// "there should be a grace period. like a 30 day trash". What a person deletes
// is erased 30 days later (M-679). What a sweep put here has no date and is
// kept (@yaks/store/trash-expiry). `app_delete`
// keeps everything and writes one word on the app row (vocab.ts `trashed`),
// and every reader of an app asks it: the web serves nothing, the roster
// drops its tools and views, the front page is not it, its mail bounces, and
// its store fires none of its wakes (graph.ts `tick`).
// Nothing is copied anywhere and nothing is moved — which is what makes
// `app_restore` exact rather than approximate.
//
// A space wears the same word one row up (T-34431), and the readers that ask
// an app ask its space first: every hostname of a trashed space answers the
// platform's 404, every app in it leaves every roster at once, its mail
// bounces and its slug is held. One mark rather than a mark per app, because
// a restore has to put the space back exactly as it was — including which of
// its apps were already in the trash of their own.
//
// A trashed app frees its owner-scoped slug. Space addresses and shared
// names remain held so restoration cannot give a person's address away.

import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import type { Door } from '@yaks/durable-object/door'
import type { Children } from '@yaks/host/children'
import { ownedPrefix } from '@yaks/blob/file-root'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory, PhoneLine } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { sandboxed } from '@yaks/platform/installs'
import { and, eq, every, list, stringify, whole } from '@yaks/query'
import type { DeclarationEnv, Declarations } from '@yaks/store/declaration'
import { answered, type Meta } from '@yaks/store/meta'
import { rehomed } from '@yaks/store/rehomed'
import { goes } from '@yaks/store/trash-expiry'
import { refuse } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import { addresses, ranked } from './directory.ts'
import { delivered, type Rows } from './trash.ts'

// The word on, or off. `trashed: {}` is the ask, and the store dates it and
// signs it (@yaks/directory/trash-graph, the `trashed` rule) the way it dates a
// birth — so a caller never carries a clock. `trashed: null` drops the whole
// component, which is the whole of a restore — every other word the row wears
// was never touched, and that is what makes a restore exact rather than a
// rebuild. A person's delete also says when its thing goes (`until`). A restore
// holds only while no erasure has begun, so nothing comes back half erased.
/** Put a trash mark on a row, or take it off. */
export let mark = (
  dir: Pick<Directory, 'stamp'>,
  eid: string,
  who: Who,
  trashed: { until?: string } | null,
  declarations: Bundle[] = [],
): Promise<Bundle[]> =>
  dir.stamp({
    entities: [{
      entity: { eid },
      trashed,
      ...trashed ? {} : { $was: { trashed: { erasing: null } } },
    }, ...declarations],
  }, vouched(who)).catch((error) => {
    if (trashed || !(error instanceof Stale) || error.comp != 'trashed') {
      throw error
    }
    throw refuse(
      'conflict',
      'Its 30 days in the trash are over and it is being erased, so it can ' +
        'no longer be restored.',
    )
  })

/** The time by a host's clock. */
export let nowOf = (env: { CLOCK?: Clock }): number =>
  env.CLOCK?.now() ?? Date.now()

/** A released number uses the same trash mark and sweep as apps. */
export let trashNumber = (
  dir: Pick<Directory, 'stamp'>,
  line: PhoneLine,
  who: Who,
  now: number,
  declarations: Bundle[] = [],
): Promise<unknown> =>
  line.trashed
    ? Promise.resolve()
    : mark(dir, line.eid, who, { until: goes(now) }, declarations)

/** Restore the held number at its retained assignment. */
export let untrashNumber = (
  dir: Pick<Directory, 'stamp'>,
  line: PhoneLine,
  who: Who,
): Promise<unknown> => mark(dir, line.eid, who, null)

/** What trashing asks of a host's environment. */
export type TrashingEnv = DeclarationEnv & { CLOCK?: Clock }

/** What a host lends the trash. */
export type TrashingHost<E extends TrashingEnv> =
  & Pick<
    Declarations<E>,
    'declarationOf' | 'keepDeclaration' | 'releasedDoc' | 'toolsOf'
  >
  & {
    store: (env: E, space: Space, app: App) => Door
    /** an app's store under a release no request is served by yet */
    draft: (env: E, space: Space, app: App, release: string) => Door
    children: (env: E) => Children
    meta: (env: E) => Meta
    /** tells everyone in a space its views changed */
    viewsMoved: (
      ctx: { env: E; dir: Directory },
      space: Space,
    ) => Promise<unknown>
    /** tells a person what they reach changed */
    reachChanged: (env: E, person: string) => Promise<unknown>
  }

type Act<E, T extends unknown[], R> = (
  env: E,
  dir: Directory,
  space: Space,
  ...rest: T
) => Promise<R>

/** Apps and spaces into the trash and out of it. */
export type Trashing<E> = {
  /** the rows moving a retiring app's borrowed words to their borrowers */
  rehoming: Act<E, [app: App, who: Who], Bundle[]>
  trash: Act<E, [app: App, who: Who], void>
  untrash: Act<E, [app: App, who: Who, slug?: string], App>
  sharedWords: Act<E, [app: App], Record<string, string[]>>
  trashSpace: Act<E, [who: Who, kept?: boolean], void>
  untrashSpace: Act<E, [who: Who], void>
}

/** The trash over what a host lends. */
export let trashingOf = <E extends TrashingEnv>(
  host: TrashingHost<E>,
): Trashing<E> => {
  // What an app's coming or going does to everyone's resource list (T-33004): a
  // trashed app's views leave it and a restored one's rejoin it, so both ask the
  // same question of its store — did any command of its own draw in a page — and
  // the space is told only when one did.
  //
  // The tool list is not asked about any more (T-34541): an app's commands live
  // inside `command`, which is there whether or not the app is, so nothing an
  // app does moves a tool name.
  let rostered = async (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
  ) => {
    let had = await host.toolsOf(env, space, app)
    if (Object.values(had).some((t) => t.view)) {
      await host.viewsMoved({ env, dir }, space)
    }
  }

  // An app's borrowed words move to their borrowers as it goes (@yaks/store
  // rehomed.ts).
  let rehoming = (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
  ): Promise<Bundle[]> =>
    rehomed(space, app, {
      apps: () => dir.apps(space),
      declared: (one) => host.declarationOf(env, space, one),
      uses: (one) =>
        host.store(env, space, one).consume('/uses', async (r) => {
          if (!r.ok) throw await answered(r)
          return await r.json() as Record<string, string>
        }),
      released: (one) => host.releasedDoc(dir, r2RawObjects(env.BLOBS), one),
      redeclare: async (one, release, { vocab, tools }, uses) => {
        let draft = host.draft(env, space, one, release)
        let slot = (path: string, value: unknown) =>
          draft.consume(
            path,
            async (r) => {
              if (!r.ok) throw await answered(r)
              return await r.json()
            },
            { method: 'POST', body: JSON.stringify(value) },
            vouched(who),
          )
        await slot('/vocab', vocab)
        await slot('/uses', uses)
        await host.keepDeclaration(env, space, one, release, {
          tools,
          vocab: await draft.consume('/vocab', async (r) => {
            if (!r.ok) throw await answered(r)
            return await r.json()
          }),
        })
      },
    })

  // The bytes keep their identity; the address returns to the space immediately.
  let trash = async (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
  ) => {
    let declarations = await rehoming(env, dir, space, app, who)
    // One already in the trash keeps the date it has, or its having none.
    let until = app.trashed ? {} : { until: goes(nowOf(env)) }
    await mark(dir, app.eid, who, until, [{
      entity: { eid: app.eid },
      app: { slug: null, files: ownedPrefix(space, app) },
      untrashed: null,
      former: addresses([
        app.slug,
        ...app.slugs.filter((slug) => slug != app.slug),
      ]),
    }, ...declarations])
    await host.viewsMoved({ env, dir }, space)
  }

  // And out of it. Both doors call this, the tool and the space page's form.
  // `untrash` rather than `restore` because app_files already owns that word
  // for putting an app's files back, and these are two different acts on the
  // same app.
  let untrash = async (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
    slug?: string,
  ) => {
    let to = slug ?? app.slug
    if (!slug) {
      for (let n = 2;; n++) {
        let taken = await dir.app(space, to)
        if (!taken || taken.trashed || taken.eid == app.eid) break
        let suffix = `-${n}`
        to = app.slug.slice(0, 63 - suffix.length) + suffix
      }
    }
    let taken = await dir.app(space, to)
    if (taken && taken.eid != app.eid && !taken.trashed) {
      throw refuse(
        'conflict',
        `app ${to} exists in ${space.slug} — choose another slug`,
      )
    }
    if (taken?.trashed && taken.eid != app.eid) {
      await trash(env, dir, space, taken, who)
    }
    await mark(dir, app.eid, who, null, [{
      entity: { eid: app.eid },
      app: { slug: to, files: ownedPrefix(space, app) },
      untrashed: {},
      ...(app.home && await dir.home(space) ? { home: null } : {}),
      former: addresses(
        (await dir.apps(space))
          .filter((one) => !one.trashed && one.eid != app.eid)
          .reduce(
            (slugs, one) =>
              slugs.filter((s) => s != one.slug && !one.slugs.includes(s)),
            app.slugs.filter((s) => s != to),
          ),
      ),
    }, ...await dir.claimApp(space, to, app.eid)])
    await woken(env, [app])
    let restored = { ...app, slug: to, trashed: null }
    await rostered(env, dir, space, restored)
    return restored
  }

  /** The words a restored app declares that another app serving in its space
   * homes too, by that app's slug: taken while this one was in the trash, they
   * stay that app's for the space (directory.ts `ranked`), and the restored app
   * keeps its own for its own pages and rows. */
  let sharedWords = async (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
  ): Promise<Record<string, string[]>> => {
    if (sandboxed(app)) return {}
    let mine = Object.keys(
      (await host.declarationOf(env, space, app)).vocab.$defs ?? {},
    )
    if (!mine.length) return {}
    let peers = ranked(await dir.apps(space)).filter((one) =>
      one.eid != app.eid && !one.trashed && !sandboxed(one) && one.version
    )
    let by: Record<string, string[]> = {}
    let left = new Set(mine)
    for (let one of peers) {
      let defs = (await host.declarationOf(env, space, one)).vocab.$defs ?? {}
      let theirs = [...left].filter((name) => name in defs)
      for (let name of theirs) left.delete(name)
      if (theirs.length) by[one.slug] = theirs
    }
    return by
  }

  // A restore answers once its stores are awake. The mark alone leaves each one
  // asleep until the directory's effect delivers it (@yaks/directory/trash
  // `delivered`), and meanwhile the directory names the app while its store
  // answers a page or a letter that it is in the trash. The effect still runs,
  // and stays the delivery that cannot be lost: one that fails here is reported
  // and left to it.
  let woken = async (env: E, apps: App[]) => {
    let rows: Rows = {
      get: (eids) =>
        host.meta(env).query(
          // A tree printed, every eid written as `parse` reads it back.
          whole(stringify(and(eq('entity.eid', list(...eids)), every()))),
          {
            trusted: true,
          },
        ),
    }
    for (let app of apps) {
      await delivered(host.children(env), rows, app.eid)
        .catch((why) => caught(why, { request: 'wake a restored store' }))
    }
  }

  // Everyone in the space, told their reach moved (declared.ts, T-33004) — the
  // same news being added to or removed from a space makes, because that is
  // exactly what happened to them: every view every app here declared appeared
  // or went. Not `rostered`, which asks one app's store what it declares: the
  // whole space went, so nothing is asked and everybody is told.
  let reachMoved = async (env: E, dir: Directory, space: Space) => {
    for (let person of await dir.members(space)) {
      await host.reachChanged(env, person)
    }
  }

  // A whole space into the trash, and out of it: the one word on the space row,
  // and everyone in it told their views moved. The apps are not touched — not
  // their marks, not their stores, not their bytes — so a space that comes back
  // comes back with the same apps in the same states it had (`space_restore`,
  // tools.ts). A sweep's own trashing is `kept`: it has no date and never
  // expires, because no person asked for it.
  let trashSpace = async (
    env: E,
    dir: Directory,
    space: Space,
    who: Who,
    kept = false,
  ) => {
    await mark(dir, space.eid, who, kept ? {} : { until: goes(nowOf(env)) })
    await reachMoved(env, dir, space)
  }

  let untrashSpace = async (
    env: E,
    dir: Directory,
    space: Space,
    who: Who,
  ) => {
    await mark(dir, space.eid, who, null)
    await woken(env, await dir.apps(space))
    await reachMoved(env, dir, space)
  }

  return { rehoming, trash, untrash, sharedWords, trashSpace, untrashSpace }
}
