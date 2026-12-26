// A version of a space's app as a page, over the directory.
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Beside } from './talk-side.ts'
import type { Directory } from '@yaks/platform/directory-client'
import type { App } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import { versionPath } from '@yaks/platform/routes'
import {
  versionTitle,
  type VersionView,
  versionView,
} from '@yaks/release/version-view'
import { talkPage } from './talk-page.ts'

/** What the host lends a version's page. */
export type VersionHost<E> = {
  /** `person`'s own link to the version as it shipped */
  shipped: (
    env: E,
    dir: Directory,
    person: string,
    space: Space,
    app: App,
    version: number,
  ) => Promise<{ at: string }>
}

/** A version's page, or null where the space has no such app or version. */
export type VersionPage<E> = (
  env: E,
  space: Space,
  who: Who,
  dir: Directory,
  asked: { app: string; version: number },
  beside?: Beside,
) => Promise<Response | null>

/** A version of one of the space's apps (@yaks/release/version-view),
 * beside the chat app's side: who put it out and when, what its release says
 * it changed, the live app, and a link of the person's own to the version as
 * it shipped (`VersionHost.shipped`) where it is no longer live. Null where the
 * space has no such app or version. */
export let versionPages = <E extends Host>(
  host: VersionHost<E>,
): VersionPage<E> =>
async (
  env: E,
  space: Space,
  who: Who,
  dir: Directory,
  asked: { app: string; version: number },
  beside: Beside = {},
) => {
  let app = await dir.app(space, asked.app)
  let release = app && await dir.deployAt(app, asked.version)
  if (!app || !release) return null
  let person = who.person ?? ''
  let by = release.by
  let [named, link] = await Promise.all([
    by && by != space.eid ? dir.writers([by]) : null,
    release.version == app.version ? null : host.shipped(
      env,
      dir,
      person,
      space,
      app,
      release.version,
    ),
  ])
  let at = (n: number) => versionPath(space.slug, app.slug, n)
  let view: VersionView = {
    app: app.title || app.slug,
    version: release.version,
    live: app.version ?? null,
    at: release.at,
    by: by == space.eid ? space.operator : (by && named?.get(by)) || 'Someone',
    message: release.message,
    open: appUrl(space, app, env),
    shipped: link?.at ?? null,
    before: release.version > 1 ? at(release.version - 1) : null,
    after: release.version < (app.version ?? 0)
      ? at(release.version + 1)
      : null,
  }
  return talkPage(env, space, who, beside, {
    title: versionTitle(view),
    status: 200,
    listed: null,
    current: ['dashboard'],
    here: at(release.version),
    skip: ['#content', 'Skip to content'],
    main: versionView(view),
  })
}
