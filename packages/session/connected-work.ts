import { after } from '@yaks/fp'
import {
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  minted,
} from '@yaks/graph'
import type { Route } from '@yaks/api'
import { type Hearing, machinePerson, saidIn } from './said.ts'

/** Where an authorized host reports a tool step in an external conversation. */
export let ACTIVITY_PATH = '/session/activity'

/** The observed part of a connector conversation, without arguments or replies. */
export type Observation = {
  id: string
  conversation: string
  agent: string
  app: string
  target: string
  summary: string
  outcome?: string
  scope?: 'connection'
  started: string
  finished?: string
}

let id = (value: unknown): value is string =>
  typeof value == 'string' && value.length == 36 && minted(value)

let word = (value: unknown, limit: number): value is string =>
  typeof value == 'string' && value.length <= limit && !!value.trim() &&
  !/\p{Cc}/u.test(value)

let iso = (value: unknown): string | undefined => {
  if (typeof value != 'string') return
  let at = Date.parse(value)
  if (Number.isFinite(at)) return new Date(at).toISOString()
}

let APP = /^[a-z0-9][a-z0-9-]{0,62}\/[a-z0-9][a-z0-9-]{0,62}$/

// The observation a body holds, or what is wrong with it: the names of the
// fields that do not fit, never their values, which are the person's.
let observation = (value: unknown): Observation | string => {
  if (!value || typeof value != 'object') return 'not an object'
  let b = value as Record<string, unknown>
  let started = iso(b.started)
  let finished = iso(b.finished)
  let fits: Record<keyof Observation, boolean> = {
    id: id(b.id),
    conversation: id(b.conversation),
    target: id(b.target),
    agent: word(b.agent, 64),
    summary: word(b.summary, 96),
    outcome: b.outcome == null || word(b.outcome, 96),
    scope: b.scope == null || b.scope == 'connection',
    app: typeof b.app == 'string' && APP.test(b.app),
    started: !!started,
    finished: b.finished == null ||
      !!finished && (!started || finished >= started),
  }
  let misfits = Object.entries(fits).filter(([, fit]) => !fit)
  if (misfits.length) return misfits.map(([name]) => name).join(', ')
  let { id: call, conversation, agent, app, target, summary } = b as Observation
  return {
    id: call,
    conversation,
    agent,
    app,
    target,
    summary,
    outcome: b.outcome as string | undefined,
    scope: b.scope == 'connection' ? 'connection' : undefined,
    started: started!,
    finished,
  }
}

// A body that never arrived whole is not a wrong field, and its sender can
// tell the two apart only by what is said here.
let received = async (request: Request): Promise<Observation | string> => {
  let text: string
  try {
    text = await request.text()
  } catch (error) {
    return `its body could not be read (${(error as Error).name})`
  }
  try {
    return observation(JSON.parse(text))
  } catch {
    return `its body is not JSON (${
      new TextEncoder().encode(text).length
    } bytes)`
  }
}

let newer = (step: Observation, before?: Comp): boolean => {
  if (!before) return true
  if (step.started != before.started) {
    return step.started > String(before.started ?? '')
  }
  if (step.id != before.call) return step.id > String(before.call ?? '')
  return (step.finished ?? '') > String(before.finished ?? '')
}

/** Keep the newest observed step on the same session as any relayed words.
 * The transaction orders retries and out-of-order start and finish reports. */
export let keepActivity = async (
  g: Pick<Graph, 'apply'>,
  person: Eid,
  step: Observation,
): Promise<Eid> => {
  let eid = saidIn(step.conversation)
  let row: Bundle = {
    entity: { eid },
    session: { id: step.conversation },
    connected_work: {
      person,
      agent: step.agent,
      app: step.app,
      target: step.target,
      call: step.id,
      scope: step.scope ?? null,
      started: step.started,
      finished: step.finished ?? null,
    },
    brief: {
      text: [step.summary, step.outcome].filter(Boolean).join(' · '),
    },
  }
  await g.apply([row], {
    trusted: true,
    when: (tx) =>
      after(
        tx.get([eid], ['connected_work']),
        ([held]) => newer(step, held?.connected_work as Comp | undefined),
      ),
  })
  return eid
}

/** Owner-authorized telemetry. The owner is the subject of the work, while
 * the receiving service writes the observation. */
export let activityRoute = (host: Hearing): Route => ({
  method: 'POST',
  path: ACTIVITY_PATH,
  handle: async (request) => {
    let owner = await machinePerson(host, request)
    if (!owner) return new Response(null, { status: 403 })
    let step = await received(request)
    if (typeof step == 'string') {
      return Response.json(
        { error: `Invalid activity observation: ${step}` },
        { status: 400 },
      )
    }
    return Response.json({
      session: await keepActivity(host.graph, owner.by, step),
    })
  },
})
