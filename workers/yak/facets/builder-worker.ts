import type { Deferred } from '@yaks/workerd'
import type { Env } from '../env.ts'
import { instrumented } from './object-runtime.ts'
import { agentEnv } from './script-worker.ts'

export let BUILDER = [
  'wipe',
  'fetch',
  'alarm',
  'webSocketMessage',
  'webSocketClose',
  // @yaks/durable-object `Durable`'s own.
  'webSocketError',
  'specify',
  'open',
  'accept',
  'enter',
] as const
export let Builder: Deferred = {
  base: Object,
  methods: BUILDER,
  load: async () => {
    let [Built, agent] = await Promise.all([
      instrumented(import('../build.ts').then((m) => m.Builder)),
      agentEnv(),
    ])
    return (ctx: ConstructorParameters<typeof Built>[0], env: Env) =>
      new Built(ctx, agent(env))
  },
}
