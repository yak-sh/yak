import { DurableObject } from 'cloudflare:workers'
import { beforeBackup } from '@yaks/directory/object-backup'
import type { Deferred } from '@yaks/workerd'
import { objectHosts } from '@yaks/directory/object-hosts'
import type { Env } from '../env.ts'
import { instrumented } from './object-runtime.ts'
import { agentEnv } from './script-worker.ts'

export let Builder: Deferred = {
  base: DurableObject,
  before: beforeBackup,
  methods: objectHosts.Builder.methods,
  load: async () => {
    let Built = await instrumented(import('../build.ts').then((m) => m.Builder))
    return (ctx: ConstructorParameters<typeof Built>[0], env: Env) =>
      new Built(ctx, agentEnv(env))
  },
}
