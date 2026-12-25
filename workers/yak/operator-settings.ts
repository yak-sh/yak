import type { Space } from '@yaks/platform/directory-types'
import type { ReadSettings } from '@yaks/operator/operator-settings'
import { wearing } from '@yaks/operator/operator-worn'
import type { Env } from './env.ts'

/** The persona's settings and the choices they can be changed to. */
export let choicesFor = async (
  env: Env,
  space: Space,
): Promise<ReadSettings> => {
  let [{ offered }, { keyed }] = await Promise.all([
    import('./speech.ts'),
    import('./platform-keys.ts'),
  ])
  let { setup: { voice, pace }, voices, paces } = offered(
    await keyed(env),
    space,
  )
  return { ...wearing(space), offer: { setup: { voice, pace }, voices, paces } }
}
