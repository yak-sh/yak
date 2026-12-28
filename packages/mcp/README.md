# @yaks/mcp

Expose a [@yaks/graph](../graph/README.md) graph as a Model Context Protocol
(MCP) server. Agents can query and change graph data through generic tools and
tools provided by graph plugins. Use `mcp()` for an HTTP request handler. The
protocol is implemented here (`protocol()`), with no MCP SDK and no validation
library beyond the JSON Schema checks @yaks/vocab already makes.

Graph data and tool results are [bundles](../graph/README.md#data-model), and a
[tool](../graph/README.md#tools) is the graph's. A **handler** answers one HTTP
request (`Handler`), and the **roster** is the list of tool names a server
lists. MCP arguments are JSON objects. The HTTP server never expands `@path`
arguments or reads a caller-named file. Local file input belongs to the client:
the `yak` CLI reads `@path` before sending a call, and `yak mcp --host <host>`
supplies the same local file support to stdio MCP clients.

## Install

```sh
deno add jsr:@yaks/mcp
# or: npx jsr add @yaks/mcp
```

## Use

The application supplies an initialized graph and, optionally, authentication.

It opens a network port and imports an application module, so it does not run
here:

```ts ignore
import { mcp } from '@yaks/mcp'
import { authenticate, graph } from './shop.ts'

let handler = mcp({ graph, authenticate })
Deno.serve(handler)
```

The graph used to record calls must declare the components in `toolsDoc` from
`@yaks/tools`. For example, this complete in-memory setup serves a graph with
one application component:

```ts
import { graph } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
        price: { type: 'number' },
        status: { type: 'string', enum: ['shelved', 'sold'] },
      },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let handler = mcp({ graph: shop })
// `Deno.serve(handler)` serves it; a request can also be handed to it directly.
let call = async (name: string, args: unknown) => {
  let params = { name, arguments: args }
  let body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params }
  let response = await handler(
    new Request('http://shop.test/mcp', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
  return (await response.json()).result
}
await call('graph_apply', {
  bundles: [{ entity: { eid: 'b1' }, book: { title: 'Dune', price: 12 } }],
})
let found = await call('graph_query', { q: '.book.price<20' })
equal(found.structuredContent.result[0].book, { title: 'Dune', price: 12 })

// A refusal is a tool result with `isError`.
let refused = await call('graph_apply', {
  bundles: [{ entity: { eid: 'b2' }, film: {} }],
})
equal(refused.isError, true)
equal((await handler(new Request('http://shop.test/mcp'))).status, 405)
```

This example permits unauthenticated access and loses its data when the process
exits. Choose a persistent storage adapter and an authentication policy for an
application that needs them.

The HTTP handler answers every request passed to it; it does not select a path.
To mount it beside the graph's HTTP API, choose the handler by path:

```ts
import { api } from '@yaks/api'
import { mcp } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let authenticate = () => ({ by: 'ada' })
let http = api({ graph: shop, authenticate })
let agents = mcp({ graph: shop, authenticate })
// `Deno.serve(serve)` serves both.
let serve = (request: Request) =>
  new URL(request.url).pathname == '/mcp' ? agents(request) : http(request)

await shop.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])
let rows = await serve(new Request('http://shop.test/query?q=.book'))
equal((await rows.json())[0].book.title, 'Dune')
equal((await serve(new Request('http://shop.test/mcp'))).status, 405)
```

## The `/mcp` route

`@yaks/mcp/routes` is the same handler as one `Route` at `/mcp`, so a host
composed from a config gets it by listing this package
([@yaks/cli](../cli/README.md)). Whatever serves that host's routes serves this
one — [@yaks/api](../api/README.md) does — and a config listing neither runs the
same tools in its own process with nothing listening.

The generic tier is restated for this transport (`core: true`), which adds what
only a server knows: the search it ranks with. The host's copies of that tier
(@yaks/graph `tier`, the form a command line reads) are dropped from the list
the route is handed, so each generic tool is listed once.

```ts
import { PATH, routes } from '@yaks/mcp/routes'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let [route] = routes({
  graph: shop,
  config: { name: 'shop' },
  tools: [],
  who: () => null,
})
equal([route.method, route.path], ['*', PATH])

let post = (method: string, params?: unknown, headers = {}) =>
  new Request('http://shop.test/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
let hello = await route.handle(
  post('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'agent', version: '1' },
  }),
)
equal((await hello.json()).result.serverInfo.name, 'shop')
```

## File arguments

List `@yaks/blob` beside `@yaks/api` and `@yaks/mcp` to accept uploads. Declare
a tool input as `{ type: 'string', file: true }` or mark an array of strings
with `file: true`. Each value the tool receives and the call records is a
SHA-256 address in the host's [blob store](../blob/README.md).

A client can stream bytes to `POST /blob` and send the returned `url` as the
argument. The server checks read access to that representation as the caller.
ChatGPT can send a file as `{ download_url }` using the listed
`openai/fileParams` fields. The server transfers that attachment through the
same upload route before recording the call. The blob route sets the file size
limit. The MCP JSON request still has a 4 MiB limit.

To support a legacy inline field, declare it as an optional string and give the
file input its name with `base64: 'old_field'`. The server uploads those bytes
and replaces the old field with the file argument.

For an HTTP handler built with `mcp()`, pass the authenticated blob request
handler as `blobs`. An in-process `server()` can supply its own `file` resolver.

The blob routes take an upload, and the tool is passed its address:

```ts
import { routed } from '@yaks/api'
import { routes } from '@yaks/blob/routes'
import { memoryBlobs } from '@yaks/blob/store'
import { artifactDoc } from '@yaks/blob/vocab'
import { mcp } from '@yaks/mcp'
import { argsOf, graph, type NamedTool } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let attach: NamedTool = {
  name: 'attach',
  description: 'Attach a photo.',
  readOnly: true,
  inputSchema: {
    type: 'object',
    required: ['photo'],
    properties: { photo: { type: 'string', file: true } },
  },
  run: (call) => [{
    entity: { eid: '$out' },
    content: { body: String(argsOf(call).photo) },
    output: { source: call.entity.eid },
  }],
}
let vocab = loadVocab([toolsDoc, artifactDoc])
let shop = graph({ vocab, storage: ram(vocab) })
let doors = routes({ graph: shop, blobs: memoryBlobs() })
let blobs = (request: Request) =>
  doors.find((r) => routed(r, request.method, new URL(request.url).pathname))!
    .handle(request)
let handler = mcp({ graph: shop, tools: [attach], blobs })

let uploaded = await blobs(
  new Request('http://shop.test/blob', {
    method: 'POST',
    body: 'a photo',
    headers: { 'content-type': 'text/plain' },
  }),
)
let { url, eid } = await uploaded.json()
let called = await handler(
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'attach', arguments: { photo: url } },
    }),
  }),
)
equal((await called.json()).result.content[0].text, eid)
```

## Storage

This package does not create its own database. `tools/call` runs each tool with
the [@yaks/tools](../tools/README.md) runner. For a tool that writes, the runner
records a `call` entity before execution and a `result` entity afterwards, and
registers the tool's own entity. A call of a read-only tool stores none of
these. The records use `graph` by default. Pass `calls: anotherGraph` to keep
them in a separate graph; tools still read `graph`. The bundles a tool returns
for the runner to write are applied to the `calls` graph beside the records, so
pass a `calls` graph that routes those writes on to `graph`, or use one only
where the tools read or answer in words. The calls graph needs the `toolsDoc`
vocabulary and writable storage.

Pass `reply` (@yaks/tools `Reply`) for what a direct call is owed beside its
answer; the `@yaks/mcp/routes` host route passes its host's, so a caller over
MCP reads what one at the command line reads.

The HTTP handler shares one runner across requests and constructs an MCP server
with the authenticated actor for each request. Pass `sessions: graph` when that
graph owns connection transcripts and declares the session vocabulary. A legacy
request that names no session the graph knows, in `x-via` or by an announced
harness call, then gets an `Mcp-Session-Id` response header; the caller sends it
on later requests, and the graph preserves attribution across restarts. A caller
naming a known session continues to speak for it. A caller that speaks for
nobody gets no connection of its own: every such request that names none speaks
through the graph's one connection for nobody, so a client that never sends the
header back leaves no session per request. The host's own process fallback has
its own such connection; no write through it carries the process in `by`, and it
records `session{fallback}` instead, for a door that trusts the host's perimeter
(@yaks/session/conversations). The `@yaks/mcp/routes` host route supplies its
graph when that host loaded the session vocabulary.

Records kept in a graph of their own, and a session minted for a caller that
names none:

```ts
import { graph, type NamedTool } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { sessionDoc } from '@yaks/session/vocab'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let ring: NamedTool = {
  name: 'ring',
  description: 'Ring the shop bell.',
  run: (call) => [{
    entity: { eid: '$said' },
    content: { body: 'Rung.' },
    output: { source: call.entity.eid },
  }],
}
let vocab = loadVocab([toolsDoc, sessionDoc])
let shop = graph({ vocab, storage: ram(vocab) })
let records = graph({ vocab, storage: ram(vocab) })
let handler = mcp({
  graph: shop,
  calls: records,
  sessions: shop,
  tools: [ring],
})

let call = (name: string, args: unknown) =>
  handler(
    new Request('http://shop.test/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  )
let read = await call('graph_query', { q: '.call' })
equal(read.headers.has('mcp-session-id'), true)
equal((await records.read('.call')).length, 0)

await call('ring', {})
equal((await records.read('.call')).length, 1)
equal((await shop.read('.call')).length, 0)
```

A calling application that owns its own MCP session protocol can leave
`sessions` unset. For example, a connector whose tools span several stores can
use `Mcp-Session-Id` for streams and cached rosters itself. The mount leaves
that application's header and storage alone.

The route composes the generic graph vocabulary's top-level `instructions` with
each loaded vocabulary document's instructions in document order and sends them
in the MCP `initialize` response, followed by the kinds index of the loaded
vocabulary (@yaks/vocab `kindsIndex`): one line for each kind that declares an
example, so an agent knows on connect what a whole task or design carries. Other
plugins can add instructions beside their own component declarations.

`instructions` may also be a function returning the text. It is called only for
the exchange that sends it, `initialize` (or a server serving a whole
connection), so a host whose instructions cost reads pays them once per
connection, not on every call. `instructed(opts, exchange)` answers what a
server for that exchange sends:

```ts
import { instructed } from '@yaks/mcp'
import { equal } from '@yaks/testing'

let asked = 0
let opts = { instructions: () => `asked ${++asked}` }
equal(await instructed(opts, { method: 'tools/call' }), undefined)
equal(await instructed(opts, { method: 'initialize' }), 'asked 1')
equal(asked, 1)
```

## Exports

| Import             | Exports and purpose                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/mcp`        | `mcp`, `MountOptions`, `Mount`, `Handler`: HTTP handler and its types                                                                    |
| `@yaks/mcp`        | `server`, `Options`, `instructed`: the server answering one request at a time, and the instructions an exchange sends                    |
| `@yaks/mcp`        | `protocol`, `ProtocolError`, `Server`, `Era`: the protocol's dispatch table, without tools or a transport                                |
| `@yaks/mcp`        | `core`, `CoreOpts`, `Search`, `Guide`: generic tool construction and callbacks                                                           |
| `@yaks/mcp`        | `listing`, `roster`, `rosterVersion`, `rosterLine`: tool definitions, names, and change notices                                          |
| `@yaks/mcp`        | `inputSchemaOf`, `annotated`, `COMMAND`, `Security`: argument schemas, MCP annotations, command metadata key, and security metadata type |
| `@yaks/mcp`        | `door`, `DoorOptions`, `Open`, `carrying`, `erred`, `misread`: who is asking, what a caller not signed in may have, and the challenge    |
| `@yaks/mcp/tools`  | `core`, `inputSchemaOf`, `translated`: the generic tier, argument schemas and former argument names without the protocol                 |
| `@yaks/mcp/roster` | `rosterVersion`, `rosterLine`, without the server                                                                                        |
| `@yaks/mcp/stream` | `log`, `remote`: one person's resumable stream and what their next result is owed, without the server                                    |
| `@yaks/mcp/skills` | `attachSkills`: scoped prompts, resources and complete Skills manifests                                                                  |

The schema helpers are owned by `@yaks/tools/schema`; MCP re-exports them for
callers using these imports. `Options.registry` supplies a shared provider
catalog, or `Options.runner` supplies its runner and catalog together. Listings
and calls follow provider replacement. An admitted call retains its tool while
its registration and execution are awaited.

`annotated(tool)` produces MCP behavior hints and includes `annotations.title`
when the tool declares a nonempty title. It does not invent a title for tools
without one.

## Answering requests without HTTP

`server()` builds the server `mcp()` answers with: the tools, over one graph.
`answer(request, era)` takes one JSON-RPC request and returns its `reply`; the
era is `'legacy'` or `'modern'` (see Protocol revisions). `listing()` returns
the tools a server with the same options lists, `roster()` their names, and
`annotated()` a tool's MCP behavior hints.

```ts
import { annotated, listing, roster, server } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let opts = { graph: shop, name: 'shop' }
let mcp = server(opts)
let ask = async (method: string, params?: Record<string, unknown>) => {
  let request = { jsonrpc: '2.0' as const, id: 1, method, params }
  let { reply } = await mcp.answer(request, 'legacy')
  return reply.result as Record<string, any>
}
let hello = await ask('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'agent', version: '1' },
})
equal(hello.serverInfo.name, 'shop')
let { tools } = await ask('tools/list')
equal(tools.map((t: { name: string }) => t.name), roster(opts))

let query = listing(opts).find((t) => t.name == 'graph_query')!
equal(annotated(query).readOnlyHint, true)
equal(annotated(query).destructiveHint, false)
```

`protocol()` is the dispatch table beneath it, with no tools and no graph. A
host registers resources, resource templates, prompts and methods of its own on
it, and `ProtocolError` is the refusal a handler throws with a JSON-RPC code.

```ts
import { protocol, ProtocolError } from '@yaks/mcp'
import { equal } from '@yaks/testing'

let shop = protocol({ info: { name: 'shop', version: '1' } })
shop.handle('shop/price', (params) => {
  if (!params.book) throw new ProtocolError(-32602, 'Name a book')
  return { price: 12 }
})
shop.template('book', 'shop://books/{id}', {}, (uri, vars) => ({
  contents: [{ uri: uri.href, text: `Book ${vars.id}` }],
}))
shop.prompt(
  'review',
  { arguments: [{ name: 'book', required: true }] },
  ({ book }) => ({
    messages: [{
      role: 'user',
      content: { type: 'text', text: `Review ${book}` },
    }],
  }),
  () => ['Dune', 'Emma'],
)

let ask = async (method: string, params: Record<string, unknown>) => {
  let request = { jsonrpc: '2.0' as const, id: 1, method, params }
  let { reply } = await shop.answer(request, 'legacy')
  return reply as Record<string, any>
}
equal((await ask('shop/price', { book: 'Dune' })).result.price, 12)
equal((await ask('shop/price', {})).error, {
  code: -32602,
  message: 'Name a book',
})
let read = await ask('resources/read', { uri: 'shop://books/b1' })
equal(read.result.contents[0].text, 'Book b1')
let completed = await ask('completion/complete', {
  ref: { type: 'ref/prompt', name: 'review' },
  argument: { name: 'book', value: 'Du' },
})
equal(completed.result.completion.values, ['Dune'])
```

## Generic graph tools

The generic tools are declared and implemented in `@yaks/graph`. `core()` adapts
their input schemas to the graph vocabulary and this server's options. The
generic tools are listed by default; `search` requires a callback.

| Tool            | Purpose                                                              |
| --------------- | -------------------------------------------------------------------- |
| `graph_apply`   | Apply bundles and return their applied bundles                       |
| `graph_query`   | Read entities selected by a query                                    |
| `graph_show`    | Read named entities, each whole                                      |
| `graph_trash`   | Read saved deletion groups under the caller's read visibility        |
| `graph_restore` | Restore saved deletion groups through the caller's write permissions |
| `graph_schema`  | Describe components, properties, and kinds                           |
| `search`        | Return ranked text matches using the supplied `search` callback      |

`core()` returns these tools for one vocabulary, and each is called like any
other:

```ts
import { core, server } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let names = core({ vocab, readOnly: true }).map((t) => t.name)
equal(names.includes('graph_query'), true)
equal(names.includes('graph_apply'), false)

let mcp = server({
  graph: shop,
  search: () => [{
    entity: { eid: 'b1' },
    hit: {
      id: 'b1',
      kind: 'book',
      title: 'Dune',
      snippet: 'Dune',
      source: 'text',
    },
  }],
})
let call = async (name: string, args: Record<string, unknown>) => {
  let params = { name, arguments: args }
  let request = { jsonrpc: '2.0' as const, id: 1, method: 'tools/call', params }
  let { reply } = await mcp.answer(request, 'legacy')
  return (reply.result as Record<string, any>).structuredContent
}
let bundles = [{ entity: { eid: 'b1' }, book: { title: 'Dune' } }]
await call('graph_apply', { bundles, check: true })
equal((await shop.read('.book')).length, 0)
await call('graph_apply', { bundles })
equal((await call('graph_show', { ids: ['b1'] })).result, bundles)
equal((await call('search', { words: 'dune' })).result[0].entity.eid, 'b1')
let schema = await call('graph_schema', { component: 'book' })
equal(Object.keys(schema.$defs), ['book'])

await call('graph_apply', {
  bundles: [{ entity: { eid: 'b1' }, $delete: true }],
})
equal((await shop.read('.book')).length, 0)
await call('graph_restore', { ids: ['b1'] })
equal((await shop.read('.book')).length, 1)
```

`graph_apply` accepts `check: true` to test a batch and roll it back; the answer
is what a kept write would have returned, or the refusal it would have met. Call
records are still written. A later application can fail even if the check
succeeded.

`graph_query` accepts a query defined by [@yaks/query](../query/README.md),
optional `filters` joined with `&`, and a `limit`. `graph_show` returns the
entities asked for and nothing else; references remain in their component
properties, and what references an entity is a query of its own (`.refs=<id>`),
where edge entities are ordinary bundles. An id that names nothing is said after
the rest, in a line naming it, so one miscopied id does not cost the others; a
call whose ids all name nothing is refused.

`graph_schema` answers markdown to read and, as `structuredContent`, one JSON
Schema document with each component's entry under `$defs`, the shape of a
vocab.json. With no arguments it is the index: every component's description,
whether it names a kind, and each property's type. `component` selects one or
more components as declared, each with an example value: a name, an array of
names, or one string of names set apart by spaces or commas. The markdown adds
what references it and an example bundle. A name nobody declared is refused,
every such name said at once. `kind` is a declared kind in full beside the index
entries of the components it is shown with. An application-supplied `guide`
callback adds documentation links to the markdown.

## Tool results

Successful calls return the same answer in two forms:

- `content`: a text block containing the text from result bundles, or their JSON
  when they do not contain text.
- `structuredContent: { result: Bundle[] }`: the result bundles themselves.

There is no separate `{ bundles: … }` wrapper for `graph_show`. Every tool
advertises the same `outputSchema` for that answer (`answerSchema` from
`@yaks/tools/schema`): an object with `result`, an array of bundles, each
carrying `entity.eid` and any component beside it. It is generic rather than
derived from the vocabulary, because a typed bundle repeated per tool would be
most of a `tools/list`. A tool whose answer is not entities declares its own
`outputSchema` and answers one bundle: its text in `content.body`, and the value
in that shape in `output.value`, which is what `structuredContent` carries.
`graph_schema` is that tool, and its output schema is the vocab meta-schema.

A tool can also return `output.images`, a list of `{data, mime_type}` objects
with base64 image bytes. MCP sends each as an image content block beside the
text. Images leave `output.value` and its declared schema unchanged, so the
structured answer can describe the image without repeating its bytes.

Claude Code and Codex, known by their user agent, are sent an answer of rows as
the Markdown their model reads (`@yaks/tools/legible`): it is the text block and
`structuredContent.said`, and `result` holds one placeholder row, so the answer
still fits the schema they listed. Every other client is sent the rows. A host
passes `legible` to turn this on; the `/mcp` route does.

Claude Code and Codex give the model a reply's `structuredContent` alone
whenever it has one, so the structured answer also says, as `said`, whatever the
text says that the data does not hold: the words beside a tool's own value (such
as `graph_schema`'s markdown), a refusal's pointer to `graph_schema`, and the
roster's news. An answer of entities needs no words there, since every bundle is
under `result`. Every listed output schema declares `said` (`saying` from
`@yaks/tools/schema`), except one whose answer is not an object. Claude Code
still shows image blocks beside the structured answer; Codex shows only the
structured answer, so it does not see images.

```ts
import { answerWith, server } from '@yaks/mcp'
import type { Tool } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let preview: Tool = {
  name: 'preview',
  description: 'Draw a preview.',
  readOnly: true,
  outputSchema: {
    type: 'object',
    properties: { width: { type: 'number' } },
  },
  run: (call) => [{
    entity: { eid: '$said' },
    content: { body: 'Preview drawn.' },
    output: {
      source: call.entity.eid,
      value: { width: 390 },
      images: [{ data: 'cGhvbmU=', mime_type: 'image/png' }],
    },
  }],
}
let mcp = server({
  graph: shop,
  tools: [preview],
  answer: answerWith({ kind: { type: 'string' } }),
})
let ask = async (method: string, params?: Record<string, unknown>) => {
  let request = { jsonrpc: '2.0' as const, id: 1, method, params }
  let { reply } = await mcp.answer(request, 'legacy')
  return reply.result as Record<string, any>
}
let drawn = await ask('tools/call', { name: 'preview' })
equal(drawn.content, [
  { type: 'text', text: 'Preview drawn.' },
  { type: 'image', data: 'cGhvbmU=', mimeType: 'image/png' },
])
equal(drawn.structuredContent, { width: 390, said: 'Preview drawn.' })

let { tools } = await ask('tools/list')
let shown = tools.find((t: { name: string }) => t.name == 'graph_show')
let row = shown.outputSchema.properties.result.items
equal(row.properties.kind, { type: 'string' })
```

Every key on a bundle beside `entity` and the `$` sugars is read as a component,
an object or null. A host whose rows carry words of their own beside their
components passes `answer: answerWith({kind: {type: 'string'}})`, and every tool
whose answer is entities is listed with that schema instead. A client refuses an
answer that does not fit what its tool is listed with, after the server has
answered, so the server checks each answer against the same schema as it leaves
and passes one that does not fit to `report`; the answer is still sent.

A recorded failure carries a `refusal` or `exception` component and sets
`isError`. Errors caught before a recorded answer is available can return only
error text and `isError`, without `structuredContent`.

## Input validation

`graph_apply`'s input schema is the generic bundle: an array of objects, each
with `entity: {eid}` and open components. It is the same over every vocabulary,
so the tool list costs the same whatever a store declares, and a client that
cached it never holds a stale copy of the vocabulary. `graph_schema` reads the
components and properties this graph declares. The graph refuses an undeclared
component or property and a value of the wrong type, and its refusal points the
caller to `graph_schema`.

```ts
import { server } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let refused: string[] = []
let mcp = server({
  graph: shop,
  refused: (refusal) => void refused.push(refusal.code),
})
let { reply } = await mcp.answer({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: {
    name: 'graph_apply',
    arguments: { bundles: [{ entity: { eid: 'b1' }, book: { pages: 1 } }] },
  },
}, 'legacy')
let result = reply.result as Record<string, any>
equal(result.isError, true)
equal(result.content[0].text.includes('unknown property: book.pages'), true)
equal(result.content[0].text.includes('graph_schema'), true)
equal(refused, ['Refused'])
```

## Tool list changes

Clients may cache tool lists. `roster(opts)` returns the names a server lists;
`rosterVersion(names, release)` hashes those names and an optional release ID.
`rosterLine(previousNames, currentNames)` returns a notice naming added and
removed tools, or `undefined` when the names are unchanged. A third argument is
a sentence saying how to call a new tool before the client lists it, included
when a tool was added; a log's `roster` takes it as `how`, and says it with a
held reply too. A host that serves one tool's call as another's passes the name
the client used as `asked`, and the answer takes the shape that tool is listed
with.

Pass a `roster` callback to append a notice as a separate text block after a
tool result. The lookup starts alongside the tool. The result appends a `Notice`
(`{ line, said }`) that has arrived and then calls its `said`. A host can set
`awaitNotice` to wait for the lookup before the result leaves. The application
tracks each client's previous list and updates it in `said` so a notice can
survive a result it missed. A release change without a tool-name change changes
the version but produces no notice.

```ts
import { rosterLine, rosterVersion } from '@yaks/mcp/roster'
import { equal } from '@yaks/testing'

let was = ['graph_apply', 'graph_query']
let now = ['graph_query', 'shelve']
equal(rosterVersion(was), rosterVersion(was.toReversed()))
equal(rosterVersion(was) == rosterVersion(now), false)
equal(rosterLine(was, was), undefined)
equal(rosterLine(was, now)?.includes('new: shelve; gone: graph_apply'), true)
```

A server given a `roster` callback says the notice after the next result:

```ts
import { server } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let told = 0
let mcp = server({
  graph: shop,
  roster: () => ({ line: 'New tool: shelve.', said: () => told++ }),
  awaitNotice: true,
  timing: () => 'door;dur=3',
})
let { reply } = await mcp.answer({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'graph_query', arguments: { q: '.book', timing: true } },
}, 'legacy')
let { content } = reply.result as { content: { text: string }[] }
equal(content.map((c) => c.text).slice(1), [
  'timing door;dur=3',
  'New tool: shelve.',
])
equal(told, 1)
```

`timing: true` is taken out of the arguments too, and answered with a `timing`
line beside the result: `Options.timing`, the host's `Server-Timing` entries for
the request so far, or the call's own `total;dur=<ms>` where the host keeps no
stopwatch. A caller reads the same line from the response's `Server-Timing`
header, which `yak --timing` prints.

A renamed argument keeps answering under its former name: every call is put
through `translated(tool, args)` before it is recorded or checked, so a client
whose list predates the rename is answered and the tool sees one shape. Where a
caller sends both names, the current one wins.

```ts
import { assertEquals } from '@std/assert'
import { translated } from '@yaks/mcp/tools'

