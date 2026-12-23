// The person's Wire: one Durable Object per signed-in person, where their MCP
// clients' streams are held. A response body belongs to the request that made
// it, so a deploy in one request can only reach a stream another opened through
// one place both are routed to. The log itself, what it replays and what a
// client without a stream is told instead are @yaks/mcp/stream's; this object
// lends it storage, and holds beside it the person's Connected activity, their
// connector's refusal streaks and the app each session last opened.
import {
  type Asked as Listed,
  type Heard,
  type Log,
  log,
  remote,
  type Reply,
  type Said,
} from '@yaks/mcp/stream'
import { locks } from '@yaks/fp'
import {
  type Activity,
  ACTIVITY_LINE,
  ACTIVITY_WS,
  type ActivityApp,
  type OperatorLink,
} from '@yaks/platform/connected-activity'
import { activityWire } from '@yaks/platform/connected-activity-wire'
import { following, type Target } from '@yaks/feedback/session'
import { type Attempt, refusalWire } from '@yaks/platform/refusal-loop'
import { watched } from '@yaks/api/reached'
import { VERSION } from '@yaks/platform/running'
import type { Env } from './env.ts'
import { fetchOf } from '@yaks/platform/door'
import { caught, defect } from '@yaks/workerd/defects'
import { evicted, jittered } from '@yaks/durable-object/resets'
import {
  Durable,
  type Spec,
  type State as Durables,
} from '@yaks/durable-object/object'

// The slice of the Durable Object runtime this object touches, structurally,
// so `deno check` reads it without @cloudflare/workers-types.
type State = Durables
type Meta = { id?: string; timestamp?: string }

/** What one call asks of its session, and the activity row it starts. */
export type Asked = Listed & { activity?: Activity }

// How many sessions' last app the object keeps.
let KEPT = 64

export class Wire extends Durable {
  declare ctx: State
  // The release a resumed stream compares (T-33013): Cloudflare's per-deploy
  // version id, minted fresh on every deploy. The binding is absent under
  // `wrangler dev` and the probes, which fall back to the human VERSION.
  mark: string
  #log?: Log
  #activity?: ReturnType<typeof activityWire>
  #refusals?: ReturnType<typeof refusalWire>
  #lock = locks()

  get log() {
    return this.#log ??= log({ keys: this.keys, mark: this.mark })
  }

  get activity() {
    return this.#activity ??= activityWire(this.keys, this.clock)
  }

  constructor(state: State, env: { CF_VERSION_METADATA?: Meta }) {
    super(state)
    this.mark = env?.CF_VERSION_METADATA?.id ?? VERSION
  }

  // What the package's object opens: the door below, and nothing else. A
  // caller on a later deploy is answered on the code this incarnation has
  // (running.ts).
  protected override specify = (): Spec => ({
    open: () =>
      Promise.resolve({
        serve: (req) => this.#serve(req),
        works: { activity: () => this.activity.expire() },
        subs: watched({
          watch: (line, sink) => {
            if (line == ACTIVITY_LINE) return this.activity.watch(sink)
            sink({ bundles: [], reset: true })
            return () => {}
          },
          tags: { request: 'wire activity' },
        }),
      }),
    report: (e, entry) => caught(e, { request: `wire ${entry}` }),
  })

  async #sessionApp(req: Request, url: URL): Promise<Response> {
    let key = 'session-apps'
    let read = async () =>
      await this.keys.get<Record<string, Target>>(key) ?? {}
    if (req.method == 'GET') {
      return Response.json(
        (await read())[url.searchParams.get('session') ?? ''] ?? null,
      )
    }
    let { session, target } = await req.json() as {
      session: string
      target: Target
    }
    await this.#lock(key, async () => {
      let held = await read()
      let next = following(held, session, target, KEPT)
      if (held != next) await this.keys.put(key, next)
    })
    return new Response(null, { status: 204 })
  }

  // A call's roster, and its activity row beside it.
  async roster({ activity, ...asked }: Asked): Promise<Heard> {
    if (activity) {
      let keeping = this.activity.start(activity).catch((error) =>
        caught(error, { request: 'wire activity start' })
      )
      if (this.ctx.waitUntil) this.ctx.waitUntil(keeping)
      else await keeping
    }
    return await this.log.roster(asked)
  }

  async #serve(req: Request): Promise<Response> {
    let url = new URL(req.url)
    let path = url.pathname
    if (path == '/roster') {
      return Response.json(await this.roster(await req.json() as Asked))
    }
    if (path == '/activity/finish') {
      await this.activity.finish(await req.json() as Activity)
      return new Response(null, { status: 204 })
    }
    if (path == '/session/app') return this.#sessionApp(req, url)
    if (path == '/refusal') {
      this.#refusals ??= refusalWire(this.keys, Date.now)
      return Response.json(await this.#refusals(await req.json() as Attempt))
    }
    if (path == '/activity/erase') {
      await this.activity.erase()
      return new Response(null, { status: 204 })
    }
    if (path == ACTIVITY_WS && req.headers.get('upgrade') == 'websocket') {
      return this.accept(req)
    }
    if (path == '/activity/call') {
      let id = url.searchParams.get('id')
      let step = (await this.activity.snapshot()).find((step) => step.id == id)
      return Response.json(step?.operator ?? step?.app ?? null)
    }
    if (path == '/activity/viewer') {
      let { call, ref } = await req.json() as { call: string; ref?: string }
      await this.activity.viewer(call, ref ? { ref } : undefined)
      return new Response(null, { status: 204 })
    }
    return await this.log.serve(req) ??
      new Response('not found', { status: 404 })
  }
}

