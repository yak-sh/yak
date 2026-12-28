/// <reference lib="deno.ns" />
// The HTTP door: one JSON-RPC request in, one reply out, the actor taken from
// the door and nowhere else, and every other shape of request refused in its
// own words.

import { line } from '@yaks/query'
import { clock, test, until } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, derivedEid, graph } from '@yaks/graph'
import { graphDoc } from '@yaks/graph/vocab'
import { served, subscriptions, Unauthorized } from '@yaks/api'
import { TEXT, UNDER } from '@yaks/api/address'
import { ram } from '@yaks/ram'
import { sessionDoc, sessionEid } from '@yaks/session'
import { authenticate as sessionAuth } from '@yaks/session/graph'
import { PATH as HOOK, routes as sessionRoutes } from '@yaks/session/routes'
import { kindsIndex, loadVocab } from '@yaks/vocab'
import { answerSchema, saying } from '@yaks/tools/schema'
import { toolCheck } from '@yaks/vocab/tools'
import { mcp } from './mount.ts'
import { routes } from './routes.ts'
import { comp, pinned, shop, shopGraph } from './testing.ts'

let MEMBER = derivedEid('fixture:m1')

let ada = { by: MEMBER }

let sessionVocab = loadVocab([...shop.docs, sessionDoc, {
  $defs: {
    created: {
      component: true,
      extends: true,
      type: 'object',
      properties: {
        via: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}])

let sessionGraph = () =>
  graph({ storage: ram(sessionVocab, { number: true }), vocab: sessionVocab })

let post = (body: unknown) =>
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify(body),
  })

let rpc = (method: string, params: Record<string, unknown> = {}) =>
  post({ jsonrpc: '2.0', id: 1, method, params })

let call = (name: string, args: Record<string, unknown> = {}) =>
  rpc('tools/call', { name, arguments: args })

// Requests refused before serving a tool share an empty host.
let emptyDoor = mcp({ graph: shopGraph() })

let noticeGraph = shopGraph()
let noticeError = new Error(
  'internal error; reference = t1kc49n7npnl3c5r795qrlvv',
)
let noticeReports: unknown[] = []
let noticeDoor = mcp({
  graph: noticeGraph,
  roster: () => Promise.reject(noticeError),
  report: (error) => void noticeReports.push(error),
})

test('a failed roster notice reports its cause and keeps the committed tool answer', async () => {
  let response = await noticeDoor(call('graph_apply', {
    bundles: [{ entity: { eid: 'notice-book' }, book: { price: 23 } }],
  }))
  let answer = await response.json()
  assertEquals((await noticeGraph.read('.book.price=23')).length, 1)
  assertEquals(answer.error, undefined)
  assertEquals(answer.result.isError, undefined)
  assertEquals(noticeReports, [noticeError])
})

test('the door answers the protocol, and signs what a tool writes', async () => {
  let graph = shopGraph()
  let door = mcp({ graph, authenticate: () => ada })

  let hello = await (await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))).json()
  assertEquals(hello.result.serverInfo.name, 'yaks')

  let listed = await (await door(rpc('tools/list'))).json()
  assert(listed.result.tools.length >= 4)

  let wrote = await door(call('graph_apply', {
    bundles: [{
      entity: { eid: 'b1' },
      book: { price: 12 },
      $actor: { by: 'villain' },
    }],
  }))
  assertEquals(wrote.status, 200)
  assertEquals(wrote.headers.get('content-type'), 'application/json')
  let said = await wrote.json()
  assertEquals(said.result.isError, undefined)

  let found: Bundle[] = await graph.read('.book.price=12&*')
  assertEquals(comp(found[0], 'created').by, MEMBER)
})

test('a request asking for text is answered drawn and told so, and any other as always', async () => {
  let door = mcp({
    graph: shopGraph(),
    text: (answer, tool) =>
      Promise.resolve(`${answer.length} ${tool.readOnly}`),
  })
  let asked = call('graph_query', { q: '.book' })
  asked.headers.set(TEXT, 'drawn')
  let drawn = await door(asked)
  assertEquals(drawn.headers.get(TEXT), 'drawn')
  assertEquals((await drawn.json()).result.content, [
    { type: 'text', text: '0 true' },
  ])
  let plain = await door(call('graph_query', { q: '.book' }))
  assertEquals(plain.headers.has(TEXT), false)
  assertEquals((await plain.json()).result.content, [
    { type: 'text', text: '[]' },
  ])
})

test('a slow tool answers with its committed outcome', async () => {
  let time = clock()
  let graph = shopGraph()
  let started = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  graph.use({
    name: 'shelf',
    tools: [{
      name: 'shelve',
      description: 'put a book on the shelf',
      run: async () => {
        started.resolve()
        await finish.promise
        return [{ entity: { eid: 'b1' }, book: { status: 'shelved' } }]
      },
    }],
  })
  let door = mcp({ graph, clock: time })
  let waiting = door(call('shelve'))
  await started.promise
  await time.advance(60_001)
  finish.resolve()
  let reply = await waiting
  assertEquals(reply.status, 200)
  let said = await reply.json()
  assertEquals(said.result.isError, undefined)
  assertEquals(comp((await graph.get(['b1']))[0], 'book').status, 'shelved')
})

