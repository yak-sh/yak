// The client half of MCP over Streamable HTTP, written out by hand: a client
// that only ever sends three requests — `initialize`, `tools/list`,
// `tools/call` — is smaller than the SDK that would answer them, and adds no
// dependency to somebody's `deno install`.
//
// One POST is one JSON-RPC request. The MCP server answers one at a time
// (@yaks/mcp `mount.ts`), and a graph can keep the connection's identity. So
// `initialize` is sent only when listing tools — where the protocol version is
// negotiated and cached beside the tool list (store.ts) — and a tool call made
// from a cached list costs a single round trip, which is what makes the CLI
// feel like a local program. A server that responds with an `mcp-session-id`
// gets it back on every request after that.
//
// A 401 is the one status code read for meaning: the server answers it with
// the `WWW-Authenticate` challenge an MCP client would follow into an OAuth
// flow, and this client has no browser to follow it with — so it prints the
// door's refusal, or a sign-in sentence when the door sends only a challenge.

import type { Upload } from './files.ts'
import { forwarded } from './account-forward.ts'

/** The newest MCP protocol version this client supports. */
export let PROTOCOL = '2025-06-18'

/** The server said no: a transport failure, or a JSON-RPC error, whose
 * code it carries. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly code?: number | string,
    readonly data?: unknown,
  ) {
    super(message)
  }
}

/** Nobody is signed in — the message is the sentence to print. */
export class Unauthorized extends Error {}

/** The header a command line names its session in, over HTTP and to a graph
 * it opened itself (local.ts) alike. */
export let VIA = 'x-via'

/** Where to call and as whom: the `/mcp` URL, the bearer token, the session
 * this command speaks for, and the `fetch` to use (a test passes a handler, so
 * nothing here needs a socket). */
export type Door = {
  url: string
  token?: string | null | (() => string | null | Promise<string | null>)
  /** the session this command line is part of, sent on the `x-via` header —
   * it records what wrote something, and is never a credential. A host that
   * stores transcripts resolves it to that session and attributes the writes
   * to it (@yaks/session/graph); one that does not ignores the header. */
  via?: string | null
  /** more headers sent on every request */
  headers?: Record<string, string>
  fetch?: (request: Request) => Response | Promise<Response>
  /** Opens a file an argument names; the filesystem's by default. */
  open?: (path: string) => Promise<Blob>
}

/** Send one JSON-RPC method and return its result. */
export type Rpc =
  & ((
    method: string,
    params?: unknown,
  ) => Promise<Record<string, unknown>>)
  & { upload?: Upload }

// This machine's own server (`yak serve`) answers plain http, and nothing else
// is reached without TLS unless the line names the scheme.
let LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?(\/|$)/

/** `yaks.app` → `https://yaks.app/mcp`, `localhost:5173` →
 * `http://localhost:5173/mcp`; a full origin is used as given. */
export let doorUrl = (host: string): string =>
  (/^https?:\/\//.test(host)
    ? host
    : `${LOOPBACK.test(host) ? 'http' : 'https'}://${host}`)
    .replace(/\/+$/, '') + '/mcp'

// A Streamable HTTP server may send its response as a server-sent event
// rather than as JSON. Only the `data:` lines carry it, and there is only ever
// one response per request, so the frames are concatenated.
let eventData = (body: string): string =>
  body.split('\n')
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .join('')

let SIGN_IN = 'not signed in — run `yak auth yaks.app`, or set YAKS_TOKEN'

/** A client of one MCP server. Request ids count up within the process; the
 * session id, if the server issued one, is sent on every request after the
 * response that carried it. */
export let rpc = (door: Door): Rpc => {
  let go = door.fetch ?? ((r: Request) => fetch(r))
  let platform = /^https:\/\/yaks\.app\/mcp(?:\?|$)/.test(door.url)
  let n = 0
  let session: string | null = null
  let credential = () =>
    typeof door.token == 'function' ? door.token() : door.token
  let headers = (token?: string | null) => ({
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(door.via ? { [VIA]: door.via } : {}),
    ...(session ? { 'mcp-session-id': session } : {}),
    ...door.headers,
  })
  let ask: Rpc = async (method, params = {}) => {
    let token = await credential()
    if (platform && token && method == 'tools/call') {
      let call = params as { _meta?: Record<string, unknown> }
      params = {
        ...call,
        _meta: {
          'app.yaks/client': 'yak',
          'app.yaks/machine': Deno.hostname(),
          // The agent's own session, so its commands are one conversation.
          ...door.via ? { 'app.yaks/conversation': door.via } : {},
          ...call._meta,
        },
      }
    }
    let { url, init } = forwarded(door.url, token, false, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...headers(token),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    })
    let r = await go(new Request(url, init))
    session ??= r.headers.get('mcp-session-id')
    let text = await r.text()
    let said = r.headers.get('content-type')?.includes('text/event-stream')
      ? eventData(text)
      : text
    let reply: {
      result?: Record<string, unknown>
      error?: { code: number | string; message: string; data?: unknown }
    }
    try {
      reply = JSON.parse(said)
    } catch {
      if (r.status == 401) throw new Unauthorized(SIGN_IN)
      throw new Refused(
        `${door.url} said ${r.status} and not JSON: ${text.slice(0, 200)}`,
      )
    }
    if (r.status == 401) {
      throw new Unauthorized(
        typeof reply?.error?.code == 'string' &&
          typeof reply.error.message == 'string'
          ? reply.error.message
          : SIGN_IN,
      )
    }
    if (reply.error) {
      throw new Refused(reply.error.message, reply.error.code, reply.error.data)
    }
    if (!reply.result) throw new Refused(`${door.url} said ${r.status}`)
    return reply.result
  }
  ask.upload = async (path) => {
    let token = await credential()
    let { url, init } = forwarded(
      new URL('./blob', door.url).href,
      token,
      false,
      { headers: headers(token) },
    )
    let { upload } = await import('./uploads.ts')
    return await upload(path, new URL(url), go, init.headers, door.open)
  }
  return ask
}

/** The `initialize` handshake, sent before listing tools: it returns what the
 * server calls itself and which protocol version it agreed to. */
export let initialize = async (ask: Rpc): Promise<Record<string, unknown>> =>
  await ask('initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'yak', version: '0.0.0' },
  })
