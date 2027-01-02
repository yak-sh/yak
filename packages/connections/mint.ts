// How a service mints a narrower credential, as data (`integration.mint`), and
// what follows from it for every call: which calls answer with a credential,
// and which hosts a minted one may reach. Pure: ./minting.ts sends and keeps.
//
// A call that answers with a credential would hand it to whoever asked, so
// only `connection_mint` sends one, and what it answers goes to the vault.

import { parseUrl } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import type { Integration } from './integrations.ts'
import { MINTED, MINTING } from './identity.ts'

/** The words a mint may ask for: each with the value the service takes, or
 * the call that lists them and the dotted paths its answer is read by. */
export type Permissions = {
  /** each word, with what the service calls it */
  words?: Record<string, unknown>
  /** `METHOD url` of the call that lists them */
  list?: string
  /** where the rows are in that answer */
  rows?: string
  /** the field of a row that is the word */
  word?: string
  /** the field of a row the service is sent */
  value?: string
  /** the field of a row naming the kinds of resource it is for */
  scopes?: string
  /** what one is sent as, `$value` standing for its value */
  as?: unknown
  /** a token holds one permission, sent alone rather than in a list */
  one?: boolean
}

/** One way a service mints, as data. */
export type Way = {
  /** `METHOD url`, with `{account}` where the url names one */
  create: string
  /** `METHOD url` with `{id}`, and `{account}` where it names one */
  revoke: string
  permissions: Permissions
}

/** How an integration's service mints a token. */
export type Mint = Way & {
  /** what `create` is sent: `$name`, `$permissions`, `$resources` and
   * `$expires` stand for the request's own, and `{$scopes: …}` is a list with
   * one entry for each kind of resource the permissions are for */
  body: unknown
  /** what stands for the accounts: `{account}` alone, for a service whose
   * token reaches one, or a template for each kind of resource */
  resources: string | Record<string, unknown>
  /** the dotted path of the token in what `create` answers */
  value: string
  /** the dotted path of its id there */
  id: string
  /** how expiry is sent; none is a service whose tokens never expire */
  expires?: 'iso'
  /** the other calls that answer with a credential, or widen one already
   * minted, `METHOD url` with a `{slot}` for each segment that varies */
  withheld?: string[]
  /** other ways it mints, by name, each said where it differs */
  ways?: Record<string, Partial<Way>>
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** The value at a dotted path.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(at({ result: { id: 'a' } }, 'result.id'), 'a')
 * assertEquals(at({}, 'result.id'), undefined)
 * ```
 */
export let at = (v: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (v, k) => (v as Record<string, unknown> | null | undefined)?.[k],
    v,
  )

/** The way of minting named `name`, or the service's first. */
export let wayOf = (m: Mint, name?: string): Mint => {
  if (name == null) return m
  let way = m.ways?.[name]
  if (!way) throw new Error(`no way of minting is named ${name}`)
  return {
    ...m,
    ...way,
    permissions: { ...m.permissions, ...way.permissions },
  }
}

/** A string with its `{slot}`s filled.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(filled('/tokens/{id}', { id: 'a' }), '/tokens/a')
 * ```
 */
export let filled = (text: string, slots: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (all, k) => slots[k] ?? all)

/** A template with each `$slot` replaced by its value; a property whose slot
 * has none is left out.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   rendered({ name: '$name', until: '$expires' }, { $name: 'builds' }),
 *   { name: 'builds' },
 * )
 * ```
 */
export let rendered = (
  t: unknown,
  slots: Record<string, unknown>,
): unknown => {
  if (typeof t == 'string') return t.startsWith('$') ? slots[t] : t
  if (Array.isArray(t)) {
    return t.map((x) => rendered(x, slots)).filter((x) => x !== undefined)
  }
  if (!t || typeof t != 'object') return t
  let o = t as Record<string, unknown>
  if ('$scopes' in o) {
    return (slots.$scopes as Record<string, unknown>[]).map((s) =>
      rendered(o.$scopes, { ...slots, ...s })
    )
  }
  return Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, rendered(v, slots)] as const)
      .filter(([, v]) => v !== undefined),
  )
}

