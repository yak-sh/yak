import { scriptBrowser } from '@yaks/browser/script'
import { type Env, hasScriptBrowser } from './env.ts'
import { opened, seal } from '@yaks/platform/seal'
import { url } from '@yaks/platform/host'
import { sharing } from '@yaks/workerd/shared'

// The puppeteer a script's browser runs (puppeteer-asset.ts), read from this
// version's assets once per isolate, and only by a script that browses.
let modules = new WeakMap<Env['ASSETS'], string>()
export let puppeteer = (env: Env) =>
  sharing(modules, env.ASSETS, async () => {
    let r = await env.ASSETS.fetch(new Request(url(env, '/_puppeteer.js')))
    if (r.ok) return await r.text()
    await r.body?.cancel()
    throw new Error(`script puppeteer ${r.status}`)
  })

/** Each Dynamic Worker gets its own signed browser references. The loader
 * accepts a Worker service binding and keeps its props in the parent Worker. */
export let scriptBrowserDoor = (
  env: Env,
  scope: string,
): (req: Request) => Promise<Response> => {
  if (!hasScriptBrowser(env)) {
    throw new Error('Script browser service is not configured')
  }
  let { BROWSER_SESSION: browser, SESSION_SECRET: key } = env
  return scriptBrowser((req) => browser.fetch(req), {
    issue: (id) => seal('script-browser-session', { scope, id }, key),
    open: async (ref) => {
      let claim = await opened<{ scope: string; id: string }>(
        'script-browser-session',
        ref,
        key,
      )
      return claim?.scope == scope ? claim.id : undefined
    },
  })
}
