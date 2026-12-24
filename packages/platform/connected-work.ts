import { type Clock, pause, system } from '@yaks/fp'
import { identityEid } from '@yaks/graph/identity'
import { ACTIVITY_PATH, type Observation } from '@yaks/session/connected-work'
import { type Activity, activityAgent } from './connected-activity.ts'

/** Only activity metadata crosses to the owner's machine. Tool arguments,
 * results, and provider conversation references stay at their own doors. */
export let connectedWork = (
  step: Activity,
  space: string,
): Observation | undefined => {
  if (!step.app || step.operator || step.agent.toLowerCase() == 'yak') return
  let { id, app, at, ended, outcome } = step
  let scope: Observation['scope'] = step.kind == 'unavailable'
    ? 'connection'
    : undefined
  return {
    id,
    conversation: scope
      ? identityEid('connector app activity', [step.group, app.id])
      : step.group,
    agent: activityAgent(step.agent),
    app: `${space}/${app.name}`,
    target: app.id,
    summary: step.summary || 'Use a tool',
    started: new Date(at).toISOString(),
    ...scope ? { scope } : {},
    ...ended == null ? {} : { finished: new Date(ended).toISOString() },
    ...outcome ? { outcome } : {},
  }
}

let AWAY = new Set(['no_tunnel', 'no_gateway', 'unreached'])

/** A completion authorized by the connector at call time, pinned to the
 * original space and tunnel pair. The account is the Wire's own name. */
export type Delivery = {
  space: string
  tunnel: string
  service: string
  work: Observation
}

export type DeliveryResult = 'taken' | 'blocked' | 'retry'

// A live start a restart cuts short is sent again: four tries, 1 s, 2 s and 4 s
// apart. The handover restart that cut the 2026-12-20 relays lasted a few
// seconds (commit 2027bf26a0), and a retry after it finds the box back.
let TRIES = 4
let BACKOFF = (attempt: number): number => 1000 * 2 ** (attempt - 1)

// What a machine's refusal says: the tunnel's `{error: {code, message}}`, or a
// host door's `{error, message}` (@yaks/api `refusal`, or a route's own words).
type Answer = {
  error?: string | { code?: string; message?: string }
  message?: string
}

let codeOf = (answer: Answer | null) =>
  typeof answer?.error == 'object' ? answer.error?.code : undefined

let wordsOf = (answer: Answer | null): string => {
  let error = answer?.error
  let words = typeof error == 'object'
    ? [error?.code, error?.message]
    : [error, answer?.message]
  return words.filter((w) => typeof w == 'string' && w).join(': ')
    .slice(0, 200)
}

/** One send of the observation, and what the machine answers to it. */
export let sendWork = async (
  machine: typeof fetch,
  work: Observation,
  signal?: AbortSignal,
): Promise<DeliveryResult> => {
  let response = await machine(`http://machine${ACTIVITY_PATH}`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(work),
  })
  // A machine may deliberately leave this route closed to the connector.
  if (response.ok || response.status == 403) {
    await response.body?.cancel()
    return response.ok ? 'taken' : 'blocked'
  }
  let answer = await response.json().catch(() => null) as Answer | null
  if (!AWAY.has(codeOf(answer) ?? '')) {
    // The machine's own words name which of its doors refused, and why.
    let said = wordsOf(answer)
    throw new Error(
      `The machine did not keep connector activity (${response.status})${
        said ? `: ${said}` : ''
      }`,
    )
  }
  return 'retry'
}

/** Hand the observation to the owner's graph through an authorized transport.
 * A send that is refused or cut short is tried again: the observation keeps
 * its id, and the machine keeps the newest copy (@yaks/session keepActivity).
 * Only the last failure is thrown, so a relay that recovers reports nothing. */
export let relayWork = async (
  machine: typeof fetch,
  work: Observation,
  wait: (attempt: number) => number = BACKOFF,
  clock: Clock = system,
): Promise<void> => {
  for (let attempt = 1;; attempt++) {
    try {
      await sendWork(machine, work)
      return
    } catch (error) {
      if (attempt >= TRIES) throw error
      await pause(wait(attempt), clock)
    }
  }
}