// A host with a face gives it to `initialize`, whole: MCP's `Implementation`
// carries a title, a line and the square picture beside the name, so a client
// that reads `serverInfo` shows this server without anybody typing it into a
// form. What is not passed is not sent — an absent field says nothing, an
// empty one says nothing is its name.
test('the door hands over the face it was given', async () => {
  let face = {
    name: 'shop.test',
    title: 'The Shop',
    description: 'Books, and what they cost.',
    websiteUrl: 'https://shop.test',
    icons: [{
      src: 'https://shop.test/icon.svg',
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    }],
  }
  let door = mcp({ graph: shopGraph(), authenticate: () => ada, ...face })
  let hello = await (await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))).json()
  let info = hello.result.serverInfo
  for (let [key, want] of Object.entries(face)) {
    assertEquals(info[key], want, key)
  }

  let bare = mcp({ graph: shopGraph(), authenticate: () => ada })
  let plain = await (await bare(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))).json()
  assertEquals(plain.result.serverInfo.title, undefined)
  assertEquals(plain.result.serverInfo.icons, undefined)
})

test('a door that refuses to name a caller answers 401', async () => {
  let door = mcp({
    graph: shopGraph(),
    authenticate: () => {
      throw new Unauthorized('sign in first')
    },
  })
  let r = await door(rpc('tools/list'))
  assertEquals(r.status, 401)
  assertEquals((await r.json()).error, 'Unauthorized')
})

test("a failure before any tool runs is the host's to answer and report", async () => {
  let broke = new Error('the roster could not be read')
  let reported: unknown[] = []
  let door = served(
    mcp({ graph: shopGraph(), instructions: () => Promise.reject(broke) }),
    { report: (_, err) => reported.push(err) },
  )
  let r = await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))
  assertEquals(r.status, 500)
  assert(r.headers.get('x-request-id'))
  assertEquals(reported, [broke])
})

test('the door refuses what it does not serve', async () => {
  let door = emptyDoor
  assertEquals((await door(new Request('http://shop.test/mcp'))).status, 405)
  assertEquals(
    (await door(post([{ jsonrpc: '2.0', id: 1, method: 'ping' }]))).status,
    400,
  )
  assertEquals((await door(post('not a request'))).status, 400)
  let broken = new Request('http://shop.test/mcp', {
    method: 'POST',
    body: '{',
  })
  assertEquals((await door(broken)).status, 400)
})

test('the body limit holds in both protocol eras', async () => {
  let door = emptyDoor
  for (let modern of [false, true]) {
    let headers: Record<string, string> = {
      'content-type': 'application/json',
      'content-length': '4194305',
    }
    if (modern) headers['MCP-Protocol-Version'] = '2026-07-28'
    let huge = new Request('http://shop.test/mcp', {
      method: 'POST',
      headers,
      body: '{}',
    })
    assertEquals((await door(huge)).status, 413)
  }
})

// A body that is not JSON is refused in the door's words; one that cannot be
// read at all is a JSON-RPC parse error when the request claims the modern
// protocol.
test('the door refuses a body it cannot parse, and an unreadable modern one as a parse error', async () => {
  let door = emptyDoor
  let malformed = await door(
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers: { 'MCP-Protocol-Version': '2026-07-28' },
      body: '{',
    }),
  )
  assertEquals(malformed.status, 400)
  assertEquals((await malformed.json()).message, 'the body is not JSON')
  let broken = (headers: Record<string, string> = {}) =>
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers,
      body: new ReadableStream({
        start: (stream) => stream.error(new Error('body unavailable')),
      }),
    })
  let refused = await door(broken())
  assertEquals(refused.status, 400)
  assertEquals((await refused.json()).message, 'the body is not JSON')
  let unread = await door(broken({
    'content-type': 'application/json',
    'MCP-Protocol-Version': '2026-07-28',
  }))
  assertEquals(unread.status, 400)
  assertEquals((await unread.json()).error.code, -32700)
})