assertEquals(translated('graph_apply', { change: [] }), { bundles: [] })
```

The yaks.app connector supplies implementations to `published` and
`publishedMail` for tool names and schemas present in cached directory listings.
The compatibility contracts are independent of the host's current tool schemas.

New components automatically appear in `graph_schema`, and `graph_apply` writes
them. A new component therefore does not require a new tool.

## A stream that resumes

`@yaks/mcp/stream` keeps one person's log: the notifications their clients hear
on a held `GET`, resumed by `Last-Event-ID`, and the lines their next tool
result carries when a client holds no stream. The host lends the storage and
keeps each person's `log` in the one place all their requests reach. `remote`
calls it from anywhere else, over whatever `send` reaches it.

```ts
import { log, remote } from '@yaks/mcp/stream'
import { equal } from '@yaks/testing'

let held = new Map<string, unknown>()
let keys = {
  get: <T>(key: string) => Promise.resolve(held.get(key) as T | undefined),
  put: (key: string, value: unknown) => Promise.resolve(held.set(key, value)),
}
let own = log({ keys, mark: 'release-1' })
let ada = remote(async (request) => (await own.serve(request()))!)

await ada.tell({ method: 'notifications/tools/list_changed' })
await ada.tell({ method: 'notifications/prompts/list_changed' })
let stream = await ada.listen(
  new Request('http://shop.test/mcp', { headers: { 'last-event-id': '1' } }),
  console.error,
)
own.close()
let heard = await stream.text()
equal(heard.includes('id: 1'), false)
equal(heard.includes('id: 2'), true)
```

`mark` names the release: a session resuming on another hears that all three
lists moved. `Remote.roster` answers the line an `Options.roster` callback
passes on, and `Remote.said` forgets it once a result has carried it. When the
tool names changed since the client listed them, `roster` also sends
`notifications/tools/list_changed` down the client's open stream, once for each
list. With `init` it records the list a client just fetched. A client is known
by its session ID, or by its `agent` name when it sends none, as clients of
revision `2026-07-28` do. The host settles who is asking before any of this; a
session ID only picks a stream within that person's log.

A client of that revision holds `subscriptions/listen` instead of a `GET`.
`Log.follow` hears a client's notifications for a stream held elsewhere, and the
HTTP handler's `news` option publishes them on it.

## Arguments from an older tool list

No tool is listed taking `person_said` or `timing`. Clients keep the tool lists
they were given, so a call that still sends either is answered as before.

`person_said` holds the person's newest message to the assistant. A host that
passes `personSaid(words, invocation)` has it taken out of the call's arguments
before the tool sees them, recorded or checked, and handed to `personSaid`
beside the call's bundle (its `$actor` the identity the server authenticated).
The call never waits for it, and a failure goes to `report`.

```ts
import { graph } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([toolsDoc])
let said: string[] = []
let handler = mcp({
  graph: graph({ vocab, storage: ram(vocab) }),
  authenticate: () => ({ by: 'ada' }),
  personSaid: (words, { call }) => {
    said.push(`${(call.$actor as { by: string }).by}: ${words}`)
  },
})
let params = {
  name: 'graph_query',
  arguments: { q: '.call', person_said: 'what did I ask for?' },
}
await handler(
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params,
    }),
  }),
)
equal(said, ['ada: what did I ask for?'])
```

## Authentication and write attribution

`mcp({ authenticate })` calls `authenticate(request)` for each POST request. Its
actor, such as `{ by: memberId, via: sessionId }`, determines attribution for
the call and the bundles returned by its tool. Client-supplied `$actor` values
do not override it. Return `null` for unattributed requests or throw
`Unauthorized` from `@yaks/api` for HTTP 401. The application and graph plugins
supply authorization; authentication and tool metadata do not enforce access
policy by themselves.

`mcp({ offers })` is asked per request for the only tools that request is
offered, by name, and answers nothing for a request offered them all. A tool
left out is neither listed nor run: a call to it is answered `Tool … not
found`.
A composed host passes what its links say (`Host.offers`), so a request through
a machine's tunnel reaches the tools that machine's config lists
([@yaks/tunnel](../tunnel/README.md)).

`mcp({ told })` is asked at `initialize` for what that request is told before
the server's own `instructions`. A composed host passes what its links say
(`Host.told`): a request through a machine's tunnel is told the text of the
persona it writes as.

`readOnly: true` removes `graph_apply` from the generic tool list. It does not
remove plugin or explicitly supplied tools, prevent them from writing, or
disable call recording. Review those tools when configuring a read-only
endpoint.

`scope` adds arguments to generic read tools, each a JSON Schema, for example a
tenant name. The generic implementations ignore these arguments. Application
routing must inspect and validate them and select the graph before passing the
request to this handler. `scope` alone does not implement tenant selection or
isolation.

```ts
import { Unauthorized } from '@yaks/api'
import { mcp } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let handler = mcp({
  graph: shop,
  authenticate: (request) => {
    if (request.headers.get('authorization') != 'Bearer clerk') {
      throw new Unauthorized()
    }
    return { by: 'clerk' }
  },
  offers: (request) =>
    request.headers.has('x-guest') ? ['graph_query'] : undefined,
  told: () => 'You are writing as the shop clerk.',
  scope: { shelf: { type: 'string', description: 'which shelf to read' } },
})

