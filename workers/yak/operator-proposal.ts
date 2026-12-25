// What this Worker lends the review of an app proposal
// (@yaks/operator/operator-proposal): the space's Builder it is queued at, and
// the platform's tools.
import {
  REVIEW_PATH,
  type Reviewed,
  reviewerTools as reviewing,
} from '@yaks/operator/operator-proposal'
import type { App, Space } from '@yaks/platform/directory-types'
import { builderOf, SPACE } from './build-door.ts'
import { directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import type { Ctx } from './tool.ts'

/** A pending proposal with the Operator as reviewer dispatches one durable
 * conversation. Repeating the enqueue addresses the same request. */
export let queueProposalReview = async (
  env: Env,
  space: Space,
  app: App,
  proposal: string,
) => {
  let [person] = await directoryAt(env).owners(space)
  if (!person) throw new Error(`No owner for proposal review in ${space.slug}`)
  let response = await builderOf(env, space.eid)(() =>
    new Request(`https://builder${REVIEW_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space.eid,
      },
      body: JSON.stringify({ person, app: app.eid, proposal }),
    })
  )
  if (!response.ok) {
    throw new Error(
      `Proposal review could not be queued: ${await response.text()}`,
    )
  }
  await response.body?.cancel()
}

export let reviewerTools = (ctx: Ctx, scope: Reviewed) =>
  reviewing<Ctx>(async () => (await import('./tools.ts')).TOOLS, ctx, scope)
