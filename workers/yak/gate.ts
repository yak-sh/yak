// What this Worker lends the gateway (@yaks/serving/gateway): its pages, its
// sessions and its look guard. The query Worker lends the same.
import type { Gate } from '@yaks/serving/gateway'
import type { Env } from './env.ts'
import { declined, oops } from '@yaks/site/status-pages'
import { slid } from './session.ts'

export let gateOf = (env: Env): Gate => ({
  env,
  oops: (requestId, filed, status) => oops(env, requestId, filed, status),
  declined: (why, status) => declined(env, why, status),
  slid: (req, res) => slid(req, env, res),
  look: async (req, person) => {
    let [{ refusal }, { directoryAt }] = await Promise.all([
      import('@yaks/admin/look'),
      import('./directory.ts'),
    ])
    return refusal(req, env, directoryAt(env), person)
  },
})