test('a notification is answered with nothing at all', async () => {
  let door = emptyDoor
  let r = await door(
    post({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  )
  assertEquals(r.status, 202)
})

test('a caller-owned MCP session does not write into the tool graph', async () => {
  let g = sessionGraph()
  let door = mcp({ graph: g })
  let listed = await door(rpc('tools/list'))
  assertEquals(listed.status, 200)
  assertEquals(listed.headers.get('mcp-session-id'), null)
  assertEquals(await g.read('.session'), [])
})

test('an MCP connection writes through its own graph session', async () => {
  let g = sessionGraph()
  let door = mcp({ graph: g, sessions: g })
  let first = await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))
  let id = first.headers.get('mcp-session-id')
  assert(id)
  let [session] = await g.read(line`.session.id=${id!}&*`)
  assertEquals(comp(session, 'session').id, id)
  assertEquals(comp(session, 'session').fallback, undefined)

  let apply = () =>
    call('graph_apply', {
      bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
    })
  let resumed = mcp({ graph: g, sessions: g })
  let wrote = await resumed(
    new Request(apply(), {
      headers: { 'mcp-session-id': id },
    }),
  )
  assertEquals(wrote.status, 200)
  assertEquals(wrote.headers.get('mcp-session-id'), id)
  let made = comp((await g.get(['b1']))[0], 'created')
  assertEquals(made.by, undefined)
  assertEquals(made.via, session.entity.eid)
  assertEquals(
    (await g.read('.session&*')).map((b) => b.entity.eid),
    [session.entity.eid],
  )
  let unknown = await door(
    new Request(apply(), {
      headers: { 'mcp-session-id': crypto.randomUUID() },
    }),
  )
  assertEquals(unknown.status, 404)
})

test('authentication keeps its actor while the MCP session names the run', async () => {
  let g = sessionGraph()
  await g.apply([{ entity: { eid: MEMBER }, doc: { title: 'A member' } }])
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: () => ({ by: MEMBER }),
  })
  let first = await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))
  let id = first.headers.get('mcp-session-id')
  assert(id)
  let [session] = await g.read(line`.session.id=${id!}&*`)
  assertEquals(comp(session, 'session').actor, MEMBER)
  await door(
    new Request(
      call('graph_apply', {
        bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
      }),
      { headers: { 'mcp-session-id': id } },
    ),
  )
  let made = comp((await g.get(['b1']))[0], 'created')
  assertEquals(made.by, MEMBER)
  assertEquals(made.via, session.entity.eid)
})

test('x-via keeps its session, and a one-shot CLI call gets one', async () => {
  let g = sessionGraph()
  await g.apply([
    { entity: { eid: MEMBER }, doc: { title: 'A member' } },
    { entity: { eid: 's1' }, session: { id: 'harness-run', actor: MEMBER } },
  ])
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: sessionAuth({ graph: g }),
  })
  let bundles = (eid: string) =>
    call('graph_apply', {
      bundles: [{ entity: { eid }, book: { price: 12 } }],
    })

  let harness = await door(
    new Request(bundles('b1'), {
      headers: { 'x-via': 'harness-run' },
    }),
  )
  assertEquals(harness.headers.get('mcp-session-id'), null)
  assertEquals(comp((await g.get(['b1']))[0], 'created').by, MEMBER)
  assertEquals(comp((await g.get(['b1']))[0], 'created').via, 's1')
  assertEquals((await g.read('.session')).length, 1)

  // A connection working for nobody is the instrument, never the actor.
  let cli = await door(bundles('b2'))
  let id = cli.headers.get('mcp-session-id')
  assert(id)
  let [session] = await g.read(line`.session.id=${id!}&*`)
  let made = comp((await g.get(['b2']))[0], 'created')
  assertEquals(made.by, undefined)
  assertEquals(made.via, session.entity.eid)
  assertEquals(comp(session, 'session').fallback, undefined)

  // The next one-shot call speaks through the same one.
  await door(bundles('b3'))
  assertEquals(
    comp((await g.get(['b3']))[0], 'created').via,
    session.entity.eid,
  )
  assertEquals((await g.read('.session')).length, 2)
})

test('a recorded call names the call it ran under, where its own session made that one', async () => {
  let g = sessionGraph()
  await g.apply([
    { entity: { eid: 's1' }, session: { id: 'mine' } },
    { entity: { eid: 's2' }, session: { id: 'theirs' } },
  ])
  await g.apply([{ entity: { eid: 'c1' }, call: {}, $actor: { via: 's1' } }])
  await g.apply([{ entity: { eid: 'c2' }, call: {}, $actor: { via: 's2' } }])
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: sessionAuth({ graph: g }),
  })
  let sources: unknown[] = []
  for (let [i, under] of ['c1', 'c2', 'gone'].entries()) {
    let eid = `u${i}`
    let request = call('graph_apply', {
      bundles: [{ entity: { eid }, book: { price: 12 } }],
    })
    request.headers.set('x-via', 'mine')
    request.headers.set(UNDER, under)
    await (await door(request)).text()
    assert((await g.get([eid]))[0]?.book, under)
    let made = (await g.read('.call&*')).filter((b) =>
      JSON.stringify(comp(b, 'call').args ?? '').includes(eid)
    )
    sources.push(...made.map((b) => comp(b, 'call').source))
  }
  assertEquals(sources, ['c1', undefined, undefined])
})

