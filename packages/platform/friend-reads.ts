// The directory reads behind an app's friends and their shared whereabouts.
import {
  othersOf,
  seenSides,
  sidesOf,
  type Stand,
  type Standing,
  standings,
} from './friends.ts'
import type { Row } from '@yaks/notify/whereabouts'
import { logoPath } from './routes.ts'
import type { SpaceChoice } from './space-pick.ts'
import type { Directory } from './directory.ts'
import type { Seat } from './directory-decisions.ts'
import { nameOf } from './named.ts'

// Every friend side `person` is at either end of, and the people at their
// ends, in one read, as `person` sees them (`seenSides`).
let sidesRead = async (dir: Directory, person: string) => {
  let rows = await dir.read(sidesOf(person))
  let others = othersOf(person, rows)
  if (!others.length) return rows
  return seenSides(person, rows, await dir.bots([person, ...others]))
}

/** Where everyone stands with `person`, unnamed. */
export let standingsOf = async (
  dir: Directory,
  person: string,
): Promise<Map<string, Stand>> =>
  standings(person, await sidesRead(dir, person))

/** Another person, where they stand with the reader, and since when. */
export type Friend = Stand & { person: string; name: string }

/** Everyone who stands somewhere with `person`, named, friends first and
 * then by name. */
export let friendsOf = async (
  dir: Directory,
  person: string,
): Promise<Friend[]> => {
  let order: Standing[] = ['friend', 'asked', 'suggested', 'asking']
  let rows = await sidesRead(dir, person)
  let named = new Map(rows.map((r) => [
    r.entity.eid,
    nameOf(
      (r.doc as { title?: string } | undefined)?.title,
      (r.email as { address?: string } | undefined)?.address ?? '',
    ),
  ]))
  return [...standings(person, rows)].map(([other, stand]) => ({
    person: other,
    name: named.get(other) || 'Someone on yaks.app',
    ...stand,
  })).sort((a, b) =>
    order.indexOf(a.standing) - order.indexOf(b.standing) ||
    a.name.localeCompare(b.name)
  )
}

/** A friend's whereabouts when both people share presence. */
export let friendWhereabouts = async (
  dir: Directory,
  reader: string,
  friends: string[],
): Promise<Map<string, Row[]>> => {
  if (!friends.length || await dir.presenceHidden(reader)) return new Map()
  let hidden = await Promise.all(friends.map((f) => dir.presenceHidden(f)))
  let visible = friends.filter((_, i) => !hidden[i])
  let seen = new Map(visible.map((f) => [f, [] as Row[]]))
  for (let row of await dir.whereabouts(visible)) {
    let person = row.whereabouts?.person
    if (person) seen.get(person)?.push(row)
  }
  return seen
}

/** Every space `person` can reach, to pick one (@yaks/platform/space-pick):
 * those they own, then those they are a member of, then those their friends
 * own, each once, none in the trash. A friend's space wears no logo, since a
 * logo is private to its space's members. */
export let reachableSpaces = async (
  dir: Directory,
  person: string,
): Promise<SpaceChoice[]> => {
  let friends = (await friendsOf(dir, person)).filter((f) =>
    f.standing == 'friend'
  )
  let [mine, theirs] = await Promise.all([
    dir.seats(person),
    Promise.all(friends.map((f) => dir.seats(f.person, 'owner'))),
  ])
  let seen = new Set<string>()
  let choice = (s: Seat, note: string, logo?: string) =>
    s.space.trashed || seen.has(s.space.eid) ? [] : (seen.add(s.space.eid), [{
      eid: s.space.eid,
      slug: s.space.slug,
      title: s.space.title || s.space.slug,
      note,
      ...logo ? { logo } : {},
    }])
  let byName = (a: Seat, b: Seat) => a.space.title.localeCompare(b.space.title)
  let owned = (s: Seat) => s.role == 'owner'
  return [
    ...mine.filter(owned).sort(byName).flatMap((s) =>
      choice(s, 'Yours', logoPath(s.space))
    ),
    ...mine.filter((s) => !owned(s)).sort(byName).flatMap((s) =>
      choice(s, 'Member', logoPath(s.space))
    ),
    ...friends.flatMap((f, i) =>
      theirs[i].sort(byName).flatMap((s) => choice(s, `${f.name}’s`))
    ),
  ]
}
