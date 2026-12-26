# @yaks/mcp-client

`@yaks/mcp-client` connects to remote Model Context Protocol (MCP) servers over
Streamable HTTP and exposes their tools as portable `@yaks/graph.Tool`
definitions. It uses the installed MCP TypeScript SDK for protocol negotiation
and requires no session daemon, harness, graph, or local MCP server.

```sh
deno add jsr:@yaks/mcp-client
```

Entry points:

- `@yaks/mcp-client`: connections, discovery, calls, naming, and error types.
- `@yaks/mcp-client/oauth`: where a server signs in, as data.
- `@yaks/mcp-client/servers`: optional graph-backed server configuration.
- `@yaks/mcp-client/vocab`: the graph vocabulary document alone.
- `@yaks/mcp-client/rpc`: MCP as the JSON-RPC on the wire, for a page.
- `@yaks/mcp-client/repl`: a React view that calls a server by hand.

A **server** (`Server`) is a remote MCP server: its name and URL. A
**connection** (`Connection`) is what `connect` returns for one server, which
lists and calls its tools.

This example answers the protocol from a stub; leave `fetch` out to reach the
server:

```ts
import { connect } from '@yaks/mcp-client'
import { equal } from '@yaks/testing'

// Stands in for a server with one tool.
let answers: Record<string, unknown> = {
  initialize: {
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'design', version: '1' },
  },
  'tools/list': {
    tools: [{ name: 'render_html', inputSchema: { type: 'object' } }],
  },
  'tools/call': { content: [{ type: 'text', text: 'rendered' }] },
}
let stub: typeof fetch = async (input, init) => {
  let request = new Request(input, init)
  if (request.method != 'POST') return new Response(null, { status: 405 })
  let { id, method } = await request.json()
  return id === undefined
    ? new Response(null, { status: 202 })
    : Response.json({ jsonrpc: '2.0', id, result: answers[method] })
}

let remote = connect({ name: 'design', url: 'https://example.com/mcp' }, {
  fetch: stub,
})
let tools = await remote.tools()
equal(tools.map((tool) => tool.name), ['design__render_html'])
let result = await remote.call('render_html', { html: '<h1>Example</h1>' })
equal(result.content, [{ type: 'text', text: 'rendered' }])
await remote.close()
```

A `token` option is an async function that returns the server's credential. The
application supplies credentials; the package does not search config files. The
token callback runs for every HTTP request. Credentials require HTTPS except on
loopback hosts and are never forwarded across origins. Redirects are refused.

A failed call is never replayed, because a lost response does not prove that a
remote mutation failed. Recreate the connection after a connection failure. An
`observe` option ([@yaks/outside](../outside/README.md)) hears how the server
answers.

## Calling a server by hand

`rpc` posts one JSON-RPC request at a time and keeps both the request and the
reply, so a page can show what it sends. `repl` draws a server's tools,
resources and prompts over it: a form from each tool's input schema beside the
same arguments as JSON, the request before it is sent, the reply's text,
`structuredContent` and `isError`, and the session's calls to run again or edit.
yaks.app serves it at `/repl`.

A call is confirmed first when `destroys` says so, from the call alone: the tool
declares itself destructive, or says nothing of it, or the arguments ask to
remove something. A read never asks.

```ts
import { destroys } from '@yaks/mcp-client/rpc'
import { equal } from '@yaks/testing'

equal(destroys({ name: 'space_delete' }, {}), true)
equal(
  destroys({ name: 'find', annotations: { readOnlyHint: true } }, {}),
  false,
)
```

The view's host gives it the client, a desk that keeps what is typed
(`@yaks/draft`), storage for the session's calls, the address within the page
and where to sign in.

## Graph and CLI use

`remote.tools()` returns `@yaks/graph.Tool[]`. Each definition contains the
remote JSON Schema `inputSchema`, MCP annotations, connection metadata, and a
`run` handler. Existing graph, CLI, and model adapters can execute these tools;
this package adds no invocation or result components.

A tool's `run` method returns [bundles](../graph/README.md#data-model)
containing its text blocks, or its structured output when it wrote no text: a
model reads one form, never both. Call `remote.call()` when the application
needs the complete MCP result, including non-text content blocks.

`namespaceOf` and `nameOf` compute a tool's local name:

```ts
import { nameOf, namespaceOf } from '@yaks/mcp-client'
import { equal } from '@yaks/testing'

equal(namespaceOf('yaks.app'), 'yaks_app')
equal(nameOf('yaks.app', 'app_list'), 'yaks_app__app_list')
```

Remote protocol names remain unchanged in `tools/call`. Exposed local names
combine a normalized namespace with the exact remote name: `yaks.app` and
`app_list` become `yaks_app__app_list`. Duplicate normalized namespaces or
exposed names are rejected. Invalid remote characters and names longer than 64
characters produce errors. Set `Server.namespace` to choose a shorter local
namespace and `label` to change descriptions. `meta.server` and
`meta.remoteName` preserve connection identity and the protocol name.

Remote schemas and annotations are preserved. The client does not infer CLI
nouns or verbs, convert schemas, or validate call arguments. The remote server
remains responsible for runtime argument validation.

`clients(servers, options)` combines several connections. Server names and
normalized namespaces must be unique. A server's optional `allow` array limits
discovery and calls to exact remote names. Tool lists are cached until a
`notifications/tools/list_changed` notification arrives or `refresh()`
invalidates one connection. Discovery is limited to 1,000 tools.

