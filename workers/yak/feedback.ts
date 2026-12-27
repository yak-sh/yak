// What a person sends support and reads back (@yaks/operator/feedback-door),
// over this Worker's directory store, sign-in and tracker.
import { feedbackDoor } from '@yaks/operator/feedback-door'
import { metIn } from './app-errors.ts'
import type { Env } from './env.ts'
import { listingOf } from './operator-lists.ts'
import { sessionAt } from './session.ts'
import { meta } from './speaks.ts'
import { type Ctx, ownSpace } from './tool.ts'

export let {
  pageFeedback,
  pageScreenshot,
  threadPage,
  faultFeedback,
  readableThread,
} = feedbackDoor<Env, Ctx>({
  meta: (env) => meta(env),
  metIn: (...asked) => metIn(...asked),
  ownSpace: (...asked) => ownSpace(...asked),
  sessionAt: (...asked) => sessionAt(...asked),
  listingOf: (...asked) => listingOf(...asked),
})