let unknownVia = await (async () => {
  let g = sessionGraph()
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: () => ({ via: 'process' }),
    me: 'process',
  })
  let request = call('graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
  })
  request.headers.set('x-via', 'missing-session')
  let response = await door(request)
  await response.text()
  let id = response.headers.get('mcp-session-id')
  let made = comp((await g.get(['b1']))[0], 'created')
  let [opened] = await g.read(line`.session.id=${id!}&*`)
  let again = await door(rpc('tools/list'))
  await again.text()
  return {
    id,
    made,
    opened: comp(opened, 'session'),
    again: again.headers.get('mcp-session-id'),
    sessions: (await g.read('.session')).length,
  }
})()
test('an unknown x-via still gets a connection instead of the serving process', () => {
  assert(unknownVia.id)
  assertEquals(unknownVia.made.by, undefined)
  assert(unknownVia.made.via != 'process')
})
test('a connection the host fallback opened says so, and speaks for nobody', () => {
  assertEquals(unknownVia.opened.fallback, true)
  assertEquals(unknownVia.opened.actor, undefined)
})
test('every request the host fallback makes without a connection shares one', () => {
  assertEquals(unknownVia.again, unknownVia.id)
  assertEquals(unknownVia.sessions, 1)
})

// A modern-era call naming no caller, on the host's process fallback.
let unnamedModern = await (async () => {
  let g = sessionGraph()
  let process = derivedEid('fixture:process')
  await g.apply([{ entity: { eid: process }, doc: { title: 'a process' } }])
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: () => ({ via: process }),
    me: process,
  })
  let request = rpc('tools/call', {
    name: 'graph_apply',
    arguments: { bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }] },
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': { name: 'claude', version: '1' },
    },
  })
  request.headers.set('content-type', 'application/json')
  request.headers.set('accept', 'application/json, text/event-stream')
  let response = await door(request)
  let status = response.status
  await response.text()
  let made = comp((await g.get(['b1']))[0], 'created')
  return { status, made, process }
})()
test('a modern call naming no caller comes through the process, not as it', () => {
  assertEquals(unnamedModern.status, 200)
  assertEquals([unnamedModern.made.by, unnamedModern.made.via], [
    undefined,
    unnamedModern.process,
  ])
})

// Calls a harness's hook announced to the hook door before making them: one
// by the session itself, one by a subagent the graph had not met.
let announced = sessionGraph()
await announced.apply([
  { entity: { eid: MEMBER }, doc: { title: 'A member' } },
  { entity: { eid: 'parent' }, session: { id: 'harness-run', actor: MEMBER } },
])
let made = async (
  eid: string,
  hook: Record<string, unknown>,
  headers: Record<string, string> = {},
) => {
  let toolu = `toolu_${eid}`
  let hooks = sessionRoutes({ graph: announced })
    .find((r) => r.path == HOOK)!.handle
  await hooks(post({
    hook_event_name: 'PreToolUse',
    tool_use_id: toolu,
    session_id: 'harness-run',
    ...hook,
  }))
  await mcp({
    graph: announced,
    authenticate: sessionAuth({ graph: announced }),
  })(
    new Request(
      rpc('tools/call', {
        name: 'graph_apply',
        arguments: { bundles: [{ entity: { eid }, book: { price: 12 } }] },
        _meta: { 'claudecode/toolUseId': toolu },
      }),
      { headers },
    ),
  )
  let { by, via } = comp((await announced.get([eid]))[0], 'created')
  return [by, via]
}
let own = await made('b1', {})
let viaParent = await made('b3', { agent_id: 'a3' }, {
  'x-via': 'harness-run',
})
let child = sessionEid('a1', 'harness-run')
let childs = await made('b2', { agent_id: 'a1' })

test("a harness call the hook door announced writes as that call's run", () => {
  assertEquals(own, [MEMBER, 'parent'])
})

// One connection carries a session and its subagents, so its `x-via` names
// the session; the hook says which of them made the call.
test("a subagent's announced call writes as the subagent, not its connection's session", () => {
  assertEquals(viaParent, [MEMBER, sessionEid('a3', 'harness-run')])
})

test("a subagent's announced call writes via its own session, its parent's spawn", async () => {
  assertEquals(childs, [MEMBER, child])
  assertEquals((await announced.get([child]))[0].spawned, { parent: 'parent' })
})

