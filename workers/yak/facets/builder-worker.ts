import type { Deferred } from '@yaks/workerd'
import { objectHosts } from '@yaks/platform/object-hosts'
import type { Env } from '../env.ts'
import { instrumented } from './object-runtime.ts'
import { agentEnv } from './script-worker.ts'

export let Builder: Deferred = {
  base: Object,
  methods: objectHosts.Builder.methods,
  load: async () => {
    let [Built, agent] = await Promise.all([
      instrumented(import('../build.ts').then((m) => m.Builder)),
      agentEnv(),
    ])
    return (ctx: ConstructorParameters<typeof Built>[0], env: Env) =>
      new Built(ctx, agent(env))
  },
}
