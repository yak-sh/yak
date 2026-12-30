// Friends on yaks.app (D-472): a friendship is two people who each confirm
// it. Each person's side is their own @yaks/persona relationship edge,
// `edge{from: them, to: the other}` + `relationship{role: "friend"}`, the
// shape the Task Graph gives people who know each other (T-2735), and their
// answer is the kernel's `decided{verdict}` mark on it. They are friends when
// both sides are approved. A suggestion is a side the platform put forward,
// marked `proposed{}`, which stands for nobody until its person answers it.
//
// Each person answers only for themselves. A decline ends the current
// request or friendship. A new request clears the other side's old answer
// so it waits for their consent again.
import type { Bundle, Comp, Plugin, ReadTx, Tx } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { Refused } from '@yaks/graph/errors'
import { edgeEid } from '@yaks/edge'
import { after, each } from '@yaks/fp'
import { type Line, line, sub } from '@yaks/query'
import { seenBy } from '@yaks/platform/bots'

/** The relationship role a friend's side carries. */
export let FRIEND = 'friend'

/** A person's answer about another: approved asks or accepts, declined
 * turns down or unfriends. */
export type Verdict = 'approved' | 'declined'

/** A person's answer about one other person, as the `$friend` request carries
 * it; trusted callers only, `person` being the one answering. */
export type Request = { person: string; other: string; verdict: Verdict }

/** Where another person stands with someone: friends, waiting on them to
 * answer the other's request (`asked`) or a suggestion (`suggested`), or
 * waiting on the other to answer theirs (`asking`). */
export type Standing = 'friend' | 'asked' | 'suggested' | 'asking'

/** Where another person stands, and since when: the newer of the two sides'
 * writes. */
export type Stand = { standing: Standing; at: string }

/** The eid of `from`'s side toward `to`: the relationship edge between them. */
export let side = (from: string, to: string): string =>
  edgeEid(from, 'relationship', to)

let part = (row: Bundle | undefined, name: string) =>
  row?.[name] as Comp | null | undefined

let id = (value: unknown) =>
  typeof value == 'string'
    ? value
    : String((value as { eid?: string })?.eid ?? '')

let verdictOf = (row: Bundle | undefined) =>
  part(row, 'decided')?.verdict as Verdict | undefined

let when = (row: Bundle | undefined) =>
  String(
    part(row, 'decided')?.at ?? part(row, 'updated')?.at ??
      part(row, 'created')?.at ?? '',
  )

/** One side of a friendship as a bundle, with whatever else it says. */
export let friendSide = (
  from: string,
  to: string,
  more: Record<string, Comp> = {},
): Bundle => ({
  entity: { eid: side(from, to) },
  edge: { from, to },
  relationship: { role: FRIEND },
  ...more,
})

/** A suggestion that two people be friends: a proposed side each way, for
 * each of them to answer. A side either already holds is left as it is. */
export let suggestion = (a: string, b: string): Bundle[] => [
  friendSide(a, b, { proposed: {} }),
  friendSide(b, a, { proposed: {} }),
]

/** The one read of every friend side a person is at either end of, with
 * each person at either end as a row of their own (their `doc{title}` and
 * `email{address}`), so the people it names come back with it. */
export let sidesOf = (person: string): Line =>
  line`.relationship.role=${FRIEND}&(.edge.from=${person}|.edge.to=${person})&.fields=edge,relationship,decided,proposed,created,updated,edge.from.doc.title,edge.from.email.address,edge.to.doc.title,edge.to.email.address,edge.from.profile_picture.version,edge.to.profile_picture.version`

/** Everyone at the far end of the sides `sidesOf` read for `person`. */
export let othersOf = (person: string, rows: Bundle[]): string[] => [
  ...new Set(rows.flatMap((r) => {
    let edge = part(r, 'edge')
    if (!edge) return []
    let from = id(edge.from), to = id(edge.to)
    return [from == person ? to : from]
  })),
]

/** The rows `sidesOf` read, as `person` sees them, given the bots among the
 * people at their ends (@yaks/platform/bots `seenBy`): a side whose far end is a bot,
 * and that bot's row, are left out for a person, so a bot is nobody's
 * friend, request or suggestion to people.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { friendSide, othersOf, seenSides } from './friend-relationship.ts'
 * let rows = [
 *   { entity: { eid: 'probe' }, doc: { title: 'Probe' } },
 *   { entity: { eid: 'bo' }, doc: { title: 'Bo' } },
 *   friendSide('probe', 'ann'),
 *   friendSide('bo', 'ann'),
 * ]
 * let bots = new Set(['probe'])
 * equal(othersOf('ann', rows), ['probe', 'bo'])
 * equal(seenSides('ann', rows, bots).length, 2)
 * equal(seenSides('probe', rows, bots).length, 4)
 * ```
 */
