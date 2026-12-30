// A draft's worker that serves a page it read from its files (`env.FILES`):
// that read is given a `<base>`, and the page it answers with still loads its
// scripts' modules and what they import through an import map, as the released
// app's does.
import { equal, test } from '@yaks/testing'
import { handler } from './kernel.ts'
import { connector, fresh } from './probe.ts'
import { compiler } from '../../packages/esbuild/testing.ts'

let { shim } = await import('@yaks/release/app-worker-shim')
let data = (source: string) =>
  'data:text/javascript,' + encodeURIComponent(source)
let worker = `export default {
  async fetch(req, env) {
    let page = await (await env.FILES.fetch('/page.html')).text()
    let root = new URL(req.headers.get('x-yak-mount'), req.url).href
    return new Response(page.replaceAll('src="./', 'src="' + root), {
      headers: { 'content-type': 'text/html' },
    })
  }
}`
let { default: router } = await import(
  data(shim().replaceAll('"./worker.js"', JSON.stringify(data(worker))))
)

test("a page a draft's worker serves from its files maps what its scripts import", async () => {
  let k = await fresh(
    { HASHED_MODULES_SPACES: '*', ESBUILD: compiler() },
    (env) => {
      Object.assign(env, { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'a-token' })
      env.DISPATCH = {
        get: () => ({
          fetch: (req: Request) =>
            router.fetch(
              req,
              {},
              {},
              (inner: Request) => handler.fetch(inner, env),
            ),
        }),
      }
    },
  )
  let real = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(Response.json({
      success: true,
      errors: [],
      result: { id: 'preview', deployment_id: 'dep-1' },
    }))) as typeof fetch
  try {
    let agent = connector(k, k.owner.cookie)
    let at = { space: k.owner.name, app: 'served' }
    await agent.tool('app_new', {
      blank: true,
      space: at.space,
      slug: at.app,
      title: 'Served',
    })
    await agent.tool('app_files', {
      ...at,
      files: [
        { path: 'worker.js', content: worker },
        {
          path: 'page.html',
          content:
            '<html><head></head><body><script type="module" src="./send.ts"></script></body></html>',
        },
        {
          path: 'send.ts',
          content: "import { n } from './count.ts'\nconsole.log(n)",
        },
        { path: 'count.ts', content: 'export let n: number = 1' },
      ],
    })
    let preview = await agent.answer('app_preview', {
      ...at,
      screenshot: false,
    })
    let link = new URL(String(preview.value?.url))
    let page = await (await k.at(link.host, link.pathname)).text()
    let map = /<script type="importmap">(.*?)<\/script>/.exec(page)?.[1]
    let imports = JSON.parse(map ?? '{}').imports ?? {}
    let count = imports[`${link.pathname}count.ts`]
    equal(/count\.js\?v=[a-f0-9]{64}/.test(count), true, page)
    equal(/src="[^"]*send\.js\?v=[a-f0-9]{64}/.test(page), true, page)
  } finally {
    globalThis.fetch = real
  }
  await k.stop()
})
