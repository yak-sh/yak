// The three enumerated values this package defines, the helpers that read one
// out of storage, and the three access rules stated once.
//
// A role is what a `member` row records: you are a space's owner, or one of its
// members. A level is what a `grant` gives one principal on one app: owner,
// editor, viewer. A mode is what an app allows everyone else — the people with
// no membership and no grant at all.
//
// Roles and levels are kept apart on purpose. `owner` and `member` record
// whether you belong to the space; `owner`, `editor` and `viewer` record what
// you may do with one app in it. Membership is not permission: a member with no
// grant reaches an app exactly as far as a stranger does, which is what makes a
// roster safe to be generous with.

/** What a `member` row records. An `owner` runs the space and holds `owner`
 * permission on every app in it; a `member` belongs, and holds only what a
 * grant gives them. */
export type Role = 'owner' | 'member'

import { type Level, type Mode, MODES, writes } from '@yaks/platform/access'
export { type Level, type Mode, MODES, writes }

/** Who is calling out: the app, what the host vouches the caller holds on it
 * or `null` for nothing, and the person the host vouches they
 * are, or `null` for nobody signed in. `reads` holds the call to one that
 * changes nothing at any service the app has a connection to. */
export type Caller = {
  app: string
  level: Level | null
  person: string | null
  reads?: true
}

/** The roles, least to most. */
export let ROLES: Role[] = ['member', 'owner']

/** The levels a grant confers, least to most. */
export let LEVELS: Level[] = ['viewer', 'editor', 'owner']

/** Read a stored `member.role`: an unset one is a plain `member`. */
export let role = (v: unknown): Role => v == 'owner' ? 'owner' : 'member'

/** Read a stored `grant.access`: an unset one is a `viewer` — the least a grant
 * can mean, never the most. */
export let level = (v: unknown): Level =>
  v == 'owner' ? 'owner' : v == 'editor' ? 'editor' : 'viewer'

/** Read a stored `access.mode`. An app whose mode cannot be read, because its
 * `access` is missing or says something else, is `private`: a lost row locks
 * the app, never opens it. Every app is born with an explicit mode, so report
 * a missing mode as a failure. */
export let mode = (v: unknown): Mode =>
  MODES.includes(v as Mode) ? v as Mode : 'private'

/** Does this level reach that one? Holding nothing reaches nothing. */
export let reaches = (l: Level | null, floor: Level): boolean =>
  l != null && LEVELS.indexOf(l) >= LEVELS.indexOf(floor)

/** The least a component asks of whoever writes it, whatever the app's mode:
 * a level, or `person` — anyone signed in, level or none. */
export type Floor = 'person' | Level

/** The floor each component asks of whoever writes it, by name. */
export type Floors = Record<string, Floor>

/** The floors, least to most. */
export let FLOORS: Floor[] = ['person', ...LEVELS]

/** Is this a floor? */
export let isFloor = (v: unknown): v is Floor => FLOORS.includes(v as Floor)

/** Read a declared floor: one this package does not know asks the most. */
export let floor = (v: unknown): Floor => isFloor(v) ? v : 'owner'

/** Does a principal holding this level stand on that floor? Anyone signed in
 * stands on `person`, and nobody stands on any.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { stands } from '@yaks/member'
 * assertEquals(stands('kim', null, 'person'), true)
 * assertEquals(stands(null, null, 'person'), false)
 * assertEquals(stands('kim', 'viewer', 'editor'), false)
 * ```
 */
export let stands = (
  who: string | null,
  l: Level | null,
  f: Floor,
): boolean => f == 'person' ? who != null : reaches(l, f)

// The rules, stated once. Everything else in this package — the `policy`
// helpers the HTTP layer calls, the `precondition` hook a transaction passes —
// reads a mode and a level out of storage and then calls `reads` or `edits`,
// and the egress (@yaks/egress) calls `callsOut`. A service that already knows
// both (one that authenticated the caller at its edge and keeps modes in a
// directory) calls them directly, with no storage at all, and so cannot drift
// from the graph that enforces them.

/** May this principal read the app? Friendship is a read permission on its
 * own, independent of membership or a grant. */
export let reads = (m: Mode, l: Level | null, friend = false): boolean =>
  l != null || m == 'public' || m == 'open' || m == 'friends' && friend

/** May a principal holding this level write an app in this mode? An `open` app
 * is written by anyone, signed in or not; anything else requires owner or
 * editor. */
export let edits = (m: Mode, l: Level | null): boolean =>
  m == 'open' || writes(l)

/** May a principal holding this level call out through a credential an app
 * uses (egress-use)? Whoever holds any level on the app may; anyone else only
 * through one the app opened to `anyone`, as a public widget's is. The app's
 * mode does not enter into it: the sentinel a caller presents points at a
 * credential and is not one, so it is never enough on its own. */
export let callsOut = (anyone: boolean, l: Level | null): boolean =>
  anyone || l != null
