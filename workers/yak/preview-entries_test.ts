import { equal, ok, test } from '@yaks/testing'
import type { Ask } from '@yaks/esbuild'
import { strip } from '@yaks/esbuild/strip'
import { seeded } from './serving-data-probe.ts'
import { ADA } from '../../packages/identity/testing.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { BRANCH } from '@yaks/store/door'
import { drafted } from '@yaks/store/page-notice'
import { handler } from './kernel.ts'
import { connectorTools } from './connector-tools.ts'
import { type Ctx, TOOLS } from './tools.ts'
import type { Drafted } from '@yaks/release/written'
import type { Env } from './env.ts'

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

let previews = connectorTools.filter(({ name }) => name == 'app_preview')

let fixture = async () => {
  let asks: Ask[] = []
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (req: Request) => {
        let { ask } = await req.json() as { ask: Ask }
        asks.push(ask)
        return Response.json({
          pages: Object.fromEntries(ask.pages.map((p) => [p, 'export {}'])),
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        })
      },
      strip,
    },
  } as Partial<Env>)
  let { dir } = await seeded(p.env, 'public', p.dir)
  let ctx: Ctx = { env: p.env, dir, person: ADA }
  let run = (name: string, args: Record<string, unknown>) =>
    TOOLS.find((t) => t.name == name)!.run(ctx, args)
  await run('app_new', { slug: 'entries', title: 'Entries' })
  await run('app_files', {
    app: 'entries',
    files: Object.entries({
      'index.html': '<script type="module" src="views.ts"></script>' +
        '<script type="module" src="main.ts"></script>',
      'views.ts': "import { title } from './parts/title.ts'; export { title }",
      'main.ts': "import { title } from './parts/shared.ts'; export { title }",
      'parts/title.ts': "export let title = 'Soup'",
      'parts/shared.ts': "export let title = 'Shared'",
      'unread.ts': 'export {}',
    }).map(([path, content]) => ({ path, content })),
  })
  let out = await previews[0].run(ctx, { app: 'entries', screenshot: false })
  let link = String(out.value!.url)
  let sent: { draft: Drafted }[] = []
  // A write answers once it lands and its pages hear of it apart (T-5250),
  // so a write here resolves once the page has heard of it.
  let heard: (() => void)[] = []
  let stores = p.env.STORE
  p.env.STORE = {
    ...stores,
    get: (id, options) => ({
      fetch: (req: Request) =>
        new URL(req.url).pathname == '/drafted'
          ? drafted(req, (packet) => {
            // A draft's pages are on its branch of the app's store.
            ok(req.headers.get(BRANCH))
            sent.push(JSON.parse(packet))
            heard.shift()?.()
          })
          : stores.get(id, options).fetch(req),
    }),
  }
  let write = async (path: string, content: string) => {
    let told = new Promise<void>((resolve) => heard.push(resolve))
    await run('app_files', { app: 'entries', path, content })
    await told
  }
  let request = (path: string) =>
    handler.fetch(new Request(new URL(path, link)), p.env)
  return { p, asks, sent, write, request }
}

let dependency = await fixture()
test('a draft write names the compiled page entry importing it without compiling until requested', async () => {
  let { asks, sent, write, request } = dependency
  await write('parts/title.ts', "export let title = 'Stew'")
  equal(
    sent.at(-1)!.draft.files.map(({ path, entries }) => ({ path, entries })),
    [
      { path: 'parts/title.ts', entries: ['views.ts'] },
    ],
  )
  equal(asks.length, 1)
  equal((await request('views.ts')).status, 200)
  // The app's pages share packs of shared modules, so they compile together.
  equal(asks.at(-1)!.pages, ['views.ts', 'main.ts'])
})

let skipped = await fixture()
test('a draft dependency write uses the last served plan when another write has not been requested', async () => {
  let { asks, sent, write } = skipped
  await write('unread.ts', 'export let unread = true')
  await write('parts/title.ts', "export let title = 'Stew'")
  equal(sent.at(-1)!.draft.files[0].entries, ['views.ts'])
  equal(asks.length, 1)
})

let changed = await fixture()
test('a draft notice follows the newest served import graph, naming every entry reached', async () => {
  let { sent, write, request } = changed
  await write(
    'main.ts',
    "import { title } from './parts/title.ts'; export { title }",
  )
  await request('main.ts')
  await write('parts/title.ts', "export let title = 'Stew'")
  equal(sent.at(-1)!.draft.files[0].entries, ['views.ts', 'main.ts'])
  await write('parts/shared.ts', "export let title = 'Old import'")
  equal(sent.at(-1)!.draft.files[0].entries, undefined)
})
