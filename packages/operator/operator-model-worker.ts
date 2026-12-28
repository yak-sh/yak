// The `model` worker of every space's Operator (@yaks/platform/space-steps): it
// claims what a conversation owes, and its host runs each
// (@yaks/directory/relay).
import { type Relay, relayed } from '@yaks/directory/relay'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import type { Load } from '@yaks/host'
import {
  able,
  once,
  plugins,
  relayed as RELAYED,
} from '@yaks/platform/space-steps'

let relays = (plugin: string) =>
  Promise.resolve({
    effects: (_host: unknown, { relay }: { relay: Relay }) =>
      relayed(relay, RELAYED[plugin], once),
  })
let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/openrouter/vocab': () => import('@yaks/openrouter/vocab'),
  '@yaks/openrouter/effects': () => import('@yaks/openrouter/effects'),
  '@yaks/operator/vocab': () => import('./vocab.ts'),
  '@yaks/operator/effects': () => relays('@yaks/operator'),
  '@yaks/session/vocab': () => import('@yaks/session/vocab'),
  '@yaks/session/effects': () => relays('@yaks/session'),
  '@yaks/wake/vocab': () => import('@yaks/wake/vocab'),
  '@yaks/wake/effects': () => relays('@yaks/wake'),
  '@yaks/tools/vocab': () => import('@yaks/tools/vocab'),
  '@yaks/tools/effects': () => relays('@yaks/tools'),
  '@yaks/trial/vocab': () => import('@yaks/trial/vocab'),
  '@yaks/trial/effects': () => relays('@yaks/trial'),
  '@yaks/process/vocab': () => import('@yaks/process/vocab'),
  '@yaks/process/effects': () => relays('@yaks/process'),
  '@yaks/spend/vocab': () => import('@yaks/spend/vocab'),
  '@yaks/spend/effects': () => relays('@yaks/spend'),
  '@yaks/phone/vocab': () => import('@yaks/phone/vocab'),
  '@yaks/phone/effects': () => relays('@yaks/phone'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `model` Worker, given its environment. `of` lends each space's store its
 * `relay`. */
export let modelWorker = <Env extends object>(
  given: (env: Env) => Rung,
): Working<Env> =>
  rung('model', { stacks: { space: { plugins, workers: able } } }, load, given)