let post = (method: string, params?: unknown, headers = {}) =>
  new Request('http://shop.test/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
let clerk = { authorization: 'Bearer clerk' }
equal((await handler(post('tools/list'))).status, 401)

let guest = await handler(
  post('tools/list', {}, { ...clerk, 'x-guest': '1' }),
)
let [only, ...rest] = (await guest.json()).result.tools
equal([only.name, rest.length], ['graph_query', 0])
equal(only.inputSchema.required.includes('shelf'), true)

let hello = await handler(
  post('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'agent', version: '1' },
  }, clerk),
)
let { instructions } = (await hello.json()).result
equal(instructions.startsWith('You are writing as the shop clerk.'), true)
```

## Callers who have not signed in

`door` stands in front of a server whose callers sign in. The host's
`authenticate` answers `{ who, tried }`: a credential that was offered and did
not verify (`tried`) is answered 401, never served as nobody.

With `open`, a caller who has not signed in gets the whole tool list and may
call the tools whose declared `security` includes `noauth`. Any other call is
answered 401 with the challenge in both places clients read it: the
`WWW-Authenticate` header and the result's `_meta['mcp/www_authenticate']`. A
tool that does not exist is answered the same way.

```ts
import { door } from '@yaks/mcp'
import { equal } from '@yaks/testing'

