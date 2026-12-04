// A deploy after a preview releases the build the preview made of the same
// files: the compiler is asked once, by the preview (tools.ts `released`,
// preview.ts `fromPreview`).
import { equal, test } from '@yaks/testing'
import { connector, fresh } from './probe.ts'
import { compiler } from './testing.ts'

test('a deploy releases what its preview compiled, asking the compiler nothing', async () => {
  let asked: string[][] = []
  let k = await fresh({
    ESBUILD: compiler(async (req) => {
      let { ask } = await req.json() as { ask: { pages: string[] } }
      asked.push(ask.pages)
      return Response.json({
        pages: Object.fromEntries(ask.pages.map((p) => [p, `/* ${p} */`])),
        assets: {},
        errors: [],
        notes: [],
        installed: [],
      })
    }),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'built' }
  await agent.tool('app_new', { space: at.space, slug: at.app, title: 'Built' })
  await agent.tool('app_files', {
    ...at,
    files: [
      {
        path: 'index.html',
        content: '<script type="module" src="main.ts"></script>',
      },
      { path: 'main.ts', content: 'let n: number = 1' },
    ],
  })
  await agent.answer('app_preview', { ...at, screenshot: false })
  equal(asked, [['main.ts']])
  await agent.tool('app_deploy', at)
  equal(asked, [['main.ts']])
})
