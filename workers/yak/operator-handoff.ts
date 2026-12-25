// What this Worker lends an Operator to reach another space's: the directory,
// and that space's Builder at its handoff door.
import type { Across } from '@yaks/operator/operator-handoff-door'
import { answered } from '@yaks/store/meta'
import { rejected } from '@yaks/tools/arguments'
import { builderOf, SPACE } from './build-door.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'

export let acrossSpaces = (env: Env): Across => ({
  dir: () => directoryOf(env.STORE),
  ask: async (to, kind, value) => {
    let response = await builderOf(env, to)(() =>
      new Request('https://builder/operator/handoff', {
        method: 'POST',
        headers: { [SPACE]: to, 'x-yak-kernel': '1' },
        body: JSON.stringify({ kind, ...value }),
      })
    )
    if (!response.ok) {
      let error = await answered(response)
      throw response.status < 500
        ? rejected(response.status, error.message)
        : error
    }
    return await response.json()
  },
})
