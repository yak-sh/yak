import { equal, ok, test } from '@yaks/testing'
import { compiler } from '../../packages/esbuild/testing.ts'
import type { Ask } from '@yaks/esbuild'
import { PACKER } from '@yaks/esbuild/file'
import { PACKED_BY } from '@yaks/esbuild/container'
import { connector, fresh } from './probe.ts'

for (let modules of [false, true]) {
  test(`a draft with D1 and R2 previews its interface without a worker (${modules ? 'modules' : 'bundle'})`, async () => {
    let asks: Ask[] = []
    let dispatched = 0
    let k = await fresh({
      HASHED_MODULES_SPACES: modules ? '*' : '',
      DISPATCH: {
        get: () => {
          dispatched++
          throw Error('A frontend preview must not dispatch a worker')
        },
      },
      ESBUILD: compiler(async (req) => {
        let { ask, pack } = await req.json() as {
          ask: Ask
          pack?: { roots: string[] }
        }
        if (pack) {
          return Response.json({
            entries: Object.fromEntries(
              pack.roots.map((p) => [p, 'preview.js']),
            ),
            files: { 'preview.js': 'export const draft = true' },
            links: { 'preview.js': [] },
          }, { headers: { [PACKED_BY]: String(PACKER) } })
        }
        asks.push(ask)
        return Response.json({
          pages: Object.fromEntries(
            ask.pages.map((p) => [p, 'export const draft = true']),
          ),
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        })
      }),
    })
    let agent = connector(k, k.owner.cookie)
    let at = { space: k.owner.name, app: 'scans' }
    await agent.tool('app_new', {
      ...at,
      slug: at.app,
      title: 'Scans',
      access: 'private',
      blank: true,
    })
    await agent.tool('app_files', {
      ...at,
      files: [
        {
          path: 'web/index.html',
          content:
            '<h1>Draft scans</h1><script type="module" src="preview.ts"></script>',
        },
        {
          path: 'web/preview.ts',
          content: 'export const draft: boolean = true',
        },
        // Do not even compile this server graph for a frontend preview.
        { path: 'web/server.ts', content: 'import "./missing-server-only.ts"' },
        {
          path: 'wrangler.jsonc',
          content: JSON.stringify({
            main: 'web/server.ts',
            assets: { directory: 'web', not_found_handling: 'none' },
            d1_databases: [{ binding: 'GUESTS' }],
            r2_buckets: [{ binding: 'SCANS' }],
          }),
        },
      ],
    })
    let shown = await agent.answer('app_preview', { ...at, screenshot: false })
    equal(shown.value?.frontend_only, true)
    equal(shown.value?.inactive_bindings, ['d1_databases', 'r2_buckets'])
    ok(shown.text.includes('Worker-backed features'))
    let url = new URL(String(shown.value?.url))
    let read = (file: string) => {
      let at = new URL(file, url)
      return k.at(at.host, at.pathname + at.search, {
        headers: { cookie: k.owner.cookie },
      })
    }
    let page = await read('')
    equal(page.status, 200)
    equal(page.headers.get('cache-control'), 'private, no-store')
    let html = await page.text()
    ok(html.includes('Draft scans'))
    let src = /<script type="module" src="([^"]*preview\.js\?v=[^"]+)"/.exec(
      html,
    )?.[1]
    if (modules) equal(typeof src, 'string', html)
    let script = await read(src ?? 'preview.ts')
    equal(script.status, 200)
    equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8')
    let js = await script.text()
    ok(js.includes('draft') && !js.includes(': boolean'), js)
    equal((await read('server.ts')).status, 404)
    equal((await read('guest/sign-in')).status, 404)
    equal((await read('api/private-scans')).status, 404)
    equal(dispatched, 0)
    equal(asks.map((a) => a.worker), modules ? [] : [undefined])
    await k.stop()
  })
}