// The person's own object. The kernel builds the name and it is the person's
// eid, never anything a client says: who is asking was settled by identity.ts
// before anything here is reached, and a session id only picks a stream
// within the person it already belongs to.
export let wireOf = (env: Env, person: string) =>
  fetchOf(env.WIRE, person, jittered(env.CLOCK))

let logOf = (env: Env, person: string) => remote(wireOf(env, person))

// The GET's answer: this person's stream, resumed where the client says it
// left off. Every deploy resets the object under it (@yaks/durable-object
// `evicted`), which is no defect; a stream broken any other way is.
export let listen = (env: Env, person: string, req: Request) =>
  logOf(env, person).listen(
    req,
    (e) => evicted(e) || defect(e, { request: 'mcp stream' }),
  )

// One JSON body to the person's object, at one of its own doors.
let posted = (
  env: Env,
  person: string,
  door: string,
  body: unknown,
  replayable?: boolean,
) =>
  wireOf(env, person)(
    () =>
      new Request(`http://wire/${door}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    { replayable },
  )

export let repeatedRefusal = async (
  env: Env,
  person: string,
  attempt: Attempt,
): Promise<boolean> => {
  let r = await posted(env, person, 'refusal', attempt)
  if (!r.ok) {
    await r.body?.cancel()
    // A Wire still on the previous release has no refusal endpoint yet.
    if (r.status == 404) return false
    throw new Error(`Wire refusal tracking returned ${r.status}`)
  }
  return await r.json()
}

/** The line this session's next result would carry (@yaks/mcp/stream). */
export let rostered = (
  env: Env,
  person: string,
  asked: Asked,
): Promise<Heard> => logOf(env, person).roster(asked)

/** What a result carried, for the log to forget. */
export let said = (env: Env, person: string, said: Said): Promise<void> =>
  logOf(env, person).said(said)

/** A reply one of `person`'s agents is owed, for its next tool result. It
 * throws when the log did not take it, so the caller tries again. */
export let owe = (env: Env, person: string, reply: Reply): Promise<void> =>
  logOf(env, person).owe(reply)

/** Read or acknowledge the queued notices for a caller's authenticated inbox. */
export let knocksAt = (
  env: Env,
  person: string,
  recipient: string,
  ids?: string[],
) => logOf(env, person).knocks(recipient, ids)

let activityChange = async (
  env: Env,
  person: string,
  path: string,
  body: unknown,
) => {
  let r = await posted(
    env,
    person,
    `activity/${path}`,
    body,
    path != 'viewer' || undefined,
  )
  await r.body?.cancel()
  if (!r.ok) throw new Error(`Wire activity ${path} returned ${r.status}`)
}

export let activityFinished = (env: Env, person: string, step: Activity) =>
  activityChange(env, person, 'finish', step)

export let rememberApp = async (
  env: Env,
  person: string,
  session: string,
  target: Target,
): Promise<void> => {
  if (!env.WIRE) return
  try {
    let r = await posted(env, person, 'session/app', { session, target }, true)
    await r.body?.cancel()
    if (!r.ok) throw new Error(`Wire app context write returned ${r.status}`)
  } catch (error) {
    caught(error, { request: 'mcp session app write' })
  }
}

export let lastApp = async (
  env: Env,
  person: string,
  session: string,
): Promise<Target | null> => {
  if (!env.WIRE) return null
  try {
    let r = await wireOf(env, person)(() =>
      new Request(
        `http://wire/session/app?session=${encodeURIComponent(session)}`,
      )
    )
    if (!r.ok) {
      await r.body?.cancel()
      throw new Error(`Wire app context read returned ${r.status}`)
    }
    return await r.json()
  } catch (error) {
    caught(error, { request: 'mcp session app read' })
    return null
  }
}

export let eraseActivity = (env: Env, person: string) =>
  activityChange(env, person, 'erase', null)

/** The private Operator link, looked up afresh in the caller's Wire. */
export let activityCall = async (env: Env, person: string, id: string) => {
  let response = await wireOf(env, person)(() =>
    new Request(`http://wire/activity/call?id=${encodeURIComponent(id)}`)
  )
  if (!response.ok) {
    throw new Error(`Wire activity lookup returned ${response.status}`)
  }
  return response.json() as Promise<OperatorLink | ActivityApp | null>
}

/** Attach a browser-service reference to the initiating call, or remove it. */
export let activityViewer = (
  env: Env,
  person: string,
  call: string,
  ref?: string,
) => activityChange(env, person, 'viewer', { call, ref })

/** News for one person, whether or not they are listening this second. */
export let told = (
  env: Env,
  person: string,
  method: string,
  params?: unknown,
  { reply, key }: { reply?: string; key?: string } = {},
): Promise<void> => logOf(env, person).tell({ method, params, reply }, key)
