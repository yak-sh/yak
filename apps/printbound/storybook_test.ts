import { ok, test } from '@yaks/testing'
import { appServer, exchange } from '@yaks/platform/app-mcp'
import { commandReply, workerReply } from '@yaks/platform/app-command'
import { parseTools } from '@yaks/tools/declared'
import { guide } from '@yaks/print/illustration'
import printbound from './vocab.json' with { type: 'json' }
import { story } from './storybook.ts'
import worker from './worker.ts'

test('a customer can get the writing and illustration guide over MCP before creating a book', async () => {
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
  let { tools } = await call('tools/list')
  let name = 'storybook_guide'
  ok(
    tools.find((tool: { name: string }) => tool.name == name)?.annotations
      .readOnlyHint,
  )
  let { content } = await call('tools/call', { name, arguments: {} })
  ok(content[0].text.includes(story))
  ok(content[0].text.includes(guide))
})
