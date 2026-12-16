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

/** Hand the observation to the owner's graph through an authorized transport. */
export let relayWork = async (
  machine: typeof fetch,
  work: Observation,
): Promise<void> => {
  let response = await machine(`http://machine${ACTIVITY_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(work),
  })
  // A machine may deliberately leave this route closed to the connector.
  if (response.ok || response.status == 403) {
    await response.body?.cancel()
    return
  }
  let answer = await response.json().catch(() => null) as
    | { error?: { code?: string } }
    | null
  if (!AWAY.has(answer?.error?.code ?? '')) {
    throw new Error(
      `The machine did not keep connector activity (${response.status})`,
    )
  }
}