/** A call written `METHOD url`, its slots filled for an address. */
export let requested = (
  call: string,
  slots: Record<string, string> = {},
  body?: unknown,
): Request => {
  let [method, url] = call.split(' ')
  let safe = Object.fromEntries(
    Object.entries(slots).map(([k, v]) => [k, encodeURIComponent(v)]),
  )
  return new Request(filled(url, safe), {
    method,
    ...body === undefined ? {} : {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  })
}

/** Every call of an integration that answers with a credential. */
export let withheldOf = (i?: Pick<Integration, 'mint'>): string[] =>
  !i?.mint ? [] : [
    i.mint.create,
    ...Object.values(i.mint.ways ?? {}).flatMap((w) => w.create ?? []),
    ...i.mint.withheld ?? [],
  ]

// A path as the service may read it: decoded, its dots resolved and its empty
// segments gone, so another spelling of a withheld call is still that call.
// None where it cannot be decoded.
let segments = (path: string): string[] | undefined => {
  try {
    let out: string[] = []
    for (let s of decodeURIComponent(path).toLowerCase().split('/')) {
      if (s == '..') out.pop()
      else if (s && s != '.') out.push(s)
    }
    return out
  } catch {
    return undefined
  }
}

let isSlot = (s: string) => /^\{\w+\}$/.test(s)

type Asked = Pick<Request, 'method' | 'url' | 'headers'>

// Every method a service may take a request as: its own, and any it names in
// a header some services obey over it.
let methodsOf = (req: Asked): string[] =>
  [
    req.method,
    ...['x-http-method-override', 'x-http-method', 'x-method-override']
      .map((h) => req.headers.get(h)),
  ].flatMap((m) => m ? [m.trim().toUpperCase()] : [])

/** Whether a request is one of these calls (`METHOD url`, `{slot}` for one
 * segment), however its path is spelled. An address nothing can decode counts
 * as one, where any is on its host.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let calls = ['POST https://api.example/accounts/{account}/tokens']
 * let asks = (method: string, url: string) =>
 *   among(calls, new Request(url, { method }))
 * assertEquals(asks('POST', 'https://api.example/accounts/a/tokens'), true)
 * assertEquals(asks('POST', 'https://api.example/accounts/a//%74okens/'), true)
 * assertEquals(asks('GET', 'https://api.example/accounts/a/tokens'), false)
 * assertEquals(asks('POST', 'https://api.example/accounts/a/zones'), false)
 * ```
 */
export let among = (
  calls: readonly string[],
  req: Asked,
): boolean => {
  if (!calls.length) return false
  let url = new URL(req.url)
  let path = segments(url.pathname)
  let methods = methodsOf(req)
  return calls.some((call) => {
    let [method, address] = call.split(' ')
    let to = new URL(address)
    if (to.host != url.host) return false
    if (!path) return true
    // The URL parser encodes a slot's braces; decoding gives them back.
    let want = segments(to.pathname)!
    return methods.includes(method) && want.length == path.length &&
      want.every((s, n) => isSlot(s) || s == path![n])
  })
}

// A call as its method, host and path, segment by segment as written: only the
// percent-encoding is read, so another spelling of a path is another path.
type Shape = { method: string; host: string; path: string[] }
let shape = (method: string, address: string): Shape | undefined => {
  try {
    let { host, pathname } = new URL(address)
    return { method, host, path: pathname.split('/').map(decodeURIComponent) }
  } catch {
    return undefined
  }
}
let shapeOf = (call: string) => {
  let [method, address] = call.split(' ')
  return shape(method, address)
}

// What one slot may hold: a segment no service reads as more than one.
let fills = (s: string) => !!s && s != '.' && s != '..' && !/[/\\]/.test(s)

let covers = (wide: Shape | undefined, one: Shape | undefined): boolean =>
  !!wide && !!one && wide.method == one.method && wide.host == one.host &&
  wide.path.length == one.path.length &&
  wide.path.every((s, n) => isSlot(s) ? fills(one.path[n]) : s == one.path[n])

/** Whether a call written `METHOD url` is one of `calls`, or a narrower form
 * of one: a word where that has a `{slot}`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let calls = ['GET https://api.example/zones/{zone}/dns']
 * assertEquals(narrows(calls, 'GET https://api.example/zones/z1/dns'), true)
 * assertEquals(narrows(calls, 'GET https://api.example/zones/z1/{any}'), false)
 * ```
 */
export let narrows = (calls: readonly string[], call: string): boolean =>
  calls.some((wide) => covers(shapeOf(wide), shapeOf(call)))

/** Whether a request is one of the calls a connection is limited to. The
 * opposite of `among` in doubt: a path spelled any other way than the call's,
 * one nothing can decode, or a second method in a header is not permitted.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let calls = ['GET https://api.example/zones/{zone}']
 * let asks = (method: string, url: string, headers = {}) =>
 *   permitted(calls, new Request(url, { method, headers }))
 * assertEquals(asks('GET', 'https://api.example/zones/z1?page=2'), true)
 * assertEquals(asks('DELETE', 'https://api.example/zones/z1'), false)
 * assertEquals(asks('GET', 'https://api.example/zones/z1/keys'), false)
 * assertEquals(asks('GET', 'https://api.example/zones/z1%2Fkeys'), false)
 * assertEquals(asks('GET', 'https://api.example/keys/..%2Fzones/z1'), false)
 * assertEquals(
 *   asks('GET', 'https://api.example/zones/z1', { 'x-http-method': 'PUT' }),
 *   false,
 * )
 * ```
 */
export let permitted = (calls: readonly string[], req: Asked): boolean =>
  methodsOf(req).every((method) =>
    calls.some((call) => covers(shapeOf(call), shape(method, req.url)))
  )

/** Whether a request to an integration's host only reads there: a GET or HEAD,
 * or one of the calls its `api.reads` lists (`*` for one segment), at any of
 * its hosts.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let i = { api: { base: 'https://api.example/v1', reads: ['POST /quotes/'] } }
 * let asks = (method: string, url: string, headers = {}) =>
 *   onlyReads(i, new Request(url, { method, headers }))
 * assertEquals(asks('GET', 'https://api.example/v1/jobs/'), true)
 * assertEquals(asks('POST', 'https://api.example/v1/quotes/'), true)
 * assertEquals(asks('POST', 'https://api.example/v1/jobs/'), false)
 * assertEquals(
 *   asks('GET', 'https://api.example/v1/jobs/', { 'x-http-method': 'POST' }),
 *   false,
 * )
 * ```
 */
export let onlyReads = (
  i: Pick<Integration, 'api'> | undefined,
  req: Asked,
): boolean => {
  let { origin } = new URL(req.url)
  let base = parseUrl(i?.api?.base ?? '')?.pathname.replace(/\/$/, '') ?? ''
  let calls = (i?.api?.reads ?? []).map((read) => {
    let [method, path] = read.split(' ')
    let slotted = path.split('/').map((s) => s == '*' ? '{any}' : s).join('/')
    return `${method} ${origin}${base}${slotted}`
  })
  return methodsOf(req).every((method) =>
    method == 'GET' || method == 'HEAD' ||
    calls.some((call) => covers(shapeOf(call), shape(method, req.url)))
  )
}

/** The hosts a connection's credential may be sent to: its integration's, or
 * for a minted one those of them it was minted for. */
export let hostsOf = (
  i: Pick<Integration, 'hosts'> | undefined,
  b: Bundle | undefined,
): string[] => {
  let all = i?.hosts ?? []
  if (!b?.[MINTED]) return all
  let own = comp(b, MINTED).hosts
  return Array.isArray(own) ? all.filter((h) => own.includes(h)) : []
}

/** Why nothing is sent through a connection now, or none: its owner asked to
 * approve each send, and nothing asks them yet (T-3878). */
export let waits = (b: Bundle | undefined): string | undefined =>
  comp(b, MINTING).tap
    ? 'its owner approves each send through it, and approving is not ' +
      'available yet'
    : undefined

/** What a caller sending a withheld call is told. */
export let WITHHELD: string =
  'that call answers with a credential, which only connection_mint sends: ' +
  'it keeps the new one in the vault'

/** What a caller sending a call outside a connection's limits is told. */
export let outside = (calls: readonly string[]): string =>
  'its owner limited this connection to ' +
  (calls.join(', ') || 'calls the vault no longer holds')