// Two harnesses' calls interleaved, one whose hook is still being heard when
// its call reaches the door: a harness stops waiting on a slow hook and makes
// the call anyway. Each call writes as its own run, never the process's.
let racing = sessionGraph()
let OTHER = derivedEid('fixture:m2')
await racing.apply([
  { entity: { eid: MEMBER }, doc: { title: 'A member' } },
  { entity: { eid: OTHER }, doc: { title: 'Another member' } },
  { entity: { eid: 'process' }, doc: { title: 'The serving process' } },
  { entity: { eid: 'run-a' }, session: { id: 'harness-a', actor: MEMBER } },
  { entity: { eid: 'run-b' }, session: { id: 'harness-b', actor: OTHER } },
])
let entered = Promise.withResolvers<void>()
let release = Promise.withResolvers<void>()
let slow = new Proxy(racing, {
  get: (g, key) =>
    key == 'apply'
      ? async (...args: Parameters<typeof racing.apply>) => {
        entered.resolve()
        await release.promise
        return await g.apply(...args)
      }
      : Reflect.get(g, key),
})
let hookOf = (g: typeof racing) =>
  sessionRoutes({ graph: g }).find((r) => r.path == HOOK)!.handle
let raceDoor = mcp({
  graph: racing,
  authenticate: async (request, message) =>
    (await sessionAuth({ graph: racing })(request, message)) ??
      { by: 'process', via: 'process' },
})
let pre = (call: string, session: string) =>
  post({
    hook_event_name: 'PreToolUse',
    tool_use_id: call,
    session_id: session,
  })
let apply = async (eid: string, call: string) =>
  await (await raceDoor(rpc('tools/call', {
    name: 'graph_apply',
    arguments: { bundles: [{ entity: { eid }, book: { price: 12 } }] },
    _meta: { 'claudecode/toolUseId': call },
  }))).text()
let heardA = hookOf(slow)(pre('toolu_a', 'harness-a'))
await entered.promise
await hookOf(racing)(pre('toolu_b', 'harness-b'))
let calledA = apply('ra', 'toolu_a')
await apply('rb', 'toolu_b')
release.resolve()
await Promise.all([heardA, calledA])
let stamp = async (eid: string) => {
  let { by, via } = comp((await racing.get([eid]))[0], 'created')
  return [by, via]
}
let raced = { a: await stamp('ra'), b: await stamp('rb') }

test('interleaved calls each write as their own run, one whose hook is still being heard too', () => {
  assertEquals(raced, { a: [MEMBER, 'run-a'], b: [OTHER, 'run-b'] })
})

for (let modern of [false, true]) {
  let storage = ram(sessionVocab)
  let opened = () => graph({ storage, vocab: sessionVocab })
  let hooks = opened()
  await hooks.apply([
    { entity: { eid: MEMBER }, doc: { title: 'A member' } },
    {
      entity: { eid: 'parent' },
      session: { id: 'harness-run', actor: MEMBER },
    },
  ])
  let hooked = sessionRoutes({ graph: hooks }).find((r) =>
    r.path == HOOK
  )!.handle
  let event = {
    tool_use_id: 'toolu_shared',
    session_id: 'harness-run',
    agent_id: 'child',
  }
  await hooked(post({ ...event, hook_event_name: 'PreToolUse' }))
  let g = opened()
  let door = mcp({
    graph: g,
    sessions: g,
    authenticate: sessionAuth({ graph: g }),
  })
  let request = rpc('tools/call', {
    name: 'graph_apply',
    arguments: { bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }] },
    _meta: {
      'claudecode/toolUseId': event.tool_use_id,
      ...modern
        ? {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/clientInfo': {
            name: 'claude',
            version: '1',
          },
        }
        : {},
    },
  })
  if (modern) {
    request.headers.set('content-type', 'application/json')
    request.headers.set('accept', 'application/json, text/event-stream')
  }
  let response = await door(request)
  let status = response.status
  await response.text()
  let run = sessionEid('child', 'harness-run')
  let made = comp((await g.get(['b1']))[0], 'created')
  let pairing = comp((await g.read('.announced ?created'))[0], 'created')
  test(`an announced ${modern ? 'modern' : 'legacy'} call keeps its writer across serving graphs`, () => {
    assertEquals(status, 200)
    assertEquals([made.by, made.via], [MEMBER, run])
    assertEquals(pairing.by, MEMBER)
  })
  test(`a result hook forgets the ${modern ? 'modern' : 'legacy'} call across serving graphs`, async () => {
    await sessionRoutes({ graph: opened() }).find((r) => r.path == HOOK)!
      .handle(
        post({ ...event, hook_event_name: 'PostToolUse' }),
      )
    assertEquals(await g.read('.announced'), [])
  })
}

test('what the host owes a direct call rides after the answer, which is unchanged', async () => {
  let door = routes({
    config: {},
    graph: shopGraph(),
    who: () => ada,
    tools: [],
    reply: (_call, _answer, wrote) =>
      Promise.resolve(wrote.map((b) => ({
        entity: { eid: 'b0' },
        hit: { kind: 'book', snippet: '', source: 'text', near: b.entity.eid },
      }))),
  })[0].handle
  let said = await (await door(call('graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
  }))).json()
  let [made, near] = said.result.structuredContent.result as Bundle[]
  assertEquals([made.entity.eid, made.book], ['b1', { price: 12 }])
  assertEquals(near.entity.eid, 'b0')
  // The data is the first block, whole JSON; the words owed ride after it.
  let [data, words] = said.result.content.map((c: { text: string }) => c.text)
  assertEquals(JSON.parse(data).map((b: Bundle) => b.entity.eid), ['b1'])
  assert(words.includes('near b1: b0 · book'))
})

