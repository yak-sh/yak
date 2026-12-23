// The app's native model and media recovery endpoints. A host supplies its
// verified caller, trusted app store and metered provider for this request.
import type { Route } from '@yaks/api/routed'
import type { Door } from '@yaks/durable-object/door'
import { edits, mode, writes } from '@yaks/member'
import {
  confirmed,
  type Listed,
  ModelError,
  type Native,
  type Price,
} from '@yaks/model'
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { type Line, line } from '@yaks/query'
import type { VocabDoc } from '@yaks/vocab'
import { caught } from '@yaks/workerd/defects'
import { visitorKey } from '@yaks/workerd/rate'
import type { Who } from './caller.ts'
import type { App, Space } from './directory-types.ts'
import { KERNEL, metaOf } from './meta.ts'
import type { Options } from './lent.ts'

export type Access = {
  app: App
  who: Who
  refuse: () => Promise<Response>
  json: (status: number, code: string, message?: string) => Response
  store: () => Door
}

export type Asked = Access & {
  req: Request
  space: Space
  recovery: (body: string) => Promise<Response>
  model: (
    rows: ReturnType<typeof modelRows>,
    visitor?: string,
  ) => Promise<Native>
}

let modelRows = (graph: {
  read(query: Line): Bundle[] | Promise<Bundle[]>
  apply(bundles: Bundle[]): unknown
}) => ({
  price: async (name: string) => {
    let [row] = await graph.read(
      line`.entity.eid=${identityEid('model', [name])}&?price`,
    )
    return row?.price as Price | undefined
  },
  answered: async (provider: string, name: string, info: Listed) => {
    await graph.apply(
      confirmed(identityEid('provider', [provider]), name, info),
    )
  },
})

let STATUS: Record<string, number> = {
  limit: 429,
  busy: 503,
  model: 400,
  bad_request: 400,
  unbound: 503,
  space_full: 413,
}

// What the door is posted: the model's name and its input, as its provider's
// own door takes them.
let posted = (
  body: string,
): { model: string; input: object; session_id?: string } | null => {
  try {
    let { model, input, session_id } = JSON.parse(body)
    return typeof model == 'string' && input && typeof input == 'object'
      ? {
        model,
        input,
        ...typeof session_id == 'string' && session_id ? { session_id } : {},
      }
      : null
  } catch {
    return null
  }
}

/** How `./api/ai/run` answers a call that threw: the status, code and message
 * for a refusal that is the caller's or the account's to hear, or nothing for
 * a failure that is ours (a break, answered 502). An input the model refuses
 * (`bad_request`) is 400, theirs to correct. */
export let refusal = (e: unknown): [number, string, string] | null =>
  e instanceof ModelError ? [STATUS[e.code] ?? 502, e.code, e.message] : null

/** Native model calls share the same access floor as the app's speech doors. */
export let modelAccess = async (
  { app, who, refuse, json, store }: Access,
): Promise<Response | null> => {
  if (!edits(mode(app.access), who.role)) return refuse()
  if (!writes(who.role)) {
    let manifest = await store().consume(
      '/vocab',
      (r) => r.json() as Promise<VocabDoc>,
    )
    if (manifest.models != 'open') {
      return who.person
        ? json(
          403,
          'not_a_member',
          "only this app's members may ask its models — its owner can make " +
            'you an editor',
        )
        : refuse()
    }
  }
  return null
}

let run = async (asked: Asked): Promise<Response> => {
  let { req, space, app, who, json } = asked
  if (req.method != 'POST') return json(405, 'method_not_allowed')
  let denied = await modelAccess(asked)
  if (denied) return denied
  let input = posted(await req.text())
  if (!input) {
    return json(
      400,
      'bad_request',
      'post {"model": "<name>", "input": {…}}: the model, and what it is ' +
        'asked as its provider takes it',
    )
  }
  let conversation = req.headers.get('x-session-affinity') || input.session_id
  let graph = metaOf(asked.store(), KERNEL)
  try {
    let model = await asked.model(
      modelRows({
        read: (query) => graph.query(query, { trusted: true }),
        apply: graph.apply,
      }),
      writes(who.role) ? undefined : visitorKey(who, req),
    )
    let answer = await model.run(
      input.model,
      input.input,
      conversation
        ? { extraHeaders: { 'x-session-affinity': conversation } }
        : undefined,
    )
    return answer instanceof Response ? answer : Response.json(answer)
  } catch (e) {
    let no = refusal(e)
    if (no) return json(...no)
    let why = e instanceof Error ? e.message : String(e)
    caught(e, {
      request: 'POST /api/ai/run',
      model: input.model,
      space: space.slug,
      app: app.slug,
    })
    return json(502, 'model_failed', `${input.model} did not answer: ${why}`)
  }
}

// Only editors can ask; the body names one original ask, never a prompt or URL.
let recover = async (
  { req, who, app, json, refuse, recovery }: Asked,
): Promise<Response> => {
  if (!writes(who.role)) return refuse()
  if (!app.store) return json(503, 'unbound')
  if (req.method != 'POST') return json(405, 'method_not_allowed')
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json(400, 'bad_request')
  }
  if (
    !body || typeof body != 'object' || Object.keys(body).length != 1 ||
    !('call' in body) || typeof body.call != 'string'
  ) {
    return json(400, 'bad_request')
  }
  return recovery(JSON.stringify(body))
}

/** Mount the model endpoints after the host has authenticated the caller. */
export let routes = (_host: unknown, { store }: Options): Route[] => {
  let ask = store.modelRequest
  if (!ask) return []
  return [
    {
      method: '*',
      path: '/api/ai/run',
      handle: async (req) => run(await ask(req)),
    },
    {
      method: '*',
      path: '/api/ai/recover',
      handle: async (req) => recover(await ask(req)),
    },
  ]
}

/** Dispatch the same routes when an app is mounted below a gateway prefix. */
export let modelDoor = (path: string, asked: Asked): Promise<Response> | null =>
  path == '/ai/run' ? run(asked) : path == '/ai/recover' ? recover(asked) : null
