// Lend the following of a caller's calls (@yaks/operator/app-following) this
// Worker's stores.
import { appFollowing } from '@yaks/operator/app-following'
import type { Env } from './env.ts'
import type { Ctx } from './tool.ts'

export let { followed, operatorFollowed } = appFollowing<Env, Ctx>(
  async (...asked) =>
    await (await import('./build-door.ts')).storeCall(...asked),
)
