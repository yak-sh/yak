// yak-browser's entry: Cloudflare's browser (@yaks/browser/cloudflare) answering
// @yaks/browser/visit, with axe-core's browser bundle for the check,
// both in this Worker's script so only the isolates that render a draft compile
// them. `Session` lends the browser as it is to a script, which brings its own
// puppeteer (@yaks/code-mode/worker-loader).
import { WorkerEntrypoint } from 'cloudflare:workers'
import {
  type Binding,
  lentBrowser,
  openSessions,
} from '@yaks/browser/cloudflare'
import type { Hold } from '@yaks/fp'
import { answer } from '@yaks/browser/visit'
import { codeKey } from '@yaks/browser/visit-wire'
import type { Bucket } from '@yaks/blob/object'
import { deferred } from '@yaks/workerd'
import { type Bindings, outside, within } from '@yaks/workerd/defects'
import axe from './axe.json' with { type: 'json' }

type Env = Pick<Bindings, 'ERRORS' | 'ENVIRONMENT'> & {
  BROWSER: Binding
  /** Read for the sign-in code a visit's caller sent it, and nothing else. */
  BLOBS?: Pick<Bucket, 'get'>
}
type Ctx = { waitUntil: Hold }

// What Browser Run failed is counted here. Any other failure is the caller's
// to report: it is thrown or answered to it.
let counting = <T>(env: Env, ctx: Ctx, run: () => T): T =>
  within(env, {}, run, undefined, {
    report: () => {},
    retain: ctx.waitUntil.bind(ctx),
  })

export let Session = deferred(
  WorkerEntrypoint,
  () =>
    Promise.resolve((ctx: Ctx, env: Env) => ({
      fetch: (req: Request) =>
        counting(env, ctx, () => lentBrowser(env.BROWSER, outside())(req)),
    })),
  ['fetch'],
)

export default {
  fetch: (
    req: Request,
    env: Env,
    ctx: Ctx,
  ): Promise<Response> =>
    counting(env, ctx, () =>
      answer(
        { ...openSessions(env.BROWSER, outside()), axe },
        undefined,
        ctx.waitUntil.bind(ctx),
        async (id) => {
          let sent = await env.BLOBS?.get(codeKey(id))
          return sent
            ? new TextDecoder().decode(await sent.arrayBuffer())
            : null
        },
      )(req)),
}
