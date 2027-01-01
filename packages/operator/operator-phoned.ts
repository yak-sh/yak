// The person wearing a phone number: the one the platform knows by it, or one
// minted wearing it when nobody does. A text's sender and a call's caller are
// both the person their number is worn by, so each gets the same person.
// What that person holds in the space they reached says whose call it is.
import { type Bundle, dead } from '@yaks/graph/bundle'
import { derivedEid } from '@yaks/graph/identity'
import type { Directory } from '@yaks/platform/directory-client'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'

/** What a person holds in a space: a seat, only roles on some of its apps, or
 * nothing, as a guest. */
export type Holds = 'seat' | 'app' | 'nothing'

/** What `person` holds in `space`. */
export let holdsIn = async (
  dir: Pick<Directory, 'role' | 'reachable'>,
  space: { eid: string },
  person: string,
): Promise<Holds> => {
  let [role, apps] = await Promise.all([
    dir.role(space, person),
    dir.reachable(person, true),
  ])
  return role
    ? 'seat'
    : apps.some((r) => r.space.eid == space.eid)
    ? 'app'
    : 'nothing'
}

let wears = (row: Bundle | undefined, number: string) =>
  !!row && !dead(row) &&
  (row.phone as { number?: string } | undefined)?.number == number

/**
 * The person wearing `number`, minted wearing it when nobody does. Their id is
 * derived from the number, so two arrivals at once make one person, and from
 * how many people made this way held it before: someone who took the number off
 * their account, or was erased, is never given it back by whoever holds it
 * next.
 */
export let personWearing = async (
  dir: Pick<Directory, 'phoned'>,
  meta: Meta,
  number: string,
): Promise<string> => {
  let known = await dir.phoned(number)
  if (known) return known
  for (let past = 0;; past++) {
    let person = derivedEid(`phoned|${number}${past ? `|${past}` : ''}`)
    let [row] = await meta.query(line`.entity.eid=${person}&?person&?phone`, {
      trusted: true,
      live: true,
      graves: true,
    })
    if (wears(row, number)) return person
    if (row) continue
    await meta.apply([
      { entity: { eid: person }, person: {}, phone: { number } },
    ], KERNEL)
    return person
  }
}