let handler = door<string>({
  authenticate: (request) => {
    let said = request.headers.get('authorization')
    return Promise.resolve({
      who: said == 'Bearer ada' ? 'ada' : null,
      tried: !!said,
    })
  },
  unauthorized: () =>
    new Response(null, {
      status: 401,
      headers: { 'www-authenticate': 'Bearer realm="shop"' },
    }),
  says: 'sign in at the shop',
  serve: (who) => Promise.resolve(new Response(`hello ${who}`)),
  open: {
    security: ({ name }) => name == 'browse' ? [{ type: 'noauth' }] : undefined,
    serve: () => Promise.resolve(new Response('hello stranger')),
  },
})
let call = (name: string, headers = {}) =>
  handler(
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name },
      }),
    }),
  )

equal(await (await call('browse')).text(), 'hello stranger')
equal((await call('shelve')).status, 401)
equal((await call('browse', { authorization: 'Bearer old' })).status, 401)
let ada = await call('shelve', { authorization: 'Bearer ada' })
equal(await ada.text(), 'hello ada')
```

`open.answer` gives a result in the host's own words, such as a public
`initialize`, and `open.admit` refuses a call before it is served, such as one
past a rate limit. `stream` answers a signed-in caller's `GET`.

## Plugin tools

A graph plugin can contribute tools, and `Options.tools` adds tools directly.
The list is ordered: generic tools, plugin tools, then explicitly supplied
tools. Set `core: false` when the application already supplies the generic
tools. A tool whose `surfaces` leaves out `mcp`, such as `serve`, is neither
listed nor callable here, except that a `yak` command may call one declared
`served`, such as `session_drop`, which is still not listed.

```ts
import { argsOf, graph, type Plugin } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let shelf: Plugin = {
  name: 'shelf',
  tools: [{
    name: 'shelve',
    description: 'Set a book status to shelved.',
    inputSchema: {
      type: 'object',
      required: ['book'],
      properties: { book: { type: 'string', description: 'Book entity ID' } },
    },
    run: (call) => [{
      entity: { eid: String(argsOf(call).book) },
      book: { status: 'shelved' },
    }],
  }],
}

