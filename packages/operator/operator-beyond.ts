// What a space's Operator reaches beyond the space it lives in (T-136179).
// Each space has its own Operator: its conversations, its budget and its
// actor are that space's. A space's owner may let another space's Operator in
// (`operator_reach`, asked for with operator_admit), with a role there, and it works there with
// that role for whoever may ask it at home. The Operator on a person's own
// space (`member.own`) is their PA (T-136141): every space they sit in lets it
// in, with their role there. Either way the Operator's directory is narrowed
// to its space and these (grants.ts `narrowed`). An Operator has only the
// permissions of the person it is talking with (D-151808): what another space
// let it into is for whoever writes at home, and someone with no seat here
// reaches none of it.
import { writes } from '@yaks/member'
import { platformSpace } from '@yaks/platform/names'
import type { Directory, Walk } from '@yaks/directory/directory'
import type { Reach, Role, Space } from '@yaks/platform/directory-types'
import { refuse, text } from '@yaks/tools/arguments'

/** Where a person stands in the Operator's own space, and whether it is
 * their PA. */
export type Home = { role: Role | null; pa: boolean }

/** Where they stand, and the spaces beyond it their Operator reaches. */
export type Reached = Home & { beyond: Reach[] }

let RANK: Role[] = ['viewer', 'editor', 'owner']

/** The person's role in this space (null with no seat; the platform's
 * admin, `over` it, is its owner), the spaces this space's Operator reaches
 * for them, its own left out, and whether it is their PA. Where a seat and an
 * `operator_reach` row both let it into one space, the greater role stands;
 * neither is anyone's who does not write here. A seat in the platform's own
 * space is a role there like any other, but makes its Operator nobody's PA
 * and is not reached from a PA elsewhere. The space is named by its eid, or
 * by a walk to it (directory.ts `Walk`). */
export let readingReach = (
  dir: Pick<Directory, 'seated' | 'reaches'>,
  space: Pick<Space, 'eid'> | Walk,
  person: string,
  over = false,
): { standing: Promise<Home>; reach: Promise<Reached> } => {
  let seats = person ? dir.seated(person) : Promise.resolve([])
  let granted = dir.reaches('path' in space ? space : space.eid)
  // Billing needs the person's seat at home, not grants to other spaces.
  let standing = Promise.all([seats, space.eid]).then(([seats, eid]) => {
    let role: Role | null = over
      ? 'owner'
      : seats.find((s) => s.space.eid == eid && !s.space.trashed)?.role ?? null
    let pa = writes(role) &&
      seats.some((s) =>
        s.own && s.role == 'owner' && s.space.eid == eid &&
        !platformSpace(s.space)
      )
    return { role, pa }
  })
  let reach = Promise.all([seats, granted, space.eid, standing]).then(
    ([seats, granted, eid, { role, pa }]) => {
      if (!writes(role)) return { role, pa, beyond: [] }
      let all = new Map<string, Reach>()
      let add = (r: Reach) => {
        let had = all.get(r.space.eid)
        if (!had || RANK.indexOf(r.role) > RANK.indexOf(had.role)) {
          all.set(r.space.eid, r)
        }
      }
      granted.forEach(add)
      if (pa) {
        for (let s of seats) {
          if (platformSpace(s.space)) continue
          add({ eid: s.seat, space: s.space, role: s.role })
        }
      }
      all.delete(eid)
      return {
        role,
        pa,
        beyond: [...all.values()].filter((r) => !r.space.trashed),
      }
    },
  )
  return { standing, reach }
}

/** All of {@link readingReach}, read whole. */
export let reachOf = async (
  ...args: Parameters<typeof readingReach>
): Promise<Reached> => await readingReach(...args).reach

/** A person deciding which Operators work in a space they own: the directory
 * their seats are read from, and the space whose Operator is asking, if one
 * is. An Operator's own directory hides the spaces that have not let it in,
 * so it is lent the whole one here, read only for this person's seats. */
export type Letting = {
  person: string
  dir: Pick<Directory, 'seated' | 'admits' | 'roles' | 'stamp' | 'apply'>
  home?: string
}

/** An Operator to let in: the space it would work in, its own, the role it
 * would have, and whether anyone but the person may ask it at home. */
export type Entrant = {
  space: Space
  operator: Space
  role: Role
  others: boolean
}

let named = <S extends { space: Space }>(all: S[], name: string) =>
  all.find(({ space }) => space.slug == name || space.eid == name)

