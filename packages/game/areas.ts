// A ground area belongs to its caster's fight, not the first foes hit. Its
// next pulse tests current positions, so entering and leaving matter.
import type { Effect } from './status.ts'

export type AreaEffect<E extends Effect = Effect> = {
  kind: string
  ms: number
  radius: number
  effects: E[]
}
export type Area<E extends Effect = Effect, C extends object = object> = {
  id: string
  source: string
  level: string
  name: string
  x: number
  y: number
  z: number
  radius: number
  start: number
  until: number
  next: number
  effects: E[]
} & C

export let areas = <E extends Effect = Effect, C extends object = object>(
  value: unknown,
): Area<E, C>[] =>
  Array.isArray(value)
    ? value.filter((a) =>
      typeof a?.id == 'string' &&
      typeof a?.source == 'string' && typeof a?.until == 'number' &&
      typeof a?.next == 'number' && typeof a?.radius == 'number' &&
      typeof a?.x == 'number' && typeof a?.z == 'number' &&
      Array.isArray(a?.effects)
    )
    : []

export let planted = <E extends Effect, C extends object>(
  e: AreaEffect<E>,
  source: string,
  level: string,
  name: string,
  at: { x: number; y: number; z: number },
  now: number,
  context: C,
): Area<E, C> => ({
  ...context,
  id: crypto.randomUUID(),
  source,
  level,
  name,
  ...at,
  radius: e.radius,
  start: now,
  until: now + e.ms,
  next: now + 1000,
  effects: e.effects,
})

export let within = (a: Area, at: { x: number; z: number }): boolean =>
  Math.hypot(a.x - at.x, a.z - at.z) <= a.radius

/** A late frame pulses once on current occupants, not retroactively on
 * occupants whose old positions we do not know. No pulse after expiry. */
export let pulse = (a: Area, now: number): boolean =>
  now >= a.next && now <= a.until

export let following = (a: Area, now: number): number =>
  a.next + (Math.floor((now - a.next) / 1000) + 1) * 1000

/** Friendly effects use the shared clock, independent of when the caster
 * publishes its advanced cursor. Only the receiving hero changes health. */
export let received = (a: Area, now: number): number =>
  now > a.until ? 0 : a.start + Math.floor((now - a.start) / 1000) * 1000

/** One owner's mark on the ground: a trap, a thread's end or a decoy. Its
 * level is the space its coordinates belong to. */
export type Anchor<K extends string = string> = {
  id: string
  owner: string
  life: number
  level: string
  kind: K
  x: number
  y: number
  z: number
  from: number
  until: number
}
export type AnchorOwner<K extends string = string> = {
  owner: string
  life: number
  level: string
  kind: K
}

let standing = (a: Anchor, now: number) => a.from <= now && now < a.until

/** Decode saved anchors, dropping malformed ones. */
export let anchors = (value: unknown): Anchor[] =>
  Array.isArray(value)
    ? value.filter((a) =>
      ['id', 'owner', 'level', 'kind'].every((k) =>
        typeof a?.[k] == 'string'
      ) &&
      ['life', 'x', 'y', 'z', 'from', 'until'].every((k) =>
        Number.isFinite(a[k])
      )
    )
    : []

/** Plant an anchor, keeping its owner's newest `most` of that kind. Expired
 * ones and those of an earlier life go first; other owners' are untouched. */
export let anchored = <K extends string>(
  held: Anchor<K>[],
  next: Anchor<K>,
  most: number,
): Anchor<K>[] => {
  let own = (a: Anchor<K>) => a.owner == next.owner && a.kind == next.kind
  let mine = held.filter((a) =>
    own(a) && a.id != next.id && a.life == next.life && next.from < a.until
  )
  let kept = [...mine, next].sort((a, b) => a.from - b.from)
  return [
    ...held.filter((a) => !own(a)),
    ...kept.slice(Math.max(0, kept.length - most)),
  ]
}

/** Take up every standing anchor of a kind that its owner planted in this life
 * and level, oldest first. Nobody else's can be used. */
export let reclaimed = <K extends string>(
  held: Anchor<K>[],
  by: AnchorOwner<K>,
  now: number,
): { held: Anchor<K>[]; used: Anchor<K>[] } => {
  let used = held.filter((a) =>
    a.owner == by.owner && a.life == by.life && a.level == by.level &&
    a.kind == by.kind && standing(a, now)
  ).sort((a, b) => a.from - b.from)
  return { held: held.filter((a) => !used.includes(a)), used }
}

/** The nearest standing decoy a creature can reach within `radius`, or null.
 * Anyone's decoy draws it. Equal distances go to the lowest id, so every page
 * agrees. The caller passes only decoys, and drops those of fallen owners. */
export let lureOf = <A extends Anchor>(
  decoys: A[],
  at: { x: number; z: number; level: string },
  radius: number,
  now: number,
  open: (decoy: A) => boolean,
): A | null => {
  let far = (a: A) => Math.hypot(a.x - at.x, a.z - at.z)
  return decoys
    .filter((a) =>
      a.level == at.level && standing(a, now) && far(a) <= radius && open(a)
    )
    .sort((a, b) => far(a) - far(b) || (a.id < b.id ? -1 : 1))[0] ?? null
}
