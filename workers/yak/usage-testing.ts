// The hour's meter as its runs do it, one after another, for a test that asks
// what they leave.
import type { Env } from './env.ts'
import { metered, reading } from './usage.ts'

/** Read the account and measure every space; how many rows the spaces wrote.
 * The first space's failure is thrown once every other is measured. */
export let sweep = async (env: Env, now = new Date()): Promise<number> => {
  let n = 0
  let failed: unknown[] = []
  for (let found of await reading(env, now)) {
    await metered(env, found, now).then((wrote) => n += wrote, (e) => {
      failed.push(e)
    })
  }
  if (failed.length) throw failed[0]
  return n
}
