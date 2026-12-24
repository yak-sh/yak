// What a host of the platform's directory lends its Git effects
// (@yaks/git/effects): the Git storage it holds, the directory's door, and the
// drafts kept before Git.
import type { AppGit } from '@yaks/git/effects'
import { gitLoan, type GitStorage, held } from '@yaks/directory/directory-git'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Row } from '@yaks/platform/directory-row'
import { spaceOf } from '@yaks/platform/directory-space'
import type { Meta } from '@yaks/platform/meta'

/** The loan, none where the host keeps no Git objects. `meta` is its
 * directory. */
export let gitRuns = (
  env: GitStorage & { CLOCK?: { now(): number } },
  meta: () => Meta,
  more: Pick<AppGit, 'pack'> = {},
): AppGit | undefined => {
  let loan = gitLoan(env)
  if (!loan) return
  return {
    ...more,
    loan,
    refs: () => held(meta(), true),
    space: (row) => {
      let { eid, slug, store } = spaceOf(row as Row)
      return { eid, slug, store }
    },
    drafts: async (dir, spent) => {
      let { importDrafts } = await import('./written.ts')
      await importDrafts(r2RawObjects(env.BLOBS!), loan, dir, spent)
    },
    now: () => env.CLOCK?.now() ?? Date.now(),
  }
}
