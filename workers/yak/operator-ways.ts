// How a space's Operator is reached (@yaks/operator/operator-ways), read from
// this Worker's configuration and the space's chat connections.
import type { Ways } from '@yaks/operator/operator-ways'
import { mailFrom } from '@yaks/platform/host'
import type { Space } from '@yaks/platform/directory-types'
import { caught } from '@yaks/workerd/defects'
import type { chatRows } from './connections.ts'
import type { Env } from './env.ts'
import { spaceNumbers } from './phones.ts'

/** How `space`'s Operator is reached, read for its page: each number from
 * configuration (phones.ts `spaceNumbers`), its chat platforms from its chat
 * connections `rows`, which its page read in its one directory trip
 * (@yaks/operator/manage-reads `beside`). A platform that cannot be read leaves the rest. */
export let waysOf = async (
  env: Env,
  space: Space,
  owner: boolean,
  rows: Awaited<ReturnType<typeof chatRows>>,
): Promise<Ways> => {
  let [numbers, chat] = await Promise.all([
    spaceNumbers(env, space),
    import('./chat.ts').then((c) => c.reached(env, rows)).catch((e) => {
      caught(e, { request: 'operator reach chat' })
      return { places: [], unset: [] }
    }),
  ])
  return {
    email: mailFrom(space.slug, null, env),
    ...numbers,
    places: chat.places,
    unset: owner ? chat.unset : [],
  }
}
