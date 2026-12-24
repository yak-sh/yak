// A person's conversations with the villagers: a transcript each (villagers.ts
// `talks`), at an id nobody else could guess and so nobody can take first. The
// page reads the ones the store keeps for this person, and mints an id for a
// villager they have not spoken with.
//
// A visitor who isn't signed in has conversations too. Theirs name nobody and
// belong to the browser they came through; once they sign in, the page puts
// their name on them, so the talk goes on, on any device.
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
  let who = ''
  let person: string | null = null
  let rows: Watch | null = null
  // The ids this page minted, for the villagers no row names yet.
  let minted = new Map<string, string>()
  let read: Bundle[] | undefined
  let held = new Map<string, string>()
  // What this browser said signed out is the person's once they sign in.
  let adopted = new Set<string>()
  let adopt = async (rows: Bundle[]) => {
    let loose = rows.filter((b) =>
      person && !comp(b, 'talk').by && comp(b, 'created').at &&
      !adopted.has(b.entity.eid)
    )
    if (!loose.length) return
    for (let b of loose) adopted.add(b.entity.eid)
    try {
      await net.client.mutate(
        loose.map(({ entity }) => ({
          entity: { eid: entity.eid },
          talk: { by: person },
        })),
      )
    } catch (e) {
      console.warn('mossvale conversations:', e)
    }
  }
  return {
    /** who is looking: a person, or a browser nobody signed in at */
    me: (me: Me) => {
      let next = JSON.stringify([me.person ?? null, me.via ?? null])
      if (next == who) return
      who = next
      person = me.person ?? null
      rows?.close()
      rows = null
      minted.clear()
      let theirs = [
        ...person ? [`.talk.by=${JSON.stringify(person)}`] : [],
        ...me.via ? [`.talk .created.via=${JSON.stringify(me.via)}`] : [],
      ]
      if (!theirs.length) return
      try {
        rows = net.client.watch(`(${theirs.join('|')}) ?talk ?created`)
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
        adopt(read ?? [])
      }
      let eid = held.get(eidOf(id)) ?? minted.get(id) ?? crypto.randomUUID()
      minted.set(id, eid)
      return eid
    },
  }
}
