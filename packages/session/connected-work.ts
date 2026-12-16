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

let observation = (value: unknown): Observation | undefined => {
  if (!value || typeof value != 'object') return
  let b = value as Record<string, unknown>
  let started = iso(b.started)
  let finished = iso(b.finished)
  if (
    !id(b.id) || !id(b.conversation) || !id(b.target) ||
    !word(b.agent, 64) || !word(b.summary, 96) ||
    b.outcome != null && !word(b.outcome, 96) ||
    b.scope != null && b.scope != 'connection' ||
    typeof b.app != 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,62}\/[a-z0-9][a-z0-9-]{0,62}$/.test(b.app) ||
    !started || b.finished != null && (!finished || finished < started)
  ) return
  return {
    id: b.id,
    conversation: b.conversation,
    agent: b.agent,
    app: b.app,
    target: b.target,
    summary: b.summary,
    outcome: b.outcome as string | undefined,
    scope: b.scope == 'connection' ? 'connection' : undefined,
    started,
    finished,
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
    when: async (tx) => {
      let [held] = await tx.get([eid], ['connected_work'])
      return newer(step, held?.connected_work as Comp | undefined)
    },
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
    let step = observation(await request.json().catch(() => null))
    if (!step) {
      return Response.json({ error: 'Invalid activity observation' }, {
        status: 400,
      })
    }
    return Response.json({
      session: await keepActivity(host.graph, owner.by, step),
    })
  },
})
