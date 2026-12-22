// `/repl`: the page where a signed-in person calls the MCP tools by hand, and
// the client it draws with, against the kernel's own `/mcp`.

import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { outcome, rpcClient } from '@yaks/mcp-client/rpc'
import { kernel } from './probe.ts'

let k = await kernel()
let { cookie, person } = await k.account()

let page = (headers: Record<string, string> = {}) =>
  k.at('yaks.app', '/repl', { headers, redirect: 'manual' })

test('a signed-out visitor is sent to sign in and back', async () => {
  let asked = await page()
  await asked.body?.cancel()
  assertEquals(asked.status, 303)
  assertEquals(asked.headers.get('location'), '/login?return=%2Frepl')
})

test('a signed-in person gets their page, which no other page may frame', async () => {
  let shown = await page({ cookie })
  let html = await shown.text()
  assertEquals(shown.status, 200)
  assertStringIncludes(html, `data-mcp-repl="${person}"`)
  assertStringIncludes(html, '_mcp-repl.js')
  assertStringIncludes(
    shown.headers.get('content-security-policy')!,
    "frame-ancestors 'none'",
  )
})

test("the page's client calls /mcp with the browser's cookie", async () => {
  let client = rpcClient({
    url: '/mcp',
    name: 'yaks.app/repl',
    fetch: ((path: string, init: RequestInit) =>
      k.at('yaks.app', path, {
        ...init,
        headers: {
          ...init.headers as Record<string, string>,
          cookie,
          origin: 'https://yaks.app',
        },
      })) as typeof fetch,
  })
  let { items } = await client.list<{ name: string }>('tools/list', 'tools')
  assert(items.some((t) => t.name == 'about'))
  let about = await client.send('tools/call', { name: 'about', arguments: {} })
  assertEquals(outcome(about).kind, 'ok')
})