// The same read, asked by clients that say who they are.
let askedBy = await (async () => {
  let g = shopGraph()
  await g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let door = routes({ config: {}, graph: g, who: () => ada, tools: [] })[0]
    .handle
  return async (agent: string, name = 'graph_query', args: object = {
    q: '.book',
  }) => {
    let request = call(name, args as Record<string, unknown>)
    request.headers.set('user-agent', agent)
    return (await (await door(request)).json()).result
  }
})()

for (
  let agent of ['claude-code/2.1.357 (sdk-cli)', 'codex-mcp-client/0.177.1']
) {
  test(`${agent} is sent rows as the text its model reads`, async () => {
    let { structuredContent: data, content } = await askedBy(agent)
    assert(data.said.startsWith('---\nid: B-1\n'), data.said)
    assert(data.said.includes('book: {price: 12}'), data.said)
    assertEquals(content[0].text, data.said)
    assertEquals(toolCheck(saying(answerSchema))(data), [])
  })
}

test('a write whose text cannot be drawn is answered with its rows, and reported', async () => {
  let reports: unknown[] = []
  let broken = new Error('cannot draw')
  let g = shopGraph()
  let request = call('graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
  })
  request.headers.set('user-agent', 'claude-code/2.1.357')
  let door = mcp({
    graph: g,
    legible: () => Promise.reject(broken),
    report: (error) => void reports.push(error),
  })
  let { result } = await (await door(request)).json()
  assertEquals(result.isError, undefined)
  assertEquals(result.structuredContent.result[0].book, { price: 12 })
  assertEquals(reports, [broken])
})

test('any other client is sent the rows as data', async () => {
  let { structuredContent: data } = await askedBy('yak')
  assertEquals(data.result[0].book, { price: 12 })
  assertEquals(data.said, undefined)
})

test('a refusal reads the same to every client', async () => {
  let refused = (agent: string) => askedBy(agent, 'graph_show', { id: 'gone' })
  let [one, other] = [
    await refused('claude-code/2.1.357'),
    await refused('yak'),
  ]
  assertEquals([one.isError, one.content], [true, other.content])
})

test('a call is answered while a subscriber is still reading what it wrote', async () => {
  let g = shopGraph()
  // A host's subscribers read through its read thread (@yaks/api `handler`);
  // this one is held there, the way a busy thread holds it.
  let gate: Promise<void> | undefined
  let held = <T>(v: T | Promise<T>) => gate ? gate.then(() => v) : v
  let subs = subscriptions({
    ...g,
    read: (q, o) => held(g.read(q, o)),
    get: (eids, comps) => held(g.get(eids, comps)),
  })
  let heard: string[] = []
  await subs.open(
    (f) => heard.push(...(f.bundles ?? []).map((b) => b.entity.eid)),
    'books',
    '.book',
  )
  let hold = Promise.withResolvers<void>()
  gate = hold.promise
  let door = routes({ config: {}, graph: g, who: () => ada, tools: [] })[0]
    .handle
  let said: { result: { structuredContent: { result: Bundle[] } } } | undefined
  let asked = door(call('graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, book: { price: 12 } }],
  }))
  Promise.resolve(asked).then(async (r) => said = await r.json())
  try {
    await until(() => said, { label: 'the answer' })
    assertEquals(said!.result.structuredContent.result[0].entity.eid, 'b1')
    assertEquals(heard, [])
  } finally {
    hold.resolve()
  }
  await subs.snapshot('.book')
  assertEquals(heard, ['b1'])
})

test('initialize carries instructions from the loaded vocabularies, then their kinds', async () => {
  let vocab = loadVocab([
    {
      ...shop.docs[0],
      instructions: 'Read the shelf.',
      kinds: {
        signed: {
          is: ['book', 'review'],
          examples: [{ book: { price: 30 }, review: { stars: 5 } }],
        },
      },
    },
    { ...shop.docs[1], instructions: 'Keep each sale.' },
  ])
  let g = graph({ storage: ram(vocab), vocab })
  let door = routes({ config: {}, graph: g, who: () => null, tools: [] })[0]
    .handle
  let hello = await (await door(rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))).json()
  assertEquals(
    hello.result.instructions,
    `${graphDoc.instructions}\n\nRead the shelf.\n\nKeep each sale.\n\n` +
      kindsIndex(vocab),
  )
})