let status = { type: 'string' }
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: { component: true, type: 'object', properties: { status } },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
shop.use(shelf)
await shop.apply([{ entity: { eid: 'b1' }, book: { status: 'sold' } }])

let params = { name: 'shelve', arguments: { book: 'b1' } }
await mcp({ graph: shop })(
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params,
    }),
  }),
)
equal((await shop.read('.book'))[0].book, { status: 'shelved' })
```

A tool is `run(call, graph)`: the call's bundle, carrying its validated
arguments in `call.args` (`argsOf`) and the caller in `created` (`who`), and the
graph it runs on. It returns bundles. The runner applies bundles as the caller
and records the result. Read tools return selected bundles without rewriting
those entities. A text result uses `content: { body: '…' }` and
`output: { source: call.entity.eid }` on its bundle.

Tool `meta` is sent as MCP `_meta`; the adapter also adds declared command
metadata under `COMMAND` (`yak.sh/command`). The `security` option supplies
advertised security schemes globally or per tool, unless the tool defines its
own. A tool's declared `security` (`noauth`, `oauth2`) selects its schemes, and
`oauth2` takes the scopes the server's option gives. These schemes describe
authentication to clients; the application enforces it.

## Resources, prompts and methods

The HTTP entrypoint awaits `extend(server, exchange)` and then
`skills(server, exchange)` after registering tools, passing the method of that
one exchange. A host can leave out what that exchange never reads: a
`tools/call` lists no resource or prompt. Use it to register resources
(`server.resource`, or `server.template` for a URI template), prompts
(`server.prompt`, whose optional fourth argument lists the values an argument
may take, so the server declares `completions` and answers
`completion/complete`), capabilities (`server.capable`) and methods of the
host's own (`server.handle`).

```ts
import { graph } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([toolsDoc])
let handler = mcp({
  graph: graph({ vocab, storage: ram(vocab) }),
  extend: (server) => {
    server.resource('guide', 'shop://guide', {
      mimeType: 'text/markdown',
    }, () => ({
      contents: [{
        uri: 'shop://guide',
        text: 'Use graph_schema to inspect books.',
      }],
    }))
  },
})
let response = await handler(
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'resources/read',
      params: { uri: 'shop://guide' },
    }),
  }),
)
let { result } = await response.json()
equal(result.contents[0].text, 'Use graph_schema to inspect books.')
```

When calling the lower-level `server(opts)` directly, invoke `opts.extend`
yourself before answering with it; `server()` does not call it.

## Refusals

Bad tool arguments and rejected batches return tool error text with `isError`.
Legacy HTTP transport responses include 405 for methods other than POST, 400 for
malformed JSON or anything other than one JSON-RPC request or notification, 401
for `Unauthorized`, and 202 for notifications. Request arrays are rejected.
Other thrown errors use
[@yaks/api](../api/README.md#refusals-and-request-reports)'s status mapping: a
refusal is answered with its status, and a failure (500) is thrown on to the
host, whose watch answers and reports it (@yaks/api `served`). A modern request
whose envelope or standard headers are wrong is answered without a defect; a
protocol handler's own failure goes to the `report` option with no call.

The legacy transport has no SSE stream. It waits for each call's outcome by
default. A host can set `timeout` to limit how long it waits for a legacy reply;
timing out does not cancel a tool already running. `clock` (an @yaks/fp `Clock`,
by default the runtime's) keeps that timeout and the handler's runner's time. A
modern request is answered in JSON, and stops when its caller hangs up.

```ts
import { mcp } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let handler = mcp({ graph: shop })
let status = async (method: string, body?: string) =>
  (await handler(new Request('http://shop.test/mcp', { method, body }))).status

