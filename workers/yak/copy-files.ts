// What an app's copy (@yaks/platform/copy-files) is lent here: the bucket, the
// space's room, the files it serves and the model its budget pays for.
import { gitLoan } from '@yaks/directory/directory-git'
import { lentStore } from '@yaks/platform/hosted-children'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Copies } from '@yaks/release/copy-files'
import { served } from '@yaks/release/written'
import type { Env } from './env.ts'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import { fullAt } from './usage.ts'

export let copies = (env: Env): Copies => {
  let raw = r2RawObjects(env.BLOBS)
  return {
    raw,
    serving: (app) => served(raw, app, gitLoan(lentStore(env))),
    full: (space, sent) => fullAt(env, space, sent),
    model: async (space, visitor) =>
      metered(
        await keyed(env),
        () => Promise.resolve(space),
        undefined,
        visitor,
      ),
  }
}
