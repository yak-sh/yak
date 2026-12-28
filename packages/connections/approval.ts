// Which calls of a service's plain API wait for a person's yes, as data on the
// integration. An API that spends its account's money names the calls that
// spend nothing (`free`), and every other call waits: a service adds calls,
// and makes things running unless told otherwise, so what is not known to be
// free is not. The calls of an MCP server's tools are ./spends.ts.
import { toolCheck } from '@yaks/vocab/tools'
import { permitted } from './mint.ts'

/** A call that spends nothing: `METHOD url`, a `{slot}` for each segment that
 * varies, and the JSON Schema its body meets. With no `body`, the call has
 * nothing in its body to check. */
export type Free = { call: string; body?: Record<string, unknown> }

/** What waits for a yes at an integration's hosts: every call but the `free`
 * ones. `say` is what such a call does, in the words its person approves, and
 * `how` tells an agent what it may do without asking. */
export type Approval = { say: string; how?: string; free: Free[] }

type Asked = Pick<Request, 'method' | 'url' | 'headers'>

// A body as the one value every reader takes it for. A key written twice, or
// JSON sent as another type or encoded, could be read there as another call,
// so only what JSON.stringify writes is read here.
let plain = (req: Asked, body: string): unknown => {
  if (
    !/^application\/json\b/i.test(req.headers.get('content-type') ?? '') ||
    req.headers.has('content-encoding')
  ) return undefined
  try {
    let value = JSON.parse(body)
    return JSON.stringify(value) == body ? value : undefined
  } catch {
    return undefined
  }
}

/** Whether a call is one of the `free` ones.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { spendsNothing } from './approval.ts'
 * let free = [
 *   { call: 'GET https://ads.example/{account}' },
 *   {
 *     call: 'POST https://ads.example/{account}',
 *     body: { properties: { status: { const: 'PAUSED' } }, required: ['status'] },
 *   },
 * ]
 * let post = (body: string) =>
 *   spendsNothing(free, new Request('https://ads.example/a1', {
 *     method: 'POST',
 *     headers: { 'content-type': 'application/json' },
 *     body,
 *   }), body)
 * equal(spendsNothing(free, new Request('https://ads.example/a1'), ''), true)
 * equal(post('{"status":"PAUSED"}'), true)
 * equal(post('{"status":"ENABLED"}'), false)
 * equal(post('{"status":"ENABLED","status":"PAUSED"}'), false)
 * ``` */
export let spendsNothing = (
  free: readonly Free[],
  req: Asked,
  body: string,
): boolean =>
  // A query can carry what the service reads as part of the call.
  !new URL(req.url).search && free.some((one) => {
    if (!permitted([one.call], req)) return false
    if (!one.body) return !body
    let value = plain(req, body)
    return value !== undefined && !toolCheck(one.body)(value).length
  })

/** What a caller with no yes in hand is told of a call that waits for one. */
export let unapproved = (rule: Approval): string =>
  `${rule.say}. That waits for the yes of the person who connected the ` +
  "account: ask the space's Operator to make this call with api_call, and " +
  `it asks them.${rule.how ? ` ${rule.how}` : ''}`

/** The longest call a person is asked to approve, in characters: they read
 * the whole of what is sent. */
export let READABLE = 1_000

/** What a person is asked to approve: what the call does, and the call as it
 * is sent. None where it is too long for them to read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { put } from './approval.ts'
 * let rule = { say: 'Start an ad', free: [] }
 * let ask = new Request('https://ads.example/a1', { method: 'POST' })
 * equal(put(rule, ask, '{"on":1}'), 'Start an ad: POST /a1 {"on":1}')
 * equal(put(rule, ask, 'x'.repeat(2000)), undefined)
 * ``` */
export let put = (
  rule: Approval,
  req: Asked,
  body: string,
): string | undefined => {
  let { pathname, search } = new URL(req.url)
  let call = `${req.method} ${pathname}${search}${body ? ` ${body}` : ''}`
  return call.length > READABLE ? undefined : `${rule.say}: ${call}`
}
