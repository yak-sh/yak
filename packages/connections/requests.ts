// A connection as a source of tools: `connection:<connection>` offers one
// command, `request`, which sends an HTTPS request through the connection
// (`call`), its credential added on the way. So it reaches only the hosts its
// integration names, and its answer is the service's, never the credential.
//
// Who may send through which connection is the host's to say (`owners`): the
// person's own, the space's for its owner, an app's grants. A connection that
// is an MCP server's credential, or an app service's, is a source of its own
// kind already. A shared chat bot is read through its platform within the
// servers it serves. A workspace's own OAuth grant can be called here.

import { parseUrl } from '@yaks/fp'
import { line } from '@yaks/query'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { type Ctx, sending } from './connections.ts'
import { CONNECTION, LIMITED } from './identity.ts'
import { holds } from './answers.ts'
import { hostsOf } from './mint.ts'
import {
  approvalAt,
  type Integration,
  known,
  type Read,
  waitsAt,
} from './integrations.ts'
import { put } from './approval.ts'

/** One command a source offers, as a pool of tools lists it. */
export type SourceCommand = {
  /** its source's address: `connection:<connection>` */
  at: string
  name: string
  title: string
  description: string
  readOnly: boolean
  /** its arguments, as JSON Schema */
  input: Record<string, unknown>
}

/** A request's answer: the service's status, headers and body as text. */
export type Answer = {
  status: number
  headers: Record<string, string>
  body: string
}

let REQUEST = 'request'

