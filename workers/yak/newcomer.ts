// Newcomers (@yaks/directory/newcomer) over this Worker's directory, Operators
// and erasing.
import { newcomersOf } from '@yaks/directory/newcomer'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

export let { previewed, openBuild, oneBuild, keep } = newcomersOf<Env>({
  meta: (env) => meta(env),
  join: async (...asked) =>
    (await import('./build-door.ts')).storeJoin(...asked),
  vacated: async (...asked) => (await import('./erase.ts')).vacated(...asked),
})
