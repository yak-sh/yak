// The private Cloudflare service entrypoint called by the model executor.
// The platform host authenticates each callback against the original ask.
import type { InferenceKernel } from '@yaks/model'
import type { Deferred } from '@yaks/workerd'

let methods: readonly (keyof InferenceKernel<unknown>)[] = [
  'submitted',
  'claim',
  'checkpoint',
  'grants',
  'read',
  'delivered',
  'report',
]

/** Define the ModelHost entrypoint without importing the platform that
 * supplies its callback implementation. No public fetch method is exposed. */
export let modelHost = <Env>(
  base: Deferred['base'],
  load: (env: Env) => Promise<InferenceKernel<unknown>>,
): Deferred => ({
  base,
  methods,
  entered: true,
  load: () => Promise.resolve((_ctx: never, env: never) => load(env)),
})