let INPUT = {
  type: 'object',
  properties: {
    method: { type: 'string', description: 'The HTTP method; GET if omitted.' },
    url: {
      type: 'string',
      description: 'The https URL, on one of the hosts the connection names.',
    },
    headers: {
      type: 'object',
      additionalProperties: { type: 'string' },
      description: 'Request headers. The credential is added on the way.',
    },
    body: {
      description:
        'The request body: text as it is, or JSON, sent with content-type application/json.',
    },
  },
  required: ['url'],
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

let addressOf = (eid: Eid) => `connection:${eid}`

/** Whether a service can be called through a connection its owner holds. */
export let requestable = (i: Integration | undefined): i is Integration =>
  !!i && !i.name.startsWith('mcp:') && !i.service &&
  (!i.chat || !!i.chat_grant) &&
  i.hosts.length > 0

// A connected source held by one of `owners`, with its integration, or why
// it cannot be sent through. Whose it is comes first, so a connection of
// somebody else's says nothing more of itself. One its service refused is
// still sent through: a refusal may be for one call's scope alone, and only
// a call that works clears the mark.
let usable = async (
  read: Read,
  b: Bundle | undefined,
  owners: Eid[],
): Promise<Integration | string> => {
  if (!b) return 'no connection has that id'
  let c = comp(b, CONNECTION)
  if (!owners.includes(String(c.owner))) {
    return 'it belongs to neither you nor a space you own'
  }
  if (!holds(b)) {
    return "it holds no credential yet: connect it on its space's " +
      'connections page'
  }
  if (typeof c.integration != 'string') return 'it names no integration'
  if (c.integration.startsWith('mcp:')) {
    return "it is an MCP server's sign-in: commands with app mcp: lists its " +
      'tools'
  }
  let i = await known(read, c.integration)
  if (!i) return `its integration ${c.integration} is gone`
  if (i.service) {
    return `it is an app service's: its commands are at service:${i.service.app}`
  }
  let title = i.title || i.name
  return requestable(i)
    ? i
    : `${title} is not called through a connection's request`
}

let offered = async (read: Read, b: Bundle, owners: Eid[]) => {
  let i = await usable(read, b, owners)
  return typeof i == 'string' ? undefined : i
}

/** The integration of the connection at `at` (`connection:<eid>`) that one of
 * `owners` may send through, refused with why not and where to look. */
export let sendable = async (
  read: Read,
  at: string,
  owners: Eid[],
): Promise<Integration> => {
  let eid = at.slice('connection:'.length)
  let [b] = eid ? await read(line`.entity.eid=${eid}&.${CONNECTION}&*`) : []
  let i = await usable(read, b, owners)
  if (typeof i != 'string') return i
  throw new CallError(
    'access',
    `${at} is not a connection you can use: ${i}. commands with app ` +
      'connection: lists the ones you can',
  )
}

let described = (b: Bundle, i: Integration): SourceCommand => {
  let title = i.title || i.name
  let account = comp(b, CONNECTION).account
  let { calls } = comp(b, LIMITED) as { calls?: string[] }
  return {
    at: addressOf(b.entity.eid),
    name: REQUEST,
    title: `${title}: request`,
    description: `Send an HTTPS request through the ${title} connection${
      account ? ` of ${account}` : ''
    }, its credential added on the way. It reaches ${
      hostsOf(i, b).join(', ')
    } and no other host.${
      calls ? ` It is limited to these calls: ${calls.join(', ')}.` : ''
    }`,
    readOnly: false,
    input: INPUT,
  }
}

/** The `request` command of each connection `owners` hold, or of the ones
 * among `only`. */
export let requests = async (
  read: Read,
  owners: Eid[],
  only?: Eid[],
): Promise<SourceCommand[]> => {
  if (!owners.length || only?.length === 0) return []
  let held = await read(
    only
      ? line`.entity.eid=${only}&.${CONNECTION}&*`
      : line`.${CONNECTION}.owner=${owners}&.secret.value&*`,
  )
  let found = await Promise.all(held.map((b) => offered(read, b, owners)))
  return held.flatMap((b, n) => found[n] ? [described(b, found[n]!)] : [])
}

let object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

// The request the arguments say, refused where they say none.
let methodOf = (i: Integration, url: string) => {
  if (!i.api?.reads?.length) return 'GET'
  let base = new URL(i.api.base)
  let at = parseUrl(url)
  let prefix = base.pathname.replace(/\/$/, '')
  if (at?.origin != base.origin || !at.pathname.startsWith(prefix + '/')) {
    return 'GET'
  }
  let path = at.pathname.slice(prefix.length)
  return i.api.reads.find((r) => r.endsWith(' ' + path))?.split(' ')[0] ??
    'GET'
}

let asked = (i: Integration, args: Record<string, unknown>): Request => {
  if (typeof args.url != 'string') {
    throw new CallError('arguments', 'request needs a url')
  }
  let method = typeof args.method == 'string'
    ? args.method.toUpperCase()
    : methodOf(i, args.url)
  if (args.headers != null && !object(args.headers)) {
    throw new CallError('arguments', 'headers is an object of strings')
  }
  let entries = Object.entries(args.headers ?? {})
  let headers = new Headers(
    entries.map<[string, string]>(([k, v]) => [k, String(v)]),
  )
  let body = args.body == null
    ? undefined
    : typeof args.body == 'string'
    ? args.body
    : JSON.stringify(args.body)
  if (
    body != null && typeof args.body != 'string' && !headers.has('content-type')
  ) {
    headers.set('content-type', 'application/json')
  }
  try {
    return new Request(args.url, { method, headers, body })
  } catch (e) {
    throw new CallError('arguments', `request: ${(e as Error).message}`)
  }
}

/** What a request through a connection waits for before it may be sent: what
 * it does, as its person approves it, and who that is, the one who connected
 * the account. Nothing for one that is sent as it is asked. */
export let awaits = async (
  c: Ctx,
  a: { at: string; owners: Eid[]; args: Record<string, unknown> },
): Promise<{ say: string; by: string } | undefined> => {
  let { url } = a.args
  if (typeof url != 'string' || !parseUrl(url) || !approvalAt(url)) return
  let i = await sendable(c.graph.read, a.at, a.owners)
  let req = asked(i, a.args)
  let body = await req.clone().text()
  let rule = waitsAt(req, body)
  if (!rule) return undefined
  let title = i.title || i.name
  let [b] = await c.graph.read(
    line`.entity.eid=${a.at.slice('connection:'.length)}&.${CONNECTION}&*`,
  )
  let by = comp(b, CONNECTION).approver
  if (!by) {
    throw new CallError(
      'access',
      `${title} does not say who connected it, and only they can approve ` +
        'this call: they connect it again, which records it',
    )
  }
  let say = put(rule, req, body)
  if (!say) {
    throw new CallError(
      'arguments',
      'This call waits for a yes and is too long for a person to read. Draft ' +
        `first, then send what starts it alone. ${rule.how ?? ''}`,
    )
  }
  return { say, by: String(by) }
}

/** Run a connection's command for a caller that may send through what
 * `owners` hold: the request, sent through `call`. `approved` is for a host
 * that has the yes `awaits` names. */
export let request = async (
  c: Ctx,
  a: {
    at: string
    owners: Eid[]
    name: string
    args: Record<string, unknown>
    approved?: boolean
  },
): Promise<{ text: string; value: Answer }> => {
  let eid = a.at.slice('connection:'.length)
  let i = await sendable(c.graph.read, a.at, a.owners)
  if (a.name != REQUEST) {
    throw new CallError(
      'missing',
      `${i.title || i.name} has one command, request`,
    )
  }
  let res = await sending(c, eid, asked(i, a.args), {
    approved: a.approved,
  })
  let headers = Object.fromEntries(
    [...res.headers].filter(([k]) => k != 'set-cookie'),
  )
  return {
    text: '',
    value: { status: res.status, headers, body: await res.text() },
  }
}
