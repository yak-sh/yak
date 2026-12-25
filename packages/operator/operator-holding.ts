/**
 * The Operator store that holds the tasks and goals a write names, for a
 * write across a person's apps (@yaks/reach `Outside`): a task is in its
 * space's own store and no app holds it, so its id says where the write goes.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { answers } from '@yaks/graph/tools'
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import type { Member } from '@yaks/reach'
import { refuse, rejected } from '@yaks/tools/arguments'
import type { Operating } from './operator-tools.ts'

/** A space the caller writes in, and as whom. */
export type Seated = { space: Space; who: Who }

/** What a host lends to ask its spaces' Operator stores. */
export type Holding = Pick<Operating, 'call'> & {
  query: (space: Space, who: Who, q: string) => Promise<unknown>
}

/** The one store among `seats` holding a task or goal for every one of `ids`,
 * nothing when none holds any, and a refusal naming the spaces when the ids
 * could mean rows in more than one, or no one space has them all. */
export let holding = async (
  host: Holding,
  seats: Seated[],
  ids: string[],
): Promise<Member | undefined> => {
  let q = String(line`.entity.eid=${ids} (.task|.goal) .fields=entity`)
  let found = (await Promise.all(seats.map(async (seat) => {
    let rows = await host.query(seat.space, seat.who, q) as Bundle[]
    return { ...seat, has: ids.filter((id) => rows.some(answers(id))) }
  }))).filter((s) => s.has.length)
  if (!found.length) return
  let whole = found.filter((s) => s.has.length == ids.length)
  if (whole.length != 1) {
    let where = found.map((s) => `${s.space.slug} (${s.has.join(', ')})`)
      .join(', ')
    throw refuse(
      'arguments',
      whole.length
        ? `These ids name tasks or goals in more than one space: ${where}. ` +
          'Name the space.'
        : `No one store holds every id in this write. Tasks and goals are ` +
          `in ${where}. Write each store's rows in a call of their own.`,
    )
  }
  let [{ space, who }] = whole
  return {
    at: `${space.slug}/operator`,
    space: space.slug,
    vocab: () => Promise.resolve({}),
    read: (q) => host.query(space, who, q),
    apply: async (bundles, check) => {
      try {
        return await host.call(space, who, 'graph_apply', {
          bundles,
          check,
        }) as Bundle[]
      } catch (error) {
        let { status = 500, message } = error as Error & { status?: number }
        throw status < 500 ? rejected(status, message) : error
      }
    },
  }
}
