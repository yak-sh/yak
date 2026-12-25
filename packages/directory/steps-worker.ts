// The `steps` worker of every app's store (@yaks/platform/app-steps): it claims
// what its builders and stored steps owe, and its host runs each (./relay.ts).
import type { Load } from '@yaks/host'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import { plugins, relayed as RELAYED, workers } from '@yaks/platform/app-steps'
import { type Relay, relayed } from './relay.ts'

let relays = (plugin: string) =>
  Promise.resolve({
    effects: (_host: unknown, { relay }: { relay: Relay }) =>
      relayed(relay, RELAYED[plugin]),
  })
let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/builders/vocab': () => import('@yaks/builders/vocab'),
  '@yaks/builders/effects': () => relays('@yaks/builders'),
  '@yaks/workflow/vocab': () => import('@yaks/workflow/vocab'),
  '@yaks/workflow/effects': () => relays('@yaks/workflow'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `steps` Worker, given its environment. `of` lends each store its
 * `relay`. */
export let stepsWorker = <Env extends object>(
  given: (env: Env) => Rung,
): Working<Env> =>
  rung('steps', { stacks: { app: { plugins, workers } } }, load, given)
