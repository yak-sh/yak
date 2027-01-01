// A person's Wire as its callers reach it: the durable MCP stream and connected
// activity (./wire), addressed only after the request's identity has been
// verified.
import {
  type Heard,
  type Queued,
  remote,
  type Reply,
  type Said,
} from '@yaks/mcp/stream'
import type { Target } from '@yaks/feedback/session'
import type { Namespace } from '@yaks/durable-object/door'
import { type Clock, pause } from '@yaks/fp'
import { fetchOf } from '@yaks/store/door'
import { caught, defect } from '@yaks/workerd/defects'
import { evicted, jittered } from '@yaks/durable-object/resets'
import type {
  Activity,
  ActivityApp,
  OperatorLink,
} from './connected-activity.ts'
import type { Delivery } from './connected-work.ts'
import type { Attempt } from './refusal-loop.ts'
import type { Asked } from './wire.ts'

/** What reaching a person's Wire takes of the host: the objects' namespace. */
export type WireEnv = { WIRE: Namespace; CLOCK?: Clock }

// The person's own object. The kernel builds the name and it is the person's
// eid, never anything a client says: who is asking was settled by identity.ts
// before anything here is reached, and a session id only picks a stream
// within the person it already belongs to.
export let wireOf = (
  env: WireEnv,
  person: string,
): ReturnType<typeof fetchOf> => fetchOf(env.WIRE, person, jittered(env.CLOCK))

let logOf = (env: WireEnv, person: string) => remote(wireOf(env, person))

// The GET's answer: this person's stream, resumed where the client says it
// left off. Every deploy resets the object under it (@yaks/durable-object
// `evicted`), which is no defect; a stream broken any other way is.
export let listen = (
  env: WireEnv,
  person: string,
  req: Request,
): Promise<Response> =>
  logOf(env, person).listen(
    req,
    (e) => evicted(e) || defect(e, { request: 'mcp stream' }),
  )

// One JSON body to the person's object, at one of its own doors.
let posted = (
  env: WireEnv,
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
  env: WireEnv,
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
  env: WireEnv,
  person: string,
  asked: Asked,
): Promise<Heard> => logOf(env, person).roster(asked)

/** What a result carried, for the log to forget. */
export let said = (env: WireEnv, person: string, said: Said): Promise<void> =>
  logOf(env, person).said(said)

/** A reply one of `person`'s agents is owed, for its next tool result. It
 * throws when the log did not take it, so the caller tries again. */
export let owe = (
  env: WireEnv,
  person: string,
  reply: Reply,
): Promise<Queued> => logOf(env, person).owe(reply)

/** Read or acknowledge the queued notices for a caller's authenticated inbox. */
export let knocksAt = (
  env: WireEnv,
  person: string,
  recipient: string,
  ids?: string[],
): ReturnType<ReturnType<typeof remote>['knocks']> =>
  logOf(env, person).knocks(recipient, ids)

let activityChange = async (
  env: WireEnv,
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

export let activityFinished = async (
  env: WireEnv,
  person: string,
  step: Activity,
  delivery?: Delivery,
): Promise<void> => {
  if (!delivery) return activityChange(env, person, 'finish', step)
  // A Wire may still serve the previous version. Only the new path is
  // allowed to accept the delivery payload; the old finish path is feed-only.
  for (let attempt = 0; attempt < 4; attempt++) {
    let r = await posted(
      env,
      person,
      'activity/deliver',
      { step, delivery },
      true,
    )
    await r.body?.cancel()
    if (r.ok) return
    if (r.status != 404) {
      throw new Error(`Wire activity deliver returned ${r.status}`)
    }
    if (attempt < 3) await pause(1000 * 2 ** attempt, env.CLOCK)
  }
  await activityChange(env, person, 'finish', step)
  throw new Error('Wire did not install activity delivery during handover')
}

export let rememberApp = async (
  env: WireEnv,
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
  env: WireEnv,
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

export let eraseActivity = (env: WireEnv, person: string): Promise<void> =>
  activityChange(env, person, 'erase', null)

/** The private Operator link, looked up afresh in the caller's Wire. */
export let activityCall = async (
  env: WireEnv,
  person: string,
  id: string,
): Promise<OperatorLink | ActivityApp | null> => {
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
  env: WireEnv,
  person: string,
  call: string,
  ref?: string,
): Promise<void> => activityChange(env, person, 'viewer', { call, ref })

/** News for one person, whether or not they are listening this second. */
export let told = (
  env: WireEnv,
  person: string,
  method: string,
  params?: unknown,
  { reply, key }: { reply?: string; key?: string } = {},
): Promise<void> => logOf(env, person).tell({ method, params, reply }, key)
