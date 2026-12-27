// The door a dropped file is posted to (@yaks/release/app-drop), over this
// Worker's directory, sessions, pages and tools.
import { dropDoor } from '@yaks/release/app-drop'
import { r2RawObjects } from '@yaks/platform/bucket'
import { releaseDraft } from '@yaks/release/draft-actions'
import { draftActing } from './app-draft-door.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { draftHost } from './draft-files.ts'
import { bound, type Env } from './env.ts'
import { dropped, nothingHere } from '@yaks/site/status-pages'
import { whoIs } from './session.ts'
import { type Ctx, inAppCode } from './tool.ts'
import { call } from './tools.ts'

export let fetch = dropDoor<Env>({
  directory: (env) => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  raw: (env) => r2RawObjects(env.BLOBS),
  whoIs,
  dropped,
  nothingHere,
  dropping: (env, { dir, person, req }) => {
    let ctx: Ctx = { env, dir, person }
    return {
      made: (space, slug, title) =>
        call(ctx, 'app_new', { space: space.slug, slug, title, blank: true }),
      admitted: (space, slug) =>
        inAppCode(ctx, { space: space.slug, app: slug }, true),
      drafting: draftHost(env),
      release: (at, draft, message) =>
        releaseDraft(draftActing(ctx, req), at, draft, message),
    }
  },
})
