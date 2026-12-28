// The `steps` worker of every app's store (@yaks/platform/app-steps): it claims
// what its builders, stored steps, model turns, faces, recorded calls and
// operations owe, and its host runs each (./relay.ts).
import type { Load } from '@yaks/host'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import { able, plugins, relayed as RELAYED } from '@yaks/platform/app-steps'
import { type Relay, relayed } from './relay.ts'

// Sent or written again, a request or a file could land twice, so a host that
// does not answer is never asked again.
let ONCE = ['fetch', 'write']
let relays = (plugin: string) =>
  Promise.resolve({
    effects: (_host: unknown, { relay }: { relay: Relay }) =>
      relayed(relay, RELAYED[plugin], ONCE),
  })
let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/openrouter/vocab': () => import('@yaks/openrouter/vocab'),
  '@yaks/openrouter/effects': () => import('@yaks/openrouter/effects'),
  '@yaks/builders/vocab': () => import('@yaks/builders/vocab'),
  '@yaks/builders/effects': () => relays('@yaks/builders'),
  '@yaks/workflow/vocab': () => import('@yaks/workflow/vocab'),
  '@yaks/workflow/effects': () => relays('@yaks/workflow'),
  '@yaks/session/vocab': () => import('@yaks/session/vocab'),
  '@yaks/session/effects': () => relays('@yaks/session'),
  'yak/models/vocab': () => import('@yaks/model/models-vocab'),
  'yak/models/effects': () => relays('yak/models'),
  '@yaks/face/vocab': () => import('@yaks/face/vocab'),
  '@yaks/face/effects': () => relays('@yaks/face'),
  '@yaks/tools/vocab': () => import('@yaks/tools/vocab'),
  '@yaks/tools/effects': () => relays('@yaks/tools'),
  '@yaks/machine/vocab': () => import('@yaks/machine/vocab'),
  '@yaks/machine/effects': () => relays('@yaks/machine'),
  '@yaks/embedding/vocab': () => import('@yaks/embedding/vocab'),
  '@yaks/embedding/effects': () => relays('@yaks/embedding'),
  '@yaks/egress/vocab': () => import('@yaks/egress/vocab'),
  '@yaks/egress/effects': () => relays('@yaks/egress'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `steps` Worker, given its environment. `of` lends each store its
 * `relay`. */
export let stepsWorker = <Env extends object>(
  given: (env: Env) => Rung,
): Working<Env> =>
  rung('steps', { stacks: { app: { plugins, workers: able } } }, load, given)
