/**
 * The scripts an app's preview links run: one for each worker a link's states
 * were built with, found by the tag they wear, and the one each link's states
 * shared before that.
 *
 * @module
 */
import { type AppAccount, scriptsTagged } from '@yaks/cloudflare/app-scripts'
import type { Directory } from '@yaks/directory/directory'
import { withLegacy } from '@yaks/platform/draft-row'
import type { App } from '@yaks/platform/directory-types'
import { previewsTag } from '@yaks/platform/names'
import { linkFor, scriptOf } from './preview.ts'

/** The names of the scripts `app`'s preview links run. */
export let previewScripts = async (
  env: AppAccount,
  dir: Pick<Directory, 'drafts' | 'previewLinks' | 'deployAt'>,
  app: App,
): Promise<string[]> => {
  let [made, drafts, links] = await Promise.all([
    scriptsTagged(env, previewsTag(app.eid)),
    dir.drafts(app),
    dir.previewLinks({ app: app.eid }),
  ])
  let versions = new Set(links.flatMap((l) => l.version ?? []))
  let releases = await Promise.all(
    [...versions].map((version) => dir.deployAt(app, version)),
  )
  let shared = [
    ...withLegacy(app, drafts).map((d) => linkFor(app, d)),
    ...releases.flatMap((r) => r?.eid ?? []),
  ].map((link) => scriptOf(app.eid, link))
  return [...new Set([...made, ...shared])]
}
