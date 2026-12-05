// A deploy after a preview releases the build the preview made of the same
// files: the compiler is asked once, by the preview (tools.ts `released`,
// preview.ts `fromPreview`).
import { equal, test } from '@yaks/testing'
import { connector, fresh } from './probe.ts'
import { compiler } from './testing.ts'

let PAGE = [
  {
    path: 'index.html',
    content: '<script type="module" src="main.ts"></script>',
  },
  { path: 'main.ts', content: 'let n: number = 1' },
]

let pkg = (range: string) => ({
  path: 'package.json',
  content: `{"dependencies":{"three":"${range}"}}`,
})

// An app whose compiler answers each package.json with a lock of its own, as
// an install that resolves its ranges does; `asked` is the pages each
// compile was asked for.
let app = async () => {
  let asked: string[][] = []
  let k = await fresh({
    ESBUILD: compiler(async (req) => {
      let { ask } = await req.json() as {
        ask: { pages: string[]; files: Record<string, string> }
      }
      asked.push(ask.pages)
      let manifest = ask.files['package.json']
      return Response.json({
        pages: Object.fromEntries(ask.pages.map((p) => [p, `/* ${p} */`])),
        assets: {},
        errors: [],
        notes: [],
        installed: [],
        ...manifest ? { lock: JSON.stringify({ manifest }) } : {},
      })
    }),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'built' }
  await agent.tool('app_new', { space: at.space, slug: at.app, title: 'Built' })
  return {
    asked,
    write: (files: typeof PAGE) => agent.tool('app_files', { ...at, files }),
    preview: () => agent.answer('app_preview', { ...at, screenshot: false }),
    deploy: () => agent.tool('app_deploy', at),
  }
}

// The compiles a preview and then a deploy of `files` asked for.
let shown = async (files: typeof PAGE) => {
  let a = await app()
  await a.write(files)
  await a.preview()
  await a.deploy()
  return a.asked
}

test('a deploy releases what its preview compiled, asking the compiler nothing', async () => {
  equal(await shown(PAGE), [['main.ts']])
})

test('a deploy releases the lock its preview installed with', async () => {
  equal(await shown([...PAGE, pkg('*')]), [['main.ts']])
})

test('a deploy releases the lock its preview installed over the last release’s', async () => {
  let a = await app()
  await a.write([...PAGE, pkg('1')])
  await a.deploy()
  await a.write([pkg('2')])
  await a.preview()
  await a.deploy()
  equal(a.asked, [['main.ts'], ['main.ts']])
})

test('a space releasing modules previews its draft as modules, asking the compiler nothing', async () => {
  let asked: unknown[] = []
  let k = await fresh({
    HASHED_MODULES_SPACES: '*',
    ESBUILD: compiler(async (req) => {
      asked.push(await req.json())
      return new Response('no compile', { status: 500 })
    }),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'built' }
  await agent.tool('app_new', { space: at.space, slug: at.app, title: 'Built' })
  await agent.tool('app_files', { ...at, files: PAGE })
  await agent.answer('app_preview', { ...at, screenshot: false })
  await agent.tool('app_deploy', at)
  equal(asked, [])
})