export let seenSides = (
  person: string,
  rows: Bundle[],
  bots: ReadonlySet<string>,
): Bundle[] => {
  let seen = seenBy(bots, person)
  return rows.filter((r) => {
    let edge = part(r, 'edge')
    if (!edge) return seen(r.entity.eid)
    let from = id(edge.from), to = id(edge.to)
    return seen(from == person ? to : from)
  })
}

/** Where each other person stands with `person`, by eid, from the friend
 * sides at either end of them. Whoever stands nowhere (turned down, never
 * answered, or never asked) is left out. */
export let standings = (
  person: string,
  sides: Bundle[],
): Map<string, Stand> => {
  let mine = new Map<string, Bundle>(), theirs = new Map<string, Bundle>()
  for (let row of sides) {
    let edge = part(row, 'edge')
    if (part(row, 'relationship')?.role != FRIEND || !edge) continue
    let from = id(edge.from), to = id(edge.to)
    if (from == person && to != person) mine.set(to, row)
    else if (to == person && from != person) theirs.set(from, row)
  }
  let out = new Map<string, Stand>()
  for (let other of new Set([...mine.keys(), ...theirs.keys()])) {
    let me = mine.get(other), them = theirs.get(other)
    let said = verdictOf(me), they = verdictOf(them)
    let standing: Standing | null = said == 'declined' ||
        (said == 'approved' && they == 'declined')
      ? null
      : said == 'approved'
      ? they == 'approved' ? 'friend' : 'asking'
      : they == 'approved'
      ? 'asked'
      : me?.proposed
      ? 'suggested'
      : null
    let at = [when(me), when(them)].sort().at(-1)!
    if (standing) out.set(other, { standing, at })
  }
  return out
}

/** Read the owners of one space alongside the approved sides involving this
 * reader. Both halves come from the same directory snapshot. */
export let ownerFriend = (
  read: (q: Line) => Bundle[] | Promise<Bundle[]>,
  space: string,
  person: string,
): boolean | Promise<boolean> => {
  let owners = line`.member.space=${space}&.member.role=owner`
  let sides =
    line`.relationship.role=${FRIEND}&.decided.verdict=approved&(.edge.from=${person}|.edge.to=${person})`
  return after(
    read(line`(${sub(owners)})|(${sub(sides)})`),
    (rows) => {
      let standing = standings(person, rows)
      return rows.some((row) => {
        let member = part(row, 'member')
        return member && standing.get(id(member.person))?.standing == 'friend'
      })
    },
  )
}

/** The confirmed friends of people whose presence changed. */
export let confirmedFriends = (
  read: ReadTx['read'],
  people: string[],
): Set<string> | Promise<Set<string>> =>
  after(
    read(
      line`.relationship.role=${FRIEND}&.decided.verdict=approved&(.edge.from=${people}|.edge.to=${people})&.fields=edge,relationship,decided`,
    ),
    (rows) =>
      new Set(people.flatMap((person) =>
        [...standings(person, rows)].flatMap(([other, stand]) =>
          stand.standing == 'friend' ? [other] : []
        )
      )),
  )

/** Apply a person's answer toward another person the directory holds. */
export let decide = (
  tx: Tx,
  { person, other, verdict }: Request,
): Bundle[] | Promise<Bundle[]> => {
  let mine = side(person, other), theirs = side(other, person)
  return after(tx.get([other, mine, theirs]), (rows): Bundle[] => {
    let row = rows.find((r) => r.entity.eid == other)
    if (
      !['approved', 'declined'].includes(verdict) ||
      !person || other == person || !row?.person || row.trashed
    ) {
      throw new Refused('Choose another yaks.app person to be friends with.')
    }
    let me = rows.find((r) => r.entity.eid == mine)
    let them = rows.find((r) => r.entity.eid == theirs)
    let said = verdictOf(me), they = verdictOf(them)
    let fresh = verdict == 'approved' &&
      (said == 'declined' || they == 'declined')
    return [
      friendSide(person, other, { decided: { verdict } }),
      ...fresh && they && part(them, 'relationship')?.role == FRIEND
        ? [{ entity: { eid: theirs }, decided: null, proposed: null }]
        : [],
    ]
  })
}

/** The directory's `$friend` request: the platform's own, so a request no
 * trusted door made is refused. */
export let friendsPlugin = (): Plugin => ({
  name: 'yak/friends',
  requests: ['$friend'],
  authorize: hook(
    ['$friend'],
    (bundles, tx, _err, context) =>
      each(bundles, [] as Bundle[], (out, b) => {
        if (!b.$friend) return [...out, b]
        if (!context?.trusted) {
          throw new Refused('Use the friend tools or Updates.')
        }
        return after(
          decide(tx, b.$friend as Request),
          (rows) => [...out, ...rows],
        )
      }),
  ),
})
