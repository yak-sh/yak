import { equal, ok, test } from '@yaks/testing'
import { appServer, exchange } from '@yaks/platform/app-mcp'
import { commandReply, workerReply } from '@yaks/platform/app-command'
import { parseTools } from '@yaks/tools/declared'
import { guide, wrapPrompt, wrapSize } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import { sparkGuide } from '@yaks/print/spark'
import type { Binding } from '@yaks/store'
import printbound from './vocab.json' with { type: 'json' }
import { memory } from './storefront_fixture.ts'
import { story } from './storybook.ts'
import worker from './worker.ts'

let who = { person: crypto.randomUUID(), role: null, reads: false }
let unused = () => {
  throw new Error('Unexpected storage or file access')
}
let binding = { fetch: unused }
let env = { APP: binding, STORE: binding, FILES: binding }
let server = (APP: Binding) =>
  appServer({
    info: { name: 'printbound', version: '1' },
    who,
    tools: parseTools(printbound),
    file: unused,
    run: (name, tool, args) =>
      commandReply('printbound', who, name, tool, args, {
        apply: unused,
        query: unused,
        worker: async (path, args) => {
          let res = await worker.fetch(
            new Request('https://printbound.net' + path, {
              method: 'POST',
              headers: { 'x-yak-person': who.person },
              body: JSON.stringify(args),
            }),
            { ...env, APP },
          )
          if (!res?.ok) throw new Error('Guide unavailable')
          return workerReply(res, name, 'printbound')
        },
      }),
  })
let call = async (method: string, params = {}, app: Binding = binding) => {
  let response = await exchange(
    server(app),
    new Request('https://printbound.net/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  )
  return (await response.json()).result
}
let name = 'storybook_guide'

test('a customer can get the writing and illustration guide over MCP before creating a book', async () => {
  let { tools } = await call('tools/list')
  ok(
    tools.find((tool: { name: string }) => tool.name == name)?.annotations
      .readOnlyHint,
  )
  let { content } = await call('tools/call', { name, arguments: {} })
  ok(content[0].text.includes(story()))
  ok(content[0].text.includes(sparkGuide))
  ok(content[0].text.includes(guide))
})

test('the connector remembers an author’s story and returns only a fresh pick to the next writer', async () => {
  let { binding } = memory(printbound)
  let app: Binding = {
    fetch(path, init) {
      if (path !== '/ai/run') return binding.fetch(path, init)
      let { input } = JSON.parse(String(init!.body))
      let data = input.text.map((text: string) =>
        text.includes('raft')
          ? [1, 0, 0]
          : text.includes('choir')
          ? [0, 1, 0]
          : [0, 0, 1]
      )
      return Promise.resolve(Response.json({ data }))
    },
  }
  let spark = async (args: object) =>
    (await call('tools/call', { name: 'spark', arguments: args }, app))
      .structuredContent
  let chosen = 'A child builds a raft for a family of mice.'
  equal(await spark({ chosen }), { premise: chosen })
  let premise = 'A shy cricket joins a choir by tapping the beat.'
  let premises = [
    'A child ferries mice on a homemade raft.',
    'A child follows a firefly into a moon garden.',
    'A lost star needs help finding its way home.',
    premise,
  ]
  equal(await spark({ premises }), { premise })
  equal(await spark({ premises }), { retry: true })
})

test('the MCP guide sizes the wrap for the final binding and interior page count', async () => {
  let title = 'A Garden for Maya'
  for (let product of ['hardcover', 'picture']) {
    let pages = 85
    let { content } = await call('tools/call', {
      name,
      arguments: { product, pages, title },
    })
    let prompt = content[0].text
    ok(prompt.includes(wrapPrompt(products[product], pages, title)))
    ok(prompt.includes(wrapSize(products[product], pages)))
  }
})

test('an invalid page count gets a refusal before the guide sizes a cover', async () => {
  let res = await worker.fetch(
    new Request('https://printbound.net/service/storybook_guide', {
      method: 'POST',
      body: JSON.stringify({ pages: -1 }),
    }),
    env,
  )
  equal(res?.status, 400)
})
