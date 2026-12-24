// An app put back on a version it served, or its live version made again:
// releases of what an app already has, rather than of a draft.
import type { Door } from '@yaks/durable-object/door'
import { released, type Releasing } from './app-release.ts'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { unfenced } from './release-record.ts'

/** An app and the caller's standing in it, read again. */
export type Standing = (
  space: Space,
  app: App,
) => Promise<{ app?: App; who: Who; store?: Door }>

/** Each app a refused space push put live, back at the version it served
 * before (git_receive.ts): what the push put live is in no commit on the
 * space's branch. `live` is the version the push put live, by app; an app
 * something has moved on from it since is left where it is. */
export let takenBack = async (
  host: Releasing,
  standing: Standing,
  space: Space,
  before: App[],
  live: Map<string, number>,
): Promise<void> => {
  for (let was of before) {
    let ours = live.get(was.eid)
    if (ours == null || !was.version) continue
    let { app, who, store } = await standing(space, was)
    if (app?.version != ours) continue
    let want = await host.directory.deployAt(app, was.version)
    if (!want) continue
    await released(host, space, app, who, store!, {
      target: want,
      expectedVersion: ours,
    })
  }
}

/** Make an app's live version again as itself, its pages and worker compiled
 * by the toolkit that serves it now, where the toolkit it was compiled with
 * has moved on (toolkit.ts): how a fix in a shared package reaches an app
 * that has not deployed since. Its files and its draft are as they were.
 *
 * It takes the fence `take`, and `left` is the one its last run took (both
 * remake.ts `remade`'s). That run died holding it, so it is lifted here
 * rather than waited out, and the person's edits it held go on. */
export let recompileRelease = async (
  host: Releasing,
  space: Space,
  app: App,
  { left, take, behind }: {
    left?: string | null
    take?: string
    /** whether the toolkit moved on from a release, asked by a remake
     * (remake.ts), which makes nothing where it has not */
    behind?: (source: string) => Promise<boolean>
  } = {},
): Promise<void> => {
  let current = await host.directory.app(space, app.slug)
  if (!current || current.eid != app.eid || current.source != app.source) {
    return
  }
  let who: Who = { person: null, role: 'owner', administrative: true }
  if (left && current.fence == left) {
    await unfenced(host.directory, current, left, who)
  }
  // A remake's page was served by a kernel whose toolkit had moved on; the
  // kernel the directory's alarm asks can still be the deploy before,
  // with that deploy's catalog. A remake there compiled the old source again
  // and recorded it, so every later page asked again (T-2720). It waits for a
  // page served once the toolkit here is the new one.
  if (behind && !await behind(current.source!)) return
  let live = current.version
    ? await host.directory.deployAt(current, current.version)
    : undefined
  if (!live) {
    throw new Error(
      `${space.slug}/${app.slug} serves version ${current.version}, which ` +
        'has no retained release to make again',
    )
  }
  await released(
    host,
    space,
    current,
    who,
    host.store(space, current),
    {
      target: live,
      expectedVersion: live.version,
      recompile: true,
      fence: take,
    },
  )
}
