// The door an app's store delivers a retained media call at (./model-recovery.ts),
// loading the recovery and the app's models only when it is asked.
import { json, readBody, refuse } from '@yaks/api'
import type { Route } from '@yaks/api/routed'
import type { AppModels } from './model-effects.ts'

/** A store's `POST /recover`, `{call}`. The host lets in only the kernel. */
export let recoveryDoor = (
  models: () => Promise<AppModels | undefined>,
): Route => ({
  method: 'POST',
  path: '/recover',
  handle: async (request) => {
    let kit: typeof import('./model-recovery.ts') | undefined
    try {
      let { call } = JSON.parse(await readBody(request)) as { call?: unknown }
      if (typeof call != 'string') return json({ error: 'BadRequest' }, 400)
      kit = await import('./model-recovery.ts')
      return Response.json(await kit.recovering(await models(), call))
    } catch (e) {
      let none = kit?.unrecoverable(e)
      if (!none) return refuse(e, request)
      let [code, word, message] = none
      return json({ error: 'ModelError', code: word, message }, code)
    }
  },
})
