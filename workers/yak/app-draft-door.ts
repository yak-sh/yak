// What a member's acts on a draft (@yaks/release/draft-actions) are lent here:
// their admission, their preview links and this Worker's tools.
import type { DraftActing } from '@yaks/release/draft-actions'
import { issued, unbranched } from './preview.ts'
import { type Ctx, inAppCode } from './tool.ts'
import { call } from './tools.ts'
import { noted } from './unseen.ts'

export let draftActing = (ctx: Ctx, request: Request): DraftActing => ({
  // A getter, since reacquiring a target replaces the caller's directory.
  get directory() {
    return ctx.dir
  },
  admitted: (space, app) => inAppCode(ctx, { space, app }, true),
  issued: (space, app, draft) => issued(ctx, space, app, draft),
  unbranched: (space, app, draft) => unbranched(ctx.env, space, app, draft),
  deploy: (args) =>
    call({ ...ctx, memberRequest: request }, 'app_deploy', args),
  noted: (space, app, failure) =>
    noted({ ...failure, mirror: false }, {
      env: ctx.env,
      space,
      app,
      request,
      entrypoint: 'draft release',
    }),
})
