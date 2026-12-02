import type { Bundle, Comp, Storage } from '@yaks/graph'
import type { TrashPage } from '@yaks/graph/trash'
import { CONNECTION } from './identity.ts'

/** The most recent archived connection that held a credential for each id.
 * A snapshot from before sign-in can sort first when writes share a timestamp. */
export let connectionHistory = async (
  trash: NonNullable<Storage['trash']>,
  eids: string[],
): Promise<Map<string, Bundle>> => {
  let missing = new Set(eids)
  let found = new Map<string, Bundle>()
  let before: TrashPage['before']
  while (missing.size) {
    let page = await trash([...missing], { limit: 20, before })
    if (!page.length) break
    for (let entry of page) {
      for (let b of entry.bundles) {
        if (
          b[CONNECTION] && (b.secret as Comp | undefined)?.value &&
          missing.delete(b.entity.eid)
        ) {
          found.set(b.entity.eid, b)
        }
      }
    }
    let last = page.at(-1)!
    if (last.id == before?.id) break
    before = { id: last.id, at: last.at }
  }
  return found
}
