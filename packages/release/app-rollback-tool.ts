import type { Comp } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import type { Answer, AppWork } from './app-tools.ts'
import type { App } from '@yaks/platform/directory-types'
import { appUrl } from '@yaks/platform/host'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import {
  backTo,
  type Files,
  KEEP,
  type Version,
  whatChanged,
} from '@yaks/platform/versions'

/** What a host lends the tools that put a kept release live. */
export type Releases = {
  /** the only app this caller may roll back, for a recovery started by one */
  recovering?: string
  /** put a kept release live, refused where the app has moved past `expected` */
  activate: (
    at: AppAt,
    target: Version,
    expected?: number,
  ) => Promise<{ version: number; said: string }>
  /** the source files a release was made from */
  source: (version: Version) => Promise<Files>
  /** the files serving now, for an app whose live version is not on record */
  serving: (app: App) => Promise<Files>
}

/** Put an app back to a version it keeps, leaving its saved data alone. */
export let rollback = async (
  reach: Reach,
  { directory, releases, site }: Pick<
    AppWork,
    'directory' | 'releases' | 'site'
  >,
  args: Comp,
): Promise<Answer> => {
  let at = await reach.app(args, true, true)
  let { space, app } = at
  if (releases.recovering && releases.recovering != app.eid) {
    throw refuse(
      'access',
      'this recovery can only roll back the app that broke',
    )
  }
  let asked = args.version == null ? undefined : Number(args.version)
  // The versions by number, as app_versions counts them, and the two this
  // reads whole: an app keeps every deploy, and reading them all to put
  // one back grew with the app (T-5626). "Put it back" reads the
  // pointer's history beside them, which a named version needs none of.
  let [all, moves] = await Promise.all([
    directory.deployIndex(app),
    asked == null && app.version ? directory.switches(app) : [],
  ])
  let picked = backTo(all, moves, app.version ?? 0, asked)
  let wanted = [all.find((v) => v.version == app.version), picked]
  let whole = await directory.deploysAt(wanted.flatMap((v) => v ? [v] : []))
  let [live, want] = wanted.map((v) => v && whole.get(v.eid))
  if (!want && asked == null) {
    throw refuse(
      'missing',
      `${space.slug}/${app.slug} has ${
        all.length ? 'only one deploy' : 'no deploys'
      } — there is nothing earlier to go back to`,
    )
  }
  if (!want) {
    throw refuse(
      'missing',
      `no v${args.version} of ${space.slug}/${app.slug} — it keeps ${
        all.slice(0, KEEP).map((v) => `v${v.version}`).join(', ') || 'none'
      }${all.length > KEEP ? ` and ${all.length - KEEP} older` : ''}`,
    )
  }
  // What serves now is the live version's files, and only an app whose
  // live version is not on record reads its release's index. Both sides
  // of what changed are read beside the release, which needs neither.
  let sides = Promise.all([
    live ? releases.source(live) : releases.serving(app),
    releases.source(want),
  ])
  sides.catch(() => {})
  let { version, said } = await releases.activate(
    at,
    want,
    app.version ?? undefined,
  )
  // What was left is kept, and the way to it is said, so the next agent
  // need not read app_versions to undo this one.
  let left = live && live.version != version
    ? `\nv${live.version} is kept: app_rollback(app: '${app.slug}', ` +
      `version: ${live.version}) brings it back. Saved data is ` +
      'untouched; store_restore is its way back.'
    : ''
  let [now, then] = await sides
  return {
    text: `put ${space.slug}/${app.slug} back to v${version}, live ` +
      `now: ${appUrl(space, app, site)} — ${whatChanged(now, then)}` +
      left + said,
    space,
  }
}