// The space `args` names, which the person must own, and their seats.
let owning = async (
  { person, dir }: Letting,
  args: Record<string, unknown>,
) => {
  let name = text(args.space, 'space')
  let seats = (await dir.seated(person)).filter((s) => !s.space.trashed)
  let seat = named(seats, name)
  if (seat?.role != 'owner') {
    throw refuse(
      'access',
      `Only an owner of ${name} can decide which Operators work there`,
    )
  }
  return { space: seat.space, seats }
}

/** What a call letting an Operator in names, refused where the person may
 * not: they own the space, and write in the one the Operator lives in. */
export let lettingIn = async (
  who: Letting,
  args: Record<string, unknown>,
): Promise<Entrant> => {
  let { space, seats } = await owning(who, args)
  let name = args.operator == null && who.home ||
    text(args.operator, 'operator')
  let from = named(seats, name)
  if (!from || !writes(from.role)) {
    throw refuse(
      'access',
      `operator: name a space you can edit; ${name} is not one`,
    )
  }
  let operator = from.space
  if (operator.eid == space.eid) {
    throw refuse('arguments', `${space.slug}'s Operator already works here`)
  }
  let role = String(args.role ?? 'editor')
  if (role != 'editor' && role != 'viewer') {
    throw refuse('arguments', 'role: editor or viewer')
  }
  let others = (await who.dir.roles(operator))
    .some((m) => m.person != who.person && writes(m.role))
  return { space, operator, role, others }
}

/** The Operator a call taking one back out names, and the space it leaves. */
export let lettingOut = async (
  who: Letting,
  args: Record<string, unknown>,
): Promise<Pick<Entrant, 'space' | 'operator'>> => {
  let { space } = await owning(who, args)
  let name = args.operator == null && who.home ||
    text(args.operator, 'operator')
  let had = named(await who.dir.admits(space.eid), name)
  if (!had) {
    throw refuse(
      'missing',
      `${name}'s Operator was not let into ${space.slug}; nothing to remove`,
    )
  }
  return { space, operator: had.space }
}

/** Lets `operator`'s Operator into `space` with `role`, or changes the role
 * of one already in. */
export let letIn = async (
  dir: Pick<Directory, 'admits' | 'stamp'>,
  space: Space,
  operator: Space,
  role: Role,
  by: string,
  headers: Record<string, string>,
): Promise<void> => {
  let had = (await dir.admits(space.eid))
    .find((r) => r.space.eid == operator.eid)
  await dir.stamp({
    entities: [
      had ? { entity: { eid: had.eid }, operator_reach: { role, by } } : {
        entity: { eid: crypto.randomUUID() },
        operator_reach: { space: space.eid, operator: operator.eid, role, by },
      },
    ],
  }, headers)
}

/** Takes `operator`'s Operator back out of `space`. */
export let letOut = async (
  dir: Pick<Directory, 'admits' | 'apply'>,
  space: Space,
  operator: string,
  headers: Record<string, string>,
): Promise<void> => {
  let had = (await dir.admits(space.eid))
    .find((r) => r.space.eid == operator)
  if (!had) {
    throw refuse('missing', `that Operator does not work in ${space.slug}`)
  }
  await dir.apply({
    entities: [{ entity: { eid: had.eid }, tombstone: {} }],
  }, headers)
}

/** Takes out what let `person`'s Operators into `space` beyond the seat they
 * hold there `now` (null once it is gone), when that seat is lowered or
 * removed: every `operator_reach` row into it they gave as its owner, once
 * they own it no longer, and every one above `now` whose Operator lives in a
 * space only they write in, since that Operator works for them alone. Answers
 * the spaces whose Operators were taken out. */
export let leftWith = async (
  dir: Pick<Directory, 'admits' | 'apply' | 'people'>,
  space: Space,
  person: string,
  now: Role | null,
  headers: Record<string, string>,
): Promise<Space[]> => {
  let admitted = await dir.admits(space.eid)
  if (!admitted.length) return []
  let { held } = await dir.people(admitted.map((r) => r.space.eid))
  let alone = (home: string) => {
    let at = held.filter((h) =>
      h.held == 'seat' && h.on == home &&
      (h.role == 'owner' || h.role == 'editor')
    )
    return at.length == 1 && at[0].person == person
  }
  let above = (r: Reach) =>
    now == null || RANK.indexOf(r.role) > RANK.indexOf(now)
  let gone = admitted.filter((r) =>
    (r.by == person && now != 'owner') || (above(r) && alone(r.space.eid))
  )
  if (gone.length) {
    await dir.apply({
      entities: gone.map((r) => ({ entity: { eid: r.eid }, tombstone: {} })),
    }, headers)
  }
  return gone.map((r) => r.space)
}
