import { equal, ok, test } from '@yaks/testing'
import { appServer, exchange } from '@yaks/platform/app-mcp'
import { commandReply, workerReply } from '@yaks/platform/app-command'
import { parseTools } from '@yaks/tools/declared'
import { guide, wrapPrompt, wrapSize } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import printbound from './vocab.json' with { type: 'json' }
import { story } from './storybook.ts'
import worker from './worker.ts'

let who = { person: crypto.randomUUID(), role: null, reads: false }
let unused = () => {
  throw new Error('Unexpected storage or file access')
}
let binding = { fetch: unused }
let env = { APP: binding, STORE: binding, FILES: binding }
let server = appServer({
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
            body: JSON.stringify(args),
          }),
          env,
        )
        if (!res?.ok) throw new Error('Guide unavailable')
        return workerReply(res, name, 'printbound')
      },
    }),
})
let call = async (method: string, params = {}) => {
  let response = await exchange(
    server,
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
  ok(content[0].text.includes(guide))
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
