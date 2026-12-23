// The door in front of a server whose callers sign in: who is asking, what a
// caller who has not signed in may have, and the challenge everyone else is
// answered with. What is behind it is the host's to build per caller, most
// often with `mcp` (./mount.ts).
//
// Mixed auth is a whole list and a refusal. A signed-out caller is listed every
// tool with its `securitySchemes`, may call the ones declaring `noauth`, and
// meets the challenge on any other, which is what a client draws its sign-in
// from. A tool that does not exist meets the same challenge, so nothing here
// says what a signed-in caller would find.

import type { Handler } from '@yaks/api'
import { bounded } from './body.ts'
import { CallError, REFUSAL_CODE, REFUSAL_COMMANDS } from '@yaks/tools/errors'
import { refuse } from '@yaks/tools/arguments'
import type { Request as Rpc } from './protocol.ts'
import type { Security } from './server.ts'

/** Who a request is from. `tried` says a credential was offered at all: one
 * that does not verify is refused, never served as nobody. */
export type Asking<Caller> = { who: Caller | null; tried: boolean }

/** What a caller who has not signed in is served. */
export type Open = {
  /** whether this request may be served signed out (default: every one) */
  mixed?: (request: Request) => boolean
  /** what a tool declares about signing in; it is open where that includes
   * `noauth` */
  security: (tool: { name: string }) => Security[] | undefined
  /** asked before a call is served, and throws a `CallError` to refuse it: a
   * host's limit on callers it cannot name */
  admit?: (rpc: Rpc, request: Request) => unknown
  /** a result the host has in its own words, such as `initialize` or a public
   * page; nothing for a method it does not answer */
  answer?: (rpc: Rpc, request: Request) => unknown
  /** `tools/list`, or a call to an open tool */
  serve: (rpc: Rpc, request: Request) => Promise<Response>
}

/** How a {@link door} is built. */
export type DoorOptions<Caller> = {
  /** who is asking, handed the message where one was read */
  authenticate: (
    request: Request,
    message?: unknown,
  ) => Promise<Asking<Caller>>
  /** the 401 whose `WWW-Authenticate` says where to sign in */
  unauthorized: (request: Request) => Response
  /** the same in a sentence, for a refused call's own text */
  says: string
  /** a request from a caller who signed in */
  serve: (who: Caller, rpc: Rpc, request: Request) => Promise<Response>
  /** a caller's `GET`: the stream they hold open. Without it a `GET` is 405. */
  stream?: (who: Caller, request: Request) => Response | Promise<Response>
  /** what a caller who has not signed in is served; nothing without it */
  open?: Open
}

let object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v == 'object' && !Array.isArray(v)

let fault = (status: number, code: number, message: string) =>
  Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, {
    status,
  })

/** A refusal said as the refused tool's own answer, for a call turned away
 * before a server saw it. */
export let erred = (id: unknown, err: unknown): Response =>
  Response.json({
    jsonrpc: '2.0',
    id,
    result: {
      content: [{
        type: 'text',
        text: err instanceof Error ? err.message : String(err),
      }],
      isError: true,
      ...(err instanceof CallError
        ? {
          _meta: {
            [REFUSAL_CODE]: err.code,
            ...(err.commands ? { [REFUSAL_COMMANDS]: err.commands } : {}),
          },
        }
        : {}),
    },
  })

/** `request` carrying `rpc` as its body, for a server given a message the host
 * has already read. */
export let carrying = (request: Request, rpc: Rpc): Request =>
  new Request(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(rpc),
  })

// The challenge, said twice: in the header an MCP client follows into the
// OAuth flow, and in the result's `_meta`, which ChatGPT draws its sign-in
// button from (developers.openai.com/plugins/build/auth).
let challenged = (id: unknown, denied: Response, says: string) => {
  let said = denied.headers.get('www-authenticate') ?? ''
  return Response.json({
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: says }],
      _meta: {
        'mcp/www_authenticate': [
          `${said}, error="invalid_token", error_description="${says}"`,
        ],
      },
      isError: true,
    },
  }, { status: 401, headers: { 'www-authenticate': said } })
}

/** What is wrong with how a call's arguments were sent, or nothing: they are
 * an object of its named parameters, or absent. A refusal for {@link erred}. */
export let misread = (rpc: Rpc): CallError | undefined => {
  let args = rpc.method == 'tools/call' ? rpc.params?.arguments : undefined
  return args == null || object(args) ? undefined : refuse(
    'arguments',
    `${rpc.params?.name}: arguments must be an object of named parameters, ` +
      `not ${Array.isArray(args) ? 'a list' : `a ${typeof args}`}`,
  )
}

/**
 * The HTTP handler in front of a server whose callers sign in. A `POST` is one
 * JSON-RPC message and a `GET` the caller's stream. A caller who has not signed
 * in is served {@link DoorOptions.open}, by what each tool declares, and is
 * otherwise answered with the challenge.
 */
export let door = <Caller>(opts: DoorOptions<Caller>): Handler => {
  let { open, says } = opts

  let stranger = async (rpc: Rpc, request: Request, open: Open) => {
    let name = rpc.method == 'tools/call' ? String(rpc.params?.name ?? '') : ''
    try {
      if (rpc.method == 'tools/call') await open.admit?.(rpc, request)
    } catch (err) {
      if (err instanceof CallError) return erred(rpc.id, err)
      throw err
    }
    let result = await open.answer?.(rpc, request)
    if (result != null) {
      return Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    }
    let free = rpc.method == 'tools/list' ||
      !!name && !!open.security({ name })?.some((s) => s.type == 'noauth')
    if (!free) return challenged(rpc.id, opts.unauthorized(request), says)
    let wrong = misread(rpc)
    return wrong ? erred(rpc.id, wrong) : await open.serve(rpc, request)
  }

  return async (request) => {
    let getting = request.method == 'GET' && opts.stream
    if (request.method != 'POST' && !getting) {
      return Response.json({ error: { code: 'method_not_allowed' } }, {
        status: 405,
      })
    }
    let body: unknown
    let unread = false
    let tooLarge = false
    if (!getting) {
      try {
        let read = await bounded(request)
        if (read.tooLarge) tooLarge = true
        else body = JSON.parse(read.text)
      } catch {
        unread = true
      }
    }
    let { who, tried } = await opts.authenticate(request, body)
    let mixed = !!open && (open.mixed?.(request) ?? true)
    let denied = () => opts.unauthorized(request)
    if (!who && (tried || !mixed)) return denied()
    if (getting) return who ? await getting(who, request) : denied()
    // A body that is no request at all is a refusal every caller gets, which
    // for one who has not signed in is the challenge.
    if (tooLarge) {
      return who ? fault(413, -32000, 'Payload Too Large') : denied()
    }
    if (unread) return who ? fault(200, -32700, 'parse error') : denied()
    if (Array.isArray(body)) {
      return who
        ? Response.json({ error: { code: 'no_batches' } }, { status: 400 })
        : denied()
    }
    if (object(body) && body.id == null) {
      return new Response(null, { status: 202 }) // a notification
    }
    if (!object(body) || typeof body.method != 'string') {
      return who ? fault(400, -32600, 'not a JSON-RPC request') : denied()
    }
    let rpc = body as Rpc
    return who
      ? await opts.serve(who, rpc, request)
      : await stranger(rpc, request, open!)
  }
}
