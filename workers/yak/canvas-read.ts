// What an app beside the chat is made of (@yaks/operator/canvas-read), over
// this Worker's admission, bucket, previews and directory.
import { gitLoan } from '@yaks/directory/directory-git'
import { canvasReads } from '@yaks/operator/canvas-read'
import { r2RawObjects } from '@yaks/platform/bucket'
import { DIRECTORY } from '@yaks/platform/names'
import type { Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { linkOf } from './preview.ts'
import { meta, storeOf } from './speaks.ts'
import { inAppCode } from './tool.ts'

export let { making, watchMaking } = canvasReads<Env>({
  code: (env, dir, who, at) =>
    inAppCode({ env, dir, person: who.person ?? '' }, at, true),
  objects: (env) => r2RawObjects(env.BLOBS),
  git: (env) => gitLoan(lentStore(env)),
  links: (env) => !!env.SESSION_SECRET,
  link: async (env, dir, space, app, who, draft) =>
    (await linkOf(
      { env, dir, person: who.person ?? '' },
      space,
      app,
      who,
      draft,
    )).at,
  directoryDoor: (env) => meta(env).door ?? storeOf(env.STORE, DIRECTORY),
})
