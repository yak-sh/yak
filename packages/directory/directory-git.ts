// What this host lends @yaks/git to keep an app's source (@yaks/git/app-source):
// its bucket, the Git object store's door, and the names commits are written
// under; and the directory's door as the refs beside them.
import type { GitLoan, Held, Recording } from '@yaks/git/app-source'
import { writes } from '@yaks/git/app-source'
import type { Bucket } from '@yaks/blob'
import type { Children } from '@yaks/host/children'
import { r2Objects, r2RawObjects } from '@yaks/platform/bucket'
import { GIT, storeOf } from '@yaks/platform/door'
import { spaceHost } from '@yaks/platform/host'
import { KERNEL, type Meta, metaOf } from '@yaks/platform/meta'
import { writerName } from '@yaks/platform/stamps'
import { changeNote, own } from '@yaks/platform/versions'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'

/** The bindings a loan of Git storage is made from: the bucket the bytes are
 * in, the stores the object store is one of, and the apex clone URLs are
 * written under. */
export type GitStorage = {
  BLOBS?: Bucket
  STORE?: Children
  APEX?: string
}

/** The directory as @yaks/git reads and writes it, over its door. */
export let held = (m: Meta, live = false): Held => ({
  read: (line) => m.query(line, { live }),
  write: (bundles) => m.apply(bundles, KERNEL),
})

/** A host's loan of Git storage, none where it lacks the bucket or the object
 * store. */
export let gitLoan = (env: GitStorage = {}): GitLoan | undefined => {
  let { STORE, BLOBS } = env
  if (!STORE || !BLOBS) return undefined
  return {
    store: () => writes(held(metaOf(storeOf(STORE, GIT)))),
    purge: (eids) => metaOf(storeOf(STORE, GIT)).purgeTrashEntities!(eids),
    blobs: () => r2Objects(BLOBS),
    raw: () => r2RawObjects(BLOBS),
    memory: STORE,
    origin: (space) => `https://${spaceHost(env, space)}`,
    committer: { name: 'yaks.app', email: 'git@yaks.app' },
    pseudonym: 'users.yaks.app',
    called: writerName,
    own,
    note: changeNote,
    report: caught,
    later: (work) => background(apart(work)),
  }
}

/** A host's {@link Recording}, none where it keeps no Git objects. `meta` is
 * the host's own directory. */
export let recordingIn = (
  env: GitStorage,
  meta: () => Meta,
): Recording | undefined => {
  let git = gitLoan(env)
  return git && { git, refs: held(meta()) }
}
