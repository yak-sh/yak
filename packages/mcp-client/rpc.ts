/**
 * MCP as the JSON-RPC it is on the wire, for a client that shows each request
 * and reply: build a request, POST it, and keep both. `connect` (`./mod.ts`)
 * is the client for using a server's tools; this one hides nothing, and runs
 * in a browser page against its own server with the page's cookie.
 *
 * ```ts
 * import { destroys, outcome, request } from '@yaks/mcp-client/rpc'
 * import { equal } from '@yaks/testing'
 *
 * equal(request(1, 'tools/list'), { jsonrpc: '2.0', id: 1, method: 'tools/list' })
 * let writes = { name: 'save', annotations: { destructiveHint: false } }
 * equal(destroys(writes, { title: 'Cake' }), false)
 * equal(destroys(writes, { bundles: [{ $delete: true }] }), true)
 * ```
 *
 * @module
 */

/** One JSON-RPC request. */
export type Rpc = {
  jsonrpc: '2.0'
  id: number
  method: string
  params?: Record<string, unknown>
}

/** A request and what came back for it: the HTTP status, the JSON-RPC reply
 * when the body was one, and the body as text. */
export type Answer = {
  request: Rpc
  status: number
  response?: {
    result?: Record<string, unknown>
    error?: { code?: unknown; message?: string; data?: unknown }
  }
  text: string
}

/** A tool as `tools/list` says it. */
export type Listed = {
  name: string
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

export let request = (
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Rpc => ({ jsonrpc: '2.0', id, method, ...params ? { params } : {} })

// Words in a call's arguments that remove something when set.
let REMOVES = ['$delete', 'delete', 'drop', 'forever', 'disconnect']

// A null in a patch clears what it names, and so does `!component` in a
// one-line patch.
let removes = (value: unknown): boolean =>
  value === null ||
  (Array.isArray(value) ? value.some(removes) : typeof value == 'object' &&
    Object.entries(value!).some(([key, v]) =>
      key == 'tombstone' || REMOVES.includes(key) && !!v || removes(v)
    ))

let clears = (args: Record<string, unknown>): boolean =>
  typeof args.q == 'string' && /(^|\s)!\w|=null\b/.test(args.q)

/** Whether to ask before making a call, from the call alone: what the server
 * declares of the tool (destructive unless it says otherwise, MCP's default),
 * and what the arguments ask to remove. A read (declared by the tool, or an
 * `op` of `read` or `list`) never asks, nor does a preview (`check: true`)
 * of a tool that only removes what its arguments name. */
export let destroys = (
  tool: Listed | undefined,
  args: Record<string, unknown>,
): boolean => {
  let said = tool?.annotations
  if (said?.readOnlyHint || args.op == 'read' || args.op == 'list') return false
  if (said?.destructiveHint !== false) return true
  return args.check !== true && (removes(args) || clears(args))
}

/** What an answer amounts to: the person signed out, the request refused, a
 * tool that ran and failed (`isError`), or a result. */
export type Outcome =
  | { kind: 'signed-out' }
  | { kind: 'refused'; code: unknown; message: string }
  | { kind: 'failed' | 'ok'; result: Record<string, unknown> }

export let outcome = (a: Answer): Outcome => {
  if (a.status == 401) return { kind: 'signed-out' }
  let { result, error } = a.response ?? {}
  if (result) return { kind: result.isError ? 'failed' : 'ok', result }
  return {
    kind: 'refused',
    code: error?.code ?? a.status,
    message: error?.message ?? (a.text || 'No reply body.'),
  }
}

export type RpcOptions = {
  url: string
  /** what the server is told is calling */
  name: string
  fetch?: typeof fetch
}

export type RpcClient = {
  /** the id the next request takes */
  next: () => number
  send: (method: string, params?: Record<string, unknown>) => Promise<Answer>
  /** every page of a list method: its `key` of each result, and the last
   * answer, which says why when the list stopped short */
  list: <T>(
    method: string,
    key: string,
  ) => Promise<{ items: T[]; answer: Answer }>
}

/** A client that initializes before its first request, and again after an
 * initialize that was refused. */
export let rpcClient = (
  { url, name, fetch: get = (...a) => fetch(...a) }: RpcOptions,
): RpcClient => {
  let n = 0
  let session = ''
  let opening: Promise<Answer> | undefined
  let post = async (body: Rpc): Promise<Answer> => {
    let res = await get(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...session ? { 'mcp-session-id': session } : {},
      },
      body: JSON.stringify(body),
    })
    let text = await res.text()
    let response
    try {
      response = JSON.parse(text)
    } catch { /* The text says what came back. */ }
    session = res.headers.get('mcp-session-id') ?? session
    return { request: body, status: res.status, response, text }
  }
  let open = async () => {
    opening ??= post(request(++n, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name, version: '1' },
    }))
    try {
      let a = await opening
      if (!a.response?.result) opening = undefined
      return a
    } catch (error) {
      opening = undefined
      throw error
    }
  }
  let send = async (method: string, params?: Record<string, unknown>) => {
    let opened = await open()
    if (!opened.response?.result) {
      return { ...opened, request: request(++n, method, params) }
    }
    return await post(request(++n, method, params))
  }
  return {
    next: () => n + 1,
    send,
    list: async <T>(method: string, key: string) => {
      let items: T[] = []
      let cursor: unknown
      for (;;) {
        let answer = await send(method, cursor ? { cursor } : undefined)
        let result = answer.response?.result
        items.push(...(result?.[key] ?? []) as T[])
        cursor = result?.nextCursor
        if (!cursor) return { items, answer }
      }
    },
  }
}