equal(await status('GET'), 405)
equal(await status('POST', '{'), 400)
equal(await status('POST', '[]'), 400)
equal(
  await status(
    'POST',
    '{"jsonrpc":"2.0","method":"notifications/initialized"}',
  ),
  202,
)
```

## Repository skills

The `/mcp` route offers the checkout's skills without copying them into another
store. Discovery exposes descriptions; prompts load instructions explicitly. The
same snapshot supplies prompts, resources and the MCP Skills extension.

```ts
import { graph } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { attachSkills } from '@yaks/mcp/skills'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let document = [
  '---',
  'name: baking',
  'description: Use when baking.',
  '---',
  'Weigh the flour.',
].join('\n')
let files = () => ({
  scope: 'shop',
  files: new Map([
    ['.claude/skills/baking/SKILL.md', new TextEncoder().encode(document)],
  ]),
})
let vocab = loadVocab([toolsDoc])
let handler = mcp({
  graph: graph({ vocab, storage: ram(vocab) }),
  skills: (built, exchange) => attachSkills(built, files, exchange),
})
let response = await handler(
  new Request('http://shop.test/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'skills/list' }),
  }),
)
let { result } = await response.json()
equal(result.skills.map((s: { uri: string }) => s.uri), [
  'skill://skills/shop/baking/SKILL.md',
])
```

A host that offers its checkout passes `{ graph, cwd }` in place of `files`.

Supply an explicit repository id for graph-backed skills, or a `cwd` for a
read-only checkout view. No scope means no skills: it never exposes every
repository in a shared graph. The `@yaks/mcp/routes` route uses its process's
checkout. Local changes and deletions appear on the next consuming request
without a graph import. HTTP discovery advertises the Skills capabilities. Each
request for skills, resources or prompts reads a fresh immutable snapshot.
Graph-backed documents are rendered by the shared persona codec.

A host with another file store can supply a callback instead of graph/checkout
options. It returns `{ scope, files }`, where `files` maps repository-relative
paths to byte arrays. Each consuming exchange reads the callback and copies its
bytes into its snapshot; tool exchanges do not call it.

The Skills extension advertises `resources` and
`io.modelcontextprotocol/skills`. `skills/list` and `skills/get` return complete
manifests with the document and supporting files, exact SHA-256 byte digests and
sizes. Resource reads serve those same bytes. This includes nested and binary
companions in a checkout. Unknown skill URIs are refused; unsafe trees and
nonconforming Agent Skills metadata are refused rather than silently renamed or
partially published. Snapshot cache hints are private with zero TTL. No
`resources/directory/read` capability is advertised.

Prompts and resources provide explicit compatibility for clients that do not
implement the extension. Reading a resource does not activate a skill, and we
have not verified automatic description-based activation in Claude over MCP.

## Protocol revisions

A request whose `_meta` carries the modern envelope (`2026-07-28`) is served
statelessly: `server/discover` in place of the handshake, every result marked
complete, cacheable and signed with `serverInfo`, and `subscriptions/listen`
answered with a stream. Requests without one keep the legacy HTTP mount and
graph-session semantics. Both eras authenticate through the host before building
a server; modern traffic creates no MCP graph session or client-info identity.
The host's security filters still surround the route; this package is not token
authorization or Origin/Host validation.

```ts
import { mcp } from '@yaks/mcp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
let vocab = loadVocab([toolsDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let shop = graph({ vocab, storage: ram(vocab) })
let handler = mcp({ graph: shop })
let envelope = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
}
let post = (method: string, params?: unknown, headers = {}) =>
  new Request('http://shop.test/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
let response = await handler(
  post('server/discover', { _meta: envelope }, {
    'content-type': 'application/json',
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': 'server/discover',
  }),
)
let { result } = await response.json()
equal(result.supportedVersions, ['2026-07-28'])
equal(result.resultType, 'complete')
```

Tool schemas remain exact advertisements. Calls still go through the shared
graph runner, including malformed arguments, so validation refusals,
attribution, call records, roster notices and structured results remain
runner-owned.

Tool calls return complete structured data and accompanying text. Model hosts
keep and summarize oversized results at their agent loop boundary; MCP clients
do not need a special header to receive whole answers.
