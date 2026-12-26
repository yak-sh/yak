import type { Space } from '@yaks/platform/directory-types'
import type { ReadSettings } from '@yaks/operator/operator-settings'
import { wearing } from '@yaks/operator/operator-worn'
import type { Env } from './env.ts'

/** The persona's settings and the choices they can be changed to. */
export let choicesFor = async (
  env: Env,
  space: Space,
): Promise<ReadSettings> => {
  let [{ offered }, { speechKeyed }] = await Promise.all([
    import('@yaks/speech/choices'),
    import('./speech.ts'),
  ])
  let { setup: { voice, pace }, voices, paces } = offered(
    await speechKeyed(env),
    space,
  )
  return { ...wearing(space), offer: { setup: { voice, pace }, voices, paces } }
}