test('a pinned modern HTTP client discovers awaited facets and records malformed calls through the runner', async () => {
  let { Client, StreamableHTTPClientTransport } = await import(
    '@modelcontextprotocol/client'
  )
  let g = shopGraph()
  let sessions = sessionGraph()
  let authenticated = 0
  let extensions = 0
  let skills = 0
  let bodies: unknown[] = []
  let door = mcp({
    graph: g,
    sessions,
    authenticate: () => {
      authenticated++
      return ada
    },
    roster: () => ({ line: 'Current tool roster' }),
    extend: async (built) => {
      await Promise.resolve()
      extensions++
      built.resource('shelf', 'shop://shelf', {}, () => ({
        contents: [{ uri: 'shop://shelf', text: 'A shelf' }],
      }))
    },
    skills: async (built) => {
      await Promise.resolve()
      skills++
      built.prompt(
        'review',
        { description: 'Review this shelf' },
        () => ({
          messages: [{
            role: 'user',
            content: { type: 'text', text: 'Review' },
          }],
        }),
      )
    },
  })
  let client = new Client({ name: 'untrusted-client', version: '0' }, pinned)
  let transport = new StreamableHTTPClientTransport(
    new URL('http://shop.test/mcp'),
    {
      fetch: async (input, init) => {
        let request = input instanceof Request
          ? input
          : new Request(input, init)
        let response = await door(request)
        if (
          response.headers.get('content-type')?.includes('application/json')
        ) {
          bodies.push(await response.clone().json())
        }
        assertEquals(response.headers.get('Mcp-Session-Id'), null)
        return response
      },
    },
  )
  try {
    await client.connect(transport)
    assertEquals(client.getProtocolEra(), 'modern')
    assertEquals(client.getNegotiatedProtocolVersion(), '2026-07-28')
    assert(client.getServerCapabilities()?.resources)
    assert(client.getServerCapabilities()?.prompts)
    let tools = await client.listTools()
    assert(tools.tools.some((t) => t.name == 'graph_apply'))
    let bad = await client.callTool({
      name: 'graph_apply',
      arguments: { bundles: 'malformed' },
    })
    assertEquals(bad.isError, true)
    assert(
      (bad.content as { text: string }[]).some((b) =>
        b.text == 'Current tool roster'
      ),
    )
    let calls = await g.read('.call&?created')
    assertEquals(calls.length, 1)
    assertEquals(comp(calls[0], 'created').by, MEMBER)
    assertEquals(comp(calls[0], 'call').args, { bundles: 'malformed' })
    let wrote = await client.callTool({
      name: 'graph_apply',
      arguments: {
        bundles: [{
          entity: { eid: 'modern-book' },
          book: { price: 19 },
          $actor: { by: 'villain' },
        }],
      },
    })
    assertEquals(wrote.isError, undefined)
    assertEquals(comp((await g.get(['modern-book']))[0], 'created').by, MEMBER)
    assertEquals(
      (await client.listResources()).resources[0].uri,
      'shop://shelf',
    )
    assertEquals((await client.listPrompts()).prompts[0].name, 'review')
    assertEquals(await sessions.read('.session'), [])
    assert(
      authenticated >= 6 && extensions == authenticated &&
        skills == authenticated,
    )
    assert(
      bodies.some((b) => JSON.stringify(b).includes('"resultType":"complete"')),
    )
  } finally {
    await client.close()
  }
})

test('a modern header without its envelope is refused after authentication', async () => {
  let authenticated = 0
  let door = mcp({
    graph: shopGraph(),
    authenticate: () => {
      authenticated++
      return ada
    },
  })
  let request = rpc('tools/list')
  request.headers.set('MCP-Protocol-Version', '2026-07-28')
  request.headers.set('Content-Type', 'application/json')
  request.headers.set('Accept', 'application/json, text/event-stream')
  let response = await door(request)
  assertEquals(authenticated, 1)
  let body = await response.json()
  assertEquals(body.error.code, -32602)
})

// ChatGPT names the protocol in the body's envelope and sends none of the
// standard headers that mirror it. Invalid input is refused without a defect.
test('a modern request without its standard headers is answered from its body', async () => {
  let reported: unknown[] = []
  let door = mcp({
    graph: shopGraph(),
    authenticate: () => ada,
    report: (err) => reported.push(err),
  })
  let modern = (method: string, params: Record<string, unknown> = {}) =>
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'gpt', version: '1' },
          },
        },
      }),
    })
  let answer = async (r: Request) => {
    let text = await (await door(r)).text()
    let data = text.split('\n').find((l) => l.startsWith('data:'))
    return JSON.parse(data ? data.slice(5) : text)
  }
  let listed = await answer(modern('tools/list'))
  assert(listed.result.tools.length >= 4, JSON.stringify(listed))
  let read = await answer(modern('tools/call', {
    name: 'graph_query',
    arguments: { q: '.book' },
  }))
  assertEquals(read.result.isError, undefined, JSON.stringify(read))
  assertEquals(reported, [])
  let lying = modern('tools/list')
  lying.headers.set('mcp-method', 'tools/call')
  assertEquals((await answer(lying)).error.code, -32020)
  assertEquals(reported, [])
  let broke = new Error(
    'Rejected inbound request (method-header-mismatch): a server failure',
  )
  let broken = mcp({
    graph: shopGraph(),
    skills: () => {
      throw broke
    },
    report: (err) => reported.push(err),
  })
  assertEquals((await broken(modern('tools/list'))).status, 500)
  assertEquals(reported, [broke])
})

