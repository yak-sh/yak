// The day's trash pass as its runs do it, one after another, for a test that
// asks what they leave.
import type { Env } from './env.ts'
import { trashDue, trashed } from './erase.ts'

/** Do every piece due at `now`; how many things went. The first failure is
 * thrown once every other piece is done. */
export let collected = async (env: Env, now = new Date()): Promise<number> => {
  let n = 0
  let failed: unknown[] = []
  for (let piece of await trashDue(env, now)) {
    await trashed(env, piece, now).then((went) => n += Number(went), (e) => {
      failed.push(e)
    })
  }
  if (failed.length) throw failed[0]
  return n
}
