// The part of a person's Updates every host has: what their Operator's store
// holds for them, read, counted and answered there
// (@yaks/dashboard/updates-across `Desk`).
import { UPDATE_WAITING, waitingFrom } from '@yaks/dashboard/update-waiting'
import { actedOf, updateAct } from '@yaks/dashboard/updates-act'
import type { Desk } from '@yaks/dashboard/updates-across'
import {
  type UpdatesAsked,
  type UpdatesFound,
  updatesFound,
  updatesRead,
} from '@yaks/dashboard/updates-read'
import type { Bundle } from '@yaks/graph'
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import { CallError } from '@yaks/tools/errors'

/** A query, and a write, of a space's Operator store as `who`. */
export type StoreAsks = {
  query: (space: Space, who: Who, q: string) => Promise<unknown>
  apply: (space: Space, who: Who, rows: Bundle[]) => Promise<Bundle[]>
}

/** Updates in a space's Operator store, and the file a choice of a question
 * there shows (`?shown=<question>&eid=<file>`). */
export type StoreDesk = {
  desk: Pick<Desk<Who>, 'read' | 'count' | 'act'>
  shown: (
    space: Space,
    who: Who,
    asked: URLSearchParams,
  ) => Promise<UpdatesFound['file']>
}

/** Updates over a store `asks` reaches. */
export let storeDesk = ({ query, apply }: StoreAsks): StoreDesk => {
  let readOf = async (
    space: Space,
    who: Who,
    asked: Omit<UpdatesAsked, 'space'>,
  ) =>
    updatesFound(
      await query(
        space,
        who,
        updatesRead({ ...asked, space: space.eid }),
      ) as Bundle[],
    )
  return {
    desk: {
      read: async (space, who, filter) => {
        let read = await readOf(space, who, filter)
        if (!read?.updates) throw new Error('The Operator answered no Updates')
        return { updates: read.updates, waiting: read.waiting ?? 0 }
      },
      count: async (space, who) => {
        let [row] = await query(space, who, UPDATE_WAITING) as Bundle[]
        if (!row) throw new Error('The Operator answered no Updates count')
        return waitingFrom(row).count
      },
      act: async (space, who, acting) => {
        let acted = actedOf(await apply(space, who, [updateAct(acting)]))
        let { refused } = acted
        if (refused) throw new CallError(refused.code, refused.message)
        return acted
      },
    },
    shown: async (space, who, asked) =>
      (await readOf(space, who, {
        shown: asked.get('shown') ?? '',
        eid: asked.get('eid') ?? '',
      }))?.file,
  }
}