test('a listen stream publishes the host’s news the client asked for, until it hangs up', async () => {
  let publish: (method: string) => void = () => {}
  let stopped = 0
  let door = mcp({
    graph: shopGraph(),
    authenticate: () => ada,
    news: (to) => {
      publish = to
      return () => stopped++
    },
  })
  let response = await door(
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'subscriptions/listen',
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
  )
  let reader = response.body!.getReader()
  let read = async () => {
    let text = new TextDecoder().decode((await reader.read()).value)
    return JSON.parse(text.split('data: ')[1])
  }
  assertEquals(
    (await read()).method,
    'notifications/subscriptions/acknowledged',
  )
  publish('notifications/resources/list_changed')
  publish('notifications/tools/list_changed')
  assertEquals(await read(), {
    jsonrpc: '2.0',
    method: 'notifications/tools/list_changed',
    params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 7 } },
  })
  await reader.cancel()
  assertEquals(stopped, 1)
  publish('notifications/tools/list_changed')
})

test('a modern resource read is answered in JSON, refused in its own words, and ends when the client cancels', async () => {
  let { Client, StreamableHTTPClientTransport } = await import(
    '@modelcontextprotocol/client'
  )
  let { ProtocolError } = await import('./protocol.ts')
  let entered: () => void = () => {}
  let started = new Promise<void>((resolve) => entered = resolve)
  let aborted: () => void = () => {}
  let cancelled = new Promise<void>((resolve) => aborted = resolve)
  let door = mcp({
    graph: shopGraph(),
    extend: (built) => {
      built.resource('slow', 'shop://slow', {}, async (_uri, ctx) => {
        entered()
        await new Promise<void>((resolve) => {
          if (ctx.signal.aborted) resolve()
          else {ctx.signal.addEventListener('abort', () => resolve(), {
              once: true,
            })}
        })
        aborted()
        return { contents: [{ uri: 'shop://slow', text: 'Cancelled' }] }
      })
      built.resource('error', 'shop://error', {}, () => {
        throw new ProtocolError(-32602, 'Unknown shelf')
      })
    },
  })
  let client = new Client({ name: 'stream-test', version: '0' }, pinned)
  let types: string[] = []
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://shop.test/mcp'), {
        fetch: async (input, init) => {
          let response = await door(
            input instanceof Request ? input : new Request(input, init),
          )
          types.push(response.headers.get('content-type') ?? '')
          return response
        },
      }),
    )
    await assertRejects(
      () => client.readResource({ uri: 'shop://error' }),
      Error,
      'Unknown shelf',
    )
    let controller = new AbortController()
    let pending = client.readResource({ uri: 'shop://slow' }, {
      signal: controller.signal,
    })
    // Attach rejection before cancellation: no detached rejected request.
    let refused = assertRejects(() => pending)
    await started
    controller.abort()
    await refused
    await cancelled
    // Cancellation leaves the mounted handler usable for another exchange.
    assert((await client.listTools()).tools.length >= 4)
    assert(types.every((t) => t.includes('application/json')), String(types))
  } finally {
    await client.close()
  }
})

test('a call already parsed by its outer door does not read the body again', async () => {
  let message = { jsonrpc: '2.0', id: 13, method: 'ping' }
  let request = post(message)
  assertEquals(await request.json(), message)
  assertEquals(await (await emptyDoor.parsed(request, message)).json(), {
    jsonrpc: '2.0',
    id: 13,
    result: {},
  })
})

test('a header naming the tool a call was sent under agrees with it, and no other does', async () => {
  let status = async (asked?: string) => {
    let r = post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'graph_query',
        arguments: { q: '.book' },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/clientInfo': { name: 'gpt', version: '1' },
        },
      },
    })
    for (
      let [name, value] of [
        ['content-type', 'application/json'],
        ['accept', 'application/json, text/event-stream'],
        ['MCP-Protocol-Version', '2026-07-28'],
        ['Mcp-Method', 'tools/call'],
        ['Mcp-Name', 'command'],
      ]
    ) r.headers.set(name, value)
    return (await mcp({ graph: shopGraph(), asked })(r)).status
  }
  assertEquals([await status('command'), await status()], [200, 400])
})

test('initialize speaks the older version a client asks for', async () => {
  let door = mcp({ graph: shopGraph(), authenticate: () => ada })
  let hello = await (await door(rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'shop', version: '0' },
  }))).json()
  assertEquals(hello.result.protocolVersion, '2025-03-26')
})
