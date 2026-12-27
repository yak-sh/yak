// Access to a machine's HTTP listener. Only its transport can identify a local
// caller; an HTTP Host, forwarded header or session id cannot authorize one.
import type { Incoming } from './deno.ts'
import type { Handler } from './route.ts'

let loopback = (host: string) => {
  if (host == '::1' || host == '0:0:0:0:0:0:0:1') return true
  let ip = host.replace(/^::ffff:/i, '').split('.')
  return ip.length == 4 && ip[0] == '127' &&
    ip.every((n) => /^\d{1,3}$/.test(n) && Number(n) <= 255)
}

// Inspect every byte of the expected credential, including on a mismatch.
let matches = (expected: string, supplied: string) => {
  let enc = new TextEncoder()
  let a = enc.encode(expected), b = enc.encode(supplied)
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ (b[i] ?? 0)
  return diff == 0
}

// A name public DNS could answer for, so one a stranger's page can point at
// this machine (DNS rebinding). An address, a name with no dot (`localhost`,
// the tunnel's `machine`) and anything under `.localhost` are not.
let rebindable = (name: string) =>
  name.includes('.') && !/^[\d.]+$/.test(name) && !name.startsWith('[') &&
  !name.endsWith('.localhost')

let safe = ['GET', 'HEAD', 'OPTIONS']

/** Why a browser may have sent this for a page that is not this server's, or
 * undefined where none did. A request asked for by a public name must name one
 * of `hosts`; a write or a socket must come from a page at the address it asks
 * for. A program sends no `Origin` and passes. Reads pass from anywhere, since
 * a browser keeps their answers from the page that asked.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { foreign } from './access.ts'
 *
 * let post = (url: string, origin?: string) =>
 *   new Request(url, { method: 'POST', headers: origin ? { origin } : {} })
 * equal(foreign(post('http://localhost:5173/mcp')), undefined)
 * equal(
 *   foreign(post('http://localhost:5173/mcp', 'https://evil.example')),
 *   'https://evil.example is not a page of this server',
 * )
 * equal(
 *   foreign(post('http://box.example/mcp', 'https://box.example'), ['box.example']),
 *   undefined,
 * )
 * ```
 */
export let foreign = (
  request: Request,
  hosts: string[] = [],
): string | undefined => {
  let { host, hostname } = new URL(request.url)
  if (rebindable(hostname) && !hosts.includes(hostname)) {
    return `this server does not answer as ${hostname}; ` +
      "name it in @yaks/api's `hosts` if it should"
  }
  let socket = request.headers.get('upgrade')?.toLowerCase() == 'websocket'
  if (safe.includes(request.method) && !socket) return
  let origin = request.headers.get('origin')
  // A page served with `no-referrer` says `Origin: null` of its own requests.
  if (
    origin == null || request.headers.get('sec-fetch-site') == 'same-origin'
  ) return
  if (URL.parse(origin)?.host != host) {
    return `${origin} is not a page of this server`
  }
}

/** Admit a bearer token, read afresh for each request that offers one, or a
 * loopback peer whose request no other site's page sent ({@link foreign}).
 * Missing transport information fails closed, including when HTTP headers
 * claim the request is local. This wraps every route before dispatch. */
export let secured = (
  handler: Handler,
  token: () => unknown,
  hosts: () => string[] | undefined = () => undefined,
): Incoming =>
(request, peer) => {
  let supplied = /^Bearer ([^\s]+)$/i.exec(
    request.headers.get('authorization') ?? '',
  )?.[1]
  let expected = supplied && token()
  if (
    supplied && typeof expected == 'string' && expected.length &&
    matches(expected, supplied)
  ) return handler(request)
  let from = peer?.remoteAddr
  // Whoever reaches a Unix socket was let in by the directory it is in.
  if (from && !('hostname' in from)) return handler(request)
  if (from && loopback(from.hostname)) {
    let why = foreign(request, hosts())
    return why ? new Response(why, { status: 403 }) : handler(request)
  }
  return new Response('a bearer credential is required for remote access', {
    status: 401,
    headers: { 'www-authenticate': 'Bearer' },
  })
}
