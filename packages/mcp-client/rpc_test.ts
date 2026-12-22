import { equal, test } from '@yaks/testing'
import { destroys, outcome, request, rpcClient } from './rpc.ts'

let tool = (annotations = {}) => ({ name: 't', annotations })
let writes = tool({ destructiveHint: false })

test('a call is confirmed from what the tool declares and what it asks', () => {
  let asked = [
    [undefined, {}],
    [tool(), {}],
    [writes, { bundles: [{ entity: { eid: 'a' }, task: null }] }],
    [writes, { edits: [{ id: 'T-1', delete: true }] }],
    [writes, { q: 'T-1 !task' }],
    [writes, { forever: true }],
  ] as const
  equal(asked.map(([t, args]) => destroys(t, args)), asked.map(() => true))
  let not = [
    [tool({ readOnlyHint: true }), { q: '.task' }],
    [tool(), { op: 'read' }],
    [writes, { bundles: [{ doc: { title: 'Cake!' } }] }],
    [writes, { bundles: [{ task: null }], check: true }],
    [writes, { q: 'T-1 .doc.title=done' }],
  ] as const
  equal(not.map(([t, args]) => destroys(t, args)), not.map(() => false))
})

// A server in memory: initialize names the session, `tools/list` answers one
// tool a page.
let server = (status = 200) => {
  let seen: { method: string; session: string | null }[] = []
  let get = (_url: unknown, init?: RequestInit) => {
    let body = JSON.parse(String(init?.body))
    seen.push({
      method: body.method,
      session: new Headers(init?.headers).get('mcp-session-id'),
    })
    let result = body.method == 'tools/list'
      ? body.params?.cursor
        ? { tools: [{ name: 'b' }] }
        : { tools: [{ name: 'a' }], nextCursor: '1' }
      : {}
    return Promise.resolve(
      new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        status,
        headers: body.method == 'initialize' ? { 'mcp-session-id': 's' } : {},
      }),
    )
  }
  return { seen, fetch: get as typeof fetch }
}

test('a client initializes once, keeps the session and reads every page', async () => {
  let s = server()
  let client = rpcClient({ url: '/mcp', name: 'test', fetch: s.fetch })
  let { items } = await client.list<{ name: string }>('tools/list', 'tools')
  equal(items.map((t) => t.name), ['a', 'b'])
  equal(s.seen, [
    { method: 'initialize', session: null },
    { method: 'tools/list', session: 's' },
    { method: 'tools/list', session: 's' },
  ])
})

test('an ended session answers as signed out, for the request asked', async () => {
  let client = rpcClient({
    url: '/mcp',
    name: 'test',
    fetch: (() =>
      Promise.resolve(
        new Response('{"error":{}}', { status: 401 }),
      )) as typeof fetch,
  })
  let answer = await client.send('tools/call', { name: 'about' })
  equal([answer.request.method, outcome(answer).kind], [
    'tools/call',
    'signed-out',
  ])
})

test('a refusal and a failed tool are told apart', () => {
  let answer = (response: object) => ({
    request: request(1, 'tools/call'),
    status: 200,
    response,
    text: '',
  })
  equal(outcome(answer({ error: { code: -32602, message: 'no' } })), {
    kind: 'refused',
    code: -32602,
    message: 'no',
  })
  equal(outcome(answer({ result: { isError: true } })).kind, 'failed')
  equal(outcome(answer({ result: {} })).kind, 'ok')
})
