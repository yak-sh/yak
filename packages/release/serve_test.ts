// `yak release serve` names a directory as an app of the stack it runs
// against, and starts its child through the loan, here one in memory.
import type { Host } from '@yaks/host'
import { graph } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { ram } from '@yaks/ram'
import { cleanup, equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { PLACED } from './app-stack.ts'
import { serve } from './serve.ts'

let text = { type: 'string' }
let vocab = loadVocab([{
  $defs: {
    space: { component: true, type: 'object', properties: { slug: text } },
    app: {
      component: true,
      type: 'object',
      properties: {
        slug: text,
        space: text,
        access: text,
        store: text,
        version: { type: 'number' },
      },
    },
  },
}])
let dir = new URL('./fixtures/recipes', import.meta.url).pathname

let box = async (stacks = true) => {
  let home = await Deno.makeTempDir()
  cleanup(() => Deno.remove(home, { recursive: true }))
  let config = {
    db: './box.db',
    port: 9,
    person: mint(),
    plugins: ['@yaks/serving'],
    ...stacks ? { stacks: { app: { use: '@yaks/release/app-stack' } } } : {},
  }
  await Deno.writeTextFile(`${home}/yak.json`, JSON.stringify(config))
  let g = graph({ vocab, storage: ram(vocab) })
  let did: string[] = []
  let host = {
    graph: g,
    config,
    children: {
      here: {
        child: (kind: string, name: string) => ({
          fetch: (req: Request) => {
            did.push(`${kind} ${name} ${req.headers.get('x-yak-role')}`)
            return Promise.resolve(new Response('page'))
          },
          stop: () => {
            did.push('stop')
            return Promise.resolve()
          },
        }),
      },
    },
  } as unknown as Pick<Host, 'graph' | 'config' | 'children'>
  return { home, g, did, host, path: `${home}/yak.json` }
}

test('a served directory is an app of the stack, its child started afresh', async () => {
  let { home, g, did, host, path } = await box()
  equal(await serve(host, path, dir), 'http://127.0.0.1:9/recipes/')
  equal(did, ['stop', 'app local/recipes owner'])
  let [app] = await g.read('.app')
  let placed = JSON.parse(
    await Deno.readTextFile(`${home}/stacks/app/local%2Frecipes/${PLACED}`),
  )
  equal([placed.release, placed.app], [
    dir,
    { eid: app.entity.eid, slug: 'recipes' },
  ])
})

test('serving it again keeps its app, and its access unless told', async () => {
  let { g, host, path } = await box()
  let access = async () =>
    (await g.read('.app')).map((a) => (a.app as { access: string }).access)
  await serve(host, path, dir)
  equal(await access(), ['private'])
  await serve(host, path, dir, { access: 'public' })
  await serve(host, path, dir)
  equal(await access(), ['public'])
})

test('a stack that serves no apps says what to add', async () => {
  let { host, path } = await box(false)
  await throws(() => serve(host, path, dir), 'serves no apps')
})
