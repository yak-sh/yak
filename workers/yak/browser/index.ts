// yak-browser's entry: Cloudflare's browser (@yaks/browser/cloudflare) answering
// @yaks/platform/browser-visit, with axe-core's browser bundle for the check,
// both in this Worker's script so only the isolates that render a draft compile
// them. `Session` lends the browser as it is to a script, which brings its own
// puppeteer (@yaks/code-mode/worker-loader).
import { WorkerEntrypoint } from 'cloudflare:workers'
import { type Binding, openSessions } from '@yaks/browser/cloudflare'
import type { Hold } from '@yaks/fp'
import { answer } from '@yaks/platform/browser-visit'
import { deferred } from '@yaks/workerd'
import axe from './axe.json' with { type: 'json' }

type Env = { BROWSER: Binding }

export let Session = deferred(
  WorkerEntrypoint,
  () =>
    Promise.resolve((_ctx: unknown, { BROWSER }: Env) => ({
      fetch: (req: Request) => BROWSER.fetch(req),
    })),
  ['fetch'],
)

export default {
  fetch: (
    req: Request,
    { BROWSER }: Env,
    ctx: { waitUntil: Hold },
  ): Promise<Response> =>
    answer(
      { ...openSessions(BROWSER), axe },
      undefined,
      ctx.waitUntil.bind(ctx),
    )(req),
}
