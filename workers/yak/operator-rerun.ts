import type { Rerun } from '@yaks/operator/operator-rerun'
import type { Env } from './env.ts'

/** The kernel's side: a space the tracker names, by eid, whose Operator is
 * asked to `rerun`; a space gone, or trashed, has nothing to run. */
export let reruns = async (
  env: Env,
  space: string,
  asked: Rerun,
): Promise<void> => {
  let { directoryOf } = await import('./directory.ts')
  let at = await directoryOf(env.STORE).at(space)
  if (!at || at.trashed) return
  let { builderOf, SPACE } = await import('./build-door.ts')
  let response = await builderOf(env, space)(() =>
    new Request('https://builder/operator/rerun', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space,
      },
      body: JSON.stringify(asked),
    })
  )
  if (!response.ok) {
    throw Error(
      `the Operator refused a rerun (${response.status}): ${await response
        .text()}`,
    )
  }
  await response.body?.cancel()
}