A CLI can add explicit noun and verb metadata, mapping each of `remote.tools()`
to `{ ...tool, noun: 'mockup', verb: 'publish' }`. Choose a unique pair for
every tool. The `@yaks/cli/structured` adapter can execute
`tool.run(args, context)`; the definitions remain usable by adapters that do not
use CLI names.

## Results and lifecycle

`call` returns the MCP result unchanged, including `isError`,
`structuredContent`, and content blocks. Protocol and transport failures throw
`MCPError`; an MCP reply with `isError` is still a successful protocol reply.
Applications should store large or base64 content blocks outside a model prompt,
for example in `@yaks/blob`, and return artifact references.

Requests default to a 60-second deadline. `call` accepts an `AbortSignal`.
Cancellation is best-effort and does not prove that a remote side effect was
undone. `close()` attempts to terminate the protocol session and closes the SDK
transport. Let accepted calls finish before orderly shutdown.

This version supports tools over Streamable HTTP. It does not support stdio,
legacy HTTP+SSE fallback, prompt or resource browsing, sampling, elicitation,
automatic reconnect, mutation retries, or task-based remote tools. Tools may
still return embedded resource content and links. The SDK buffers response
bodies in memory.

## Where a server signs in

`@yaks/mcp-client/oauth` exports `discover(url, challenge?, fetch?)`. It finds
where an MCP server signs in the way the MCP spec says: the server's
protected-resource metadata (RFC 9728, or the URL a 401 challenge names) points
at the authorization server, whose metadata (RFC 8414) names the endpoints. It
answers data, not a flow (and, asking a server, is not run as a test):

```ts ignore
import { discover } from '@yaks/mcp-client/oauth'

const { integration, register } = await discover('https://example.com/mcp')
// integration: { name, authorize, token, scopes?, resource, issuer?, hosts }
const client = await register('http://127.0.0.1:8765/oauth/callback')
```

`integration` is an integration as [@yaks/connections](../connections) takes it:
the grant is for the server (RFC 8707 `resource`), the server's host is the only
one its tokens go to, and a server that says it names its issuer on a return
(RFC 9207) has every return checked for it. `register(redirect)` answers the id
of a public client there: the URL of the host's own client metadata document
where `discover` was given one (its fourth argument) and the server takes Client
ID Metadata Documents, as ElevenLabs' does, else one registered now (RFC 7591).
`client(id, redirect)` is that document, which the host serves at `id`; yaks.app
serves it at `/connections/client.json`. Signing in, keeping the tokens and
refreshing them is @yaks/connections' and @yaks/oauth's.

Discovery and registration use bounded deadlines, refuse redirects, and require
HTTPS except on loopback addresses. Configure only trusted MCP servers.

## Connecting a person's servers

`@yaks/mcp-client/vocab` declares `mcp_connect` and `mcp_remove` as `named`, so
only a config that names them takes them, and `@yaks/mcp-client/tools`
implements them. A host names them only where it passes a `Reach` as their
`reach` option: the space a call names, whether this channel reaches the
person's servers, and how one is configured or removed. A key or a sign-in is
given on the person's connections page, never as an argument.

## Graph server definitions

`@yaks/mcp-client/servers` is an optional adapter. It exports `serverOf` and
`graphToolName`; the `mcp_server` component is `mcpDoc`, from
`@yaks/mcp-client/vocab`.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { graphToolName, serverOf } from '@yaks/mcp-client/servers'
import { mcpDoc } from '@yaks/mcp-client/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([mcpDoc])
let g = graph({ storage: ram(vocab), vocab })
let [row] = await g.apply([{
  entity: { eid: '$server' },
  mcp_server: { name: 'Example', url: 'https://example.org/mcp' },
}])
let server = serverOf(row)!
equal([server.label, server.server.url], [
  'Example',
  'https://example.org/mcp',
])
equal(
  graphToolName(server.id, server.server, 'render_html'),
  'Example__render_html',
)
```

`serverOf(bundle)` validates an enabled `mcp_server` component and returns its
label, entity ID, and portable `Server` configuration. The `$server` alias asks
the graph to generate a UUID. `enabled: false` disables the definition. `allow`
contains JSON text for an array of exact remote names. OAuth fields are
`redirect_url`, `client_id`, `client_metadata_url`, and `scope`.

A definition with `machine` is a server on a machine behind a tunnel: `machine`
is the entity whose tunnel reaches it, and `url` is the server's path there
(`/mcp`). Its `Server` stands at `MACHINE` with that path. Only a host holding
the tunnel can ask it, so `connect` refuses such a server without the host's
`fetch`, and a 401 from it asks for no sign-in.

An `mcp_list{server, tool, args, waits, ord}` row, titled by its `doc{title}`,
is one list a server offers beside its person's conversation (@yaks/operator):
the tool it calls, with `args` as JSON text. `mentions{url}` on a server's row
says where an id its rows carry opens.

```json
{
  "entity": { "eid": "$list" },
  "doc": { "title": "What needs you" },
  "mcp_list": {
    "server": "<mcp_server eid>",
    "tool": "task_list",
    "args": "{}",
    "waits": true,
    "ord": 0
  }
}
```

`graphToolName` creates the displayed tool name, which is also the tool's
identity in a graph: a `tool` entity's id is derived from its name. Renaming the
label changes future exposed tool names.

Low-level `connect` and `clients` work without a graph. Consumer adapters may
validate tool input. The MCP SDK's output validation uses the shared
`@yaks/vocab/tools` validator. Draft-07, 2019-09, and 2020-12 are supported;
undeclared schemas default to 2020-12. Unsupported dialects fail explicitly, and
external schema references are not fetched.
