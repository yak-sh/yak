// The app's native model and media recovery endpoints. A host says who is
// asking, and lends the app's graph and a metered provider for this request.
import type { Route } from '@yaks/api/routed'
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { type Line, line } from '@yaks/query'
import {
  confirmed,
  type Listed,
  ModelError,
  type Native,
  type Price,
} from './mod.ts'

/** What a host knows of one caller at an app. */
export type Access = {
  /** the app's access mode lets this caller use it (@yaks/member `edits`) */
  admitted: boolean
  /** the caller writes the app, so is no visitor */
  writer: boolean
  /** somebody signed in, who is told why rather than refused as a stranger */
  signedIn: boolean
  /** the app's deployed manifest, its `vocab.json` */
  manifest: () => Promise<{ models?: unknown }>
  refuse: () => Promise<Response>
  json: (status: number, code: string, message?: string) => Response
}

/** The app's graph, as a call's price and offering are read and written. */
export type Rows = {
  read(query: Line): Bundle[] | Promise<Bundle[]>
  apply(bundles: Bundle[]): unknown
}

export type Asked = Access & {
  req: Request
  /** the space and app, by slug, as a failure names them */
  at: { space: string; app: string }
  /** whether the app has a store to recover from */
  bound: boolean
  recovery: (body: string) => Promise<Response>
  rows: () => Rows
  model: (rows: ReturnType<typeof modelRows>) => Promise<Native>
  /** hear a failure that is ours */
  failed: (error: unknown, tags: Record<string, string>) => void
}

/** The option these routes are bound with. */
export type Options = {
  store: { modelRequest?: (request: Request) => Promise<Asked> }
}

let modelRows = (graph: Rows) => ({
  price: async (name: string): Promise<Price | undefined> => {
    let [row] = await graph.read(
      line`.entity.eid=${identityEid('model', [name])}&?price`,
    )
    return row?.price as Price | undefined
  },
  answered: async (
    provider: string,
    name: string,
    info: Listed,
  ): Promise<void> => {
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
  { admitted, writer, signedIn, manifest, refuse, json }: Access,
): Promise<Response | null> => {
  if (!admitted) return refuse()
  if (!writer && (await manifest()).models != 'open') {
    return signedIn
      ? json(
        403,
        'not_a_member',
        "only this app's members may ask its models — its owner can make " +
          'you an editor',
      )
      : refuse()
  }
  return null
}

let run = async (asked: Asked): Promise<Response> => {
  let { req, at, json } = asked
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
  try {
    let model = await asked.model(modelRows(asked.rows()))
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
    asked.failed(e, {
      request: 'POST /api/ai/run',
      model: input.model,
      ...at,
    })
    return json(502, 'model_failed', `${input.model} did not answer: ${why}`)
  }
}

// Only editors can ask; the body names one original ask, never a prompt or URL.
let recover = async (
  { req, writer, bound, json, refuse, recovery }: Asked,
): Promise<Response> => {
  if (!writer) return refuse()
  if (!bound) return json(503, 'unbound')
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
