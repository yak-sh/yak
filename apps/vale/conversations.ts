// A person's conversations with the villagers: a transcript each (villagers.ts
// `talks`), at an id nobody else could guess and so nobody can take first. The
// page reads the ones the store keeps for this person, and mints an id for a
// villager they have not spoken with.
import type { Watch } from '@yaks/client'
import { comp, str } from './bundle.ts'
import type { Bundle, Me, Net } from './net.ts'
import { eidOf } from './villager-id.ts'

/** Each villager's conversation among these `talk` rows, by the villager's
 * row: the oldest, so every page a person has open settles on one.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let row = (eid: string, at: string) => ({
 *   entity: { eid }, talk: { villager: 'wren' }, created: { at },
 * })
 * let held = talkIn([row('b', '2026-02-01'), row('a', '2026-01-01')])
 * assertEquals([...held], [['wren', 'a']])
 * ```
 */
export let talkIn = (rows: Bundle[]): Map<string, string> => {
  // A row the store has not stamped yet is the newest there is.
  let at = (b: Bundle) => Date.parse(str(comp(b, 'created').at)) || Infinity
  return new Map(
    [...rows].sort((a, b) => at(b) - at(a)).map((
      b,
    ) => [str(comp(b, 'talk').villager), b.entity.eid]),
  )
}

export type Conversations = ReturnType<typeof conversations>

export let conversations = (net: Pick<Net, 'client'>) => {
  let person: string | null = null
  let rows: Watch | null = null
  // The ids this page minted, for the villagers no row names yet.
  let minted = new Map<string, string>()
  let read: Bundle[] | undefined
  let held = new Map<string, string>()
  return {
    /** who is looking: a person signed in has conversations */
    me: (me: Me) => {
      let who = me.person ?? null
      if (who == person) return
      person = who
      rows?.close()
      rows = null
      minted.clear()
      if (!who) return
      try {
        rows = net.client.watch(`.talk.by=${JSON.stringify(who)}&?created`)
      } catch (e) {
        console.warn('mossvale conversations:', e)
      }
    },
    /** whether the store has said which there are: until it has, a new one
     * might stand beside one already kept */
    ready: (): boolean => !!rows?.ready,
    /** the conversation with a villager, by their id */
    of: (id: string): string => {
      if (rows?.value !== read) {
        read = rows?.value
        held = talkIn(read ?? [])
      }
      let eid = held.get(eidOf(id)) ?? minted.get(id) ?? crypto.randomUUID()
      minted.set(id, eid)
      return eid
    },
  }
}
