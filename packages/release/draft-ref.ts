// Which draft an app's Git repository shows. The draft ref's row stays where
// the last push left it when a release or a discard closes that draft, so
// whether the branch stands is read from the drafts and the live release.
import { DRAFT } from '@yaks/git'
import { type Held, refAt } from '@yaks/git/app-source'
import type { Directory } from '@yaks/directory/directory'
import type { App } from '@yaks/platform/directory-types'

/** An app's draft branch: `stored`, the commit its ref's row names, and
 * `tip`, the same commit while an open draft holds it or it is what the app
 * serves. A closed draft's branch has no tip, so pushing its commit again
 * opens a draft of it rather than finding the branch up to date. */
export let draftRef = async (
  dir: Pick<Directory, 'drafts' | 'written'>,
  refs: Held,
  app: App,
): Promise<{ stored: string | null; tip: string | null }> => {
  let stored = await refAt(refs, app.eid, DRAFT)
  if (!stored || stored == app.commit) return { stored, tip: stored }
  let drafts = await dir.drafts(app)
  // An app_files edit moves a pushed draft onto a commit of its own; its
  // written rows still name the push.
  let holds = drafts.some((d) => d.commit == stored) ||
    (await Promise.all(drafts.map((d) => dir.written(app, d.eid))))
      .flat().some((w) => w.commit == stored)
  return { stored, tip: holds ? stored : null }
}
