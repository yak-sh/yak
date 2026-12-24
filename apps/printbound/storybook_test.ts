import { equal, ok, test } from '@yaks/testing'
import { appServer, exchange } from '@yaks/connector/app-mcp'
import { commandReply, workerReply } from '@yaks/connector/app-command'
import { parseTools } from '@yaks/tools/declared'
import { guide, wrapPrompt, wrapSize } from '@yaks/print/illustration'
import { catalogued, products } from '@yaks/print/products'
import { sparkGuide } from '@yaks/print/spark'
import type { Binding } from '@yaks/store'
import printbound from './vocab.json' with { type: 'json' }
import { memory } from './storefront_fixture.ts'
import { story } from './storybook.ts'
import { pricing } from './offer.ts'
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

let options = async (args: object) =>
  await call('tools/call', { name: 'print_options', arguments: args })

test('a customer’s AI reads the usual book of a kind, its price and what else it can be', async () => {
  let novel = (await options({ kind: 'novel', pages: 239 })).structuredContent
  ok(novel.format.startsWith('6×9 standard paperback'))
  equal(novel.pages, 240)
  ok(novel.extra < novel.price && novel.price >= pricing.paperback)
  let linen = novel.choices.binding.find((b: { value: string }) =>
    b.value == 'linen'
  )
  equal(catalogued(linen.product)?.binding, 'linen')
  ok(linen.price >= pricing.hardcover)
  ok(!novel.choices.binding.some((b: { value: string }) => b.value == 'saddle'))
  equal(
    (await options({ kind: 'picture' })).structuredContent.product,
    'hardcover',
  )
})

let door = (path: string, args: object) =>
  worker.fetch(
    new Request(`https://printbound.net/service/${path}`, {
      method: 'POST',
      body: JSON.stringify(args),
    }),
    env,
  )

test('a book the printer cannot print is refused in words that say why', async () => {
  let res = await door('print_options', { binding: 'saddle', pages: 60 })
  equal(res?.status, 400)
  ok((await res!.text()).includes('at most 48 pages'))
})

test('the guide plans a picture book in whatever full-color trim was chosen', async () => {
  let product = (await options({ kind: 'photo' })).structuredContent.product
  let { content } = await call('tools/call', {
    name,
    arguments: { product, pages: 40 },
  })
  ok(content[0].text.includes('an 11×8.5-inch landscape picture book'))
  let text = (await options({ kind: 'novel' })).structuredContent.product
  equal((await door(name, { product: text }))?.status, 400)
})
