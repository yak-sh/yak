// The tab a person lends their Operator from the yaks.app extension's side
// panel (@yaks/operator/operator-browser), as this Worker keeps what it says:
// the page's words are the call's result, and a screenshot an Operator file
// the result carries, so the model is shown it beside the call that took it
// (@yaks/operator/operator-runtime `shown`).
import {
  type BrowsersLent,
  browserTools as lentTools,
  type Said,
} from '@yaks/operator/operator-browser'
import type { Told, Tool, ToolContext } from '@yaks/session'
import { fromBase64 } from '@yaks/fp'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import type { OperatorStore } from '@yaks/operator/operator-store'

export type { BrowsersLent }

// The kinds of picture a screenshot may be.
/** The picture types a screenshot is kept and shown as. */
export let PICTURE = /^image\/(png|jpeg|webp|gif)$/

let told = async (
  env: Env,
  space: Space,
  store: Pick<OperatorStore, 'g'>,
  ctx: Pick<ToolContext, 'call'> | undefined,
  a: Said,
): Promise<Told> => {
  let text = a.text ?? ''
  if (!a.image) return text
  if (!PICTURE.test(a.image.mime)) {
    throw new Error(`A browser sent a screenshot as ${a.image.mime}`)
  }
  let { keepFile } = await import('./channels-host.ts')
  let { madeFiles } = await import('@yaks/operator/operator-kept')
  let file = await keepFile(
    env,
    space,
    `screenshot.${a.image.mime.slice('image/'.length)}`,
    a.image.mime,
    fromBase64(a.image.base64),
  )
  return madeFiles(
    store,
    ctx,
    `${text}\nThe screenshot is shown to you beside this.`,
    [file],
  )
}

/** The browser tools a person's Operator is offered, each run by asking
 * their browser: none while they have no browser open. */
export let browserTools = (
  env: Env,
  space: Space,
  person: string,
  lent: BrowsersLent,
  store: Pick<OperatorStore, 'g'>,
  turn?: Parameters<typeof lentTools>[3],
): Tool[] =>
  lentTools(
    person,
    lent,
    (said, ctx) => told(env, space, store, ctx, said),
    turn,
  )
