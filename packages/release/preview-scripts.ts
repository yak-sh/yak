/**
 * The scripts an app's preview links run: one for each open draft, and one
 * for each earlier version a link shows.
 *
 * @module
 */
import type { Directory } from '@yaks/directory/directory'
import { withLegacy } from '@yaks/platform/draft-row'
import type { App } from '@yaks/platform/directory-types'
import { linkFor, scriptOf } from './preview.ts'

/** The names of the scripts `app`'s preview links run. */
export let previewScripts = async (
  dir: Pick<Directory, 'drafts' | 'previewLinks' | 'deployAt'>,
  app: App,
): Promise<string[]> => {
  let [drafts, links] = await Promise.all([
    dir.drafts(app),
    dir.previewLinks({ app: app.eid }),
  ])
  let versions = new Set(links.flatMap((l) => l.version ?? []))
  let releases = await Promise.all(
    [...versions].map((version) => dir.deployAt(app, version)),
  )
  return [
    ...withLegacy(app, drafts).map((d) => linkFor(app, d)),
    ...releases.flatMap((r) => r?.eid ?? []),
  ].map((link) => scriptOf(app.eid, link))
}
